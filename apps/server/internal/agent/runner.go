// Package agent runs conversations: from a user's input, through every model
// request and tool call, to the final answer.
//
// The design follows pi-durable (github.com/earendil-works/pi, packages/durable),
// translated to Go and Postgres:
//
//   - Only committed state is observable. Progress is written to the database
//     first and published to subscribers after the commit, so a reload, a
//     second tab and a restarted process all see the same thing.
//   - Transcript rows are immutable. The response still streaming lives in the
//     run's live state, committed on a short throttle, and becomes a row once.
//   - A run resumes after a restart from its checkpoint. A tool call records its
//     intent before it runs; a call found mid-flight is run again only if the
//     tool is a pure read, and is otherwise reported to the model as interrupted.
//   - Subscribers get a snapshot and then deltas. A slow one is resynchronised
//     with a fresh snapshot rather than promised every intermediate step.
package agent

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/llm"
	ledger "github.com/qunqin24/openchat/apps/server/internal/usage"
)

// ErrNoModel is a run whose pinned model can no longer be answered: the channel
// was deleted or disabled, or stopped offering the model.
var ErrNoModel = errors.New("agent: the model is no longer available")

// ModelResolver builds the client for a run's pinned channel and model.
type ModelResolver interface {
	Client(ctx context.Context, channelID *uuid.UUID, modelID string) (llm.ModelClient, error)
}

// ChannelFailover is implemented by a resolver that can move a run to another
// channel offering its model: the next in the serving order (priority, then
// weight) that the run has not tried, or nil when none is left.
type ChannelFailover interface {
	NextChannel(ctx context.Context, modelID string, tried []uuid.UUID) (*uuid.UUID, error)
}

// ToolCapable is implemented by a client that knows whether its model may be
// offered tools. A client that does not implement it is offered them.
type ToolCapable interface {
	CallsTools() bool
}

// NativeSearchCapable is resolved for the pinned channel on every request.
// A failover may serve the same model over a different protocol.
type NativeSearchCapable interface {
	SupportsNativeSearch() bool
}

// ToolSource lists the tools a run may use right now. Asked once per request,
// so turning a tool on or off reaches runs already in progress at their next
// request.
type ToolSource func(ctx context.Context) []Tool

// Options are the run policy. Zero values take the defaults below.
type Options struct {
	// SystemPrompt renders the system prompt for a request made at now.
	SystemPrompt func(ctx context.Context, now time.Time, tools []Tool) string
	// MaxToolRounds bounds the tool rounds of one run. The request after the
	// last round forbids tool calls (tool choice none, same tool list) and
	// tells the model so, and it has to answer. Generous by default: a search
	// that needs a dozen pages read should not be cut short, and the bound is
	// there for a model stuck in a loop.
	MaxToolRounds int
	// MaxRetries is how many times a failed request is retried.
	MaxRetries int
	// PartialInterval is how often a streaming response is committed. A crash
	// loses at most this much of it.
	PartialInterval time.Duration
	// PublishInterval is how often what a response streamed since the last
	// publication reaches subscribers, between commits: every commit is a
	// database write of the whole response so far, and a fast model's text
	// sent only with them comes in blocks (docs/design/frontend-chat.md).
	PublishInterval time.Duration
	// Compression, when set, compresses a request that nears the model's
	// window before it is made. Nil never compresses on its own.
	Compression *Compression
	// Blobs reads the files users attached. Without it a request goes out
	// with a note where each file would be.
	Blobs Blobs
	// Modalities lists what the model can be sent besides text. Without it
	// every kind of file is sent.
	Modalities func(ctx context.Context, modelID string) ([]string, error)
	// Capacity says whether modelID has reached its spending cap for the user
	// whose run this is (an administrator the cap exempts is let through, which
	// is the hook's to decide). Asked before every model request of a run; a
	// run that is refused ends with CodeModelCapacity. Without it there are no
	// caps.
	Capacity func(ctx context.Context, userID uuid.UUID, modelID string) (bool, error)
	// EndUser is the identifier of the person a run is for, put on every model
	// request the run makes (llm.Request.User). Without it requests carry none.
	EndUser func(ctx context.Context, run sqlc.Run) string
	// Reserver holds money back for the requests of capped models while they
	// are out (see api.SpendReserver), so the ledger, which is written when a
	// request ends, is not the only thing a request is checked against. Without
	// it a request is checked against the ledger alone. It serves every path
	// that records in the ledger: the run's requests, its compressions, and the
	// titles the server makes (api.NewServer takes the
	// runner's Recorder).
	Reserver ledger.Reserver
	// Tracer says whose requests are traced - what each carried and what came
	// back - for the 轨迹 view (api.NewTracer: administrators). Without it
	// nothing is.
	Tracer ledger.Tracer
}

func (o Options) withDefaults() Options {
	if o.SystemPrompt == nil {
		o.SystemPrompt = func(context.Context, time.Time, []Tool) string { return "" }
	}
	if o.MaxToolRounds <= 0 {
		o.MaxToolRounds = 100
	}
	if o.MaxRetries < 0 {
		o.MaxRetries = 0
	} else if o.MaxRetries == 0 {
		o.MaxRetries = 3
	}
	if o.PartialInterval <= 0 {
		o.PartialInterval = 1500 * time.Millisecond
	}
	if o.PublishInterval <= 0 {
		o.PublishInterval = 50 * time.Millisecond
	}
	return o
}

const (
	// HistoryLimit is how many transcript rows a request is built from: a
	// safety cap and no more. What keeps a request within the model's window is
	// compression (Options.Compression); a cap that bit would move the start of
	// the history with every new row, and with it the prefix a provider caches.
	HistoryLimit = 2000
	// ToolConcurrency bounds the calls of one round running at once. The
	// prompt asks for independent calls in one round (api/agent_setup.go), so
	// a round of searches and page reads should mostly run together; the bound
	// is there for the services they reach.
	ToolConcurrency = 10

	defaultReaperInterval = 30 * time.Second
	defaultReaperGrace    = 10 * time.Second
)

var defaultLoadBackoff = []time.Duration{
	200 * time.Millisecond,
	500 * time.Millisecond,
	1 * time.Second,
	2 * time.Second,
}

type corruptRunError struct {
	run    sqlc.Run
	parent *uuid.UUID
	err    error
}

func (e *corruptRunError) Error() string { return e.err.Error() }
func (e *corruptRunError) Unwrap() error { return e.err }

// Causes a run's context can end with. errShutdown is the process going away:
// it is not a decision about the run, so nothing terminal is written and the
// next process resumes it. errCancelled is the user pressing stop.
var (
	errShutdown  = errors.New("agent: shutting down")
	errCancelled = errors.New("agent: run cancelled")
)

// Runner executes runs, one goroutine each.
type Runner struct {
	pool   *pgxpool.Pool
	q      *sqlc.Queries
	hub    *Hub
	models ModelResolver
	tools  ToolSource
	opts   Options
	now    func() time.Time
	// usage is the ledger of model requests.
	usage *ledger.Recorder
	// compactor writes the summaries of long conversations.
	compactor *Compactor

	base context.Context
	stop context.CancelCauseFunc

	mu     sync.Mutex
	active map[uuid.UUID]context.CancelCauseFunc
	// executing is every run this process is driving, by id, for LiveOf.
	executing map[uuid.UUID]*execution
	wg        sync.WaitGroup

	// afterRun is told about every run that finishes, once its end is
	// committed and published. Atomic because runs resumed at boot can finish
	// before the caller has set it.
	afterRun atomic.Pointer[func(sqlc.Run)]
	// moreTools are offered after the ToolSource's (AddTools).
	moreTools atomic.Pointer[ToolSource]
	// turnNote is told to each run's model with its input (SetTurnNote).
	turnNote atomic.Pointer[TurnNote]
	// subagents delivers what arrives for a run between its requests, and
	// records a sub-agent's report as its run ends (SetSubagents).
	subagents atomic.Pointer[Subagents]

	reaperInterval time.Duration
	reaperGrace    time.Duration
	loadBackoff    []time.Duration
}

// Subagents is the runner's side of sub-agents (api/subagents.go): what is
// written into a run's transcript between its requests, and what a sub-agent's
// run leaves behind when it ends. Both are called inside one of the run's own
// commits, with its queries, so what they write is the run's step and is
// published with it.
type Subagents interface {
	// Waiting says, cheaply and outside any transaction, whether anything
	// waits for the run: a report for the conversation it answers, a message
	// for the sub-agent it is.
	Waiting(ctx context.Context, run sqlc.Run, parent *uuid.UUID) (bool, error)
	// Take writes what waits for the run into its transcript and returns the
	// rows written. parent is set on a sub-agent's run.
	Take(ctx context.Context, q *sqlc.Queries, run sqlc.Run, parent *uuid.UUID) ([]sqlc.Message, error)
	// Ended records the report of a sub-agent's run that has just ended
	// (run is its terminal row), in the transaction that ends it.
	Ended(ctx context.Context, q *sqlc.Queries, run sqlc.Run, parent uuid.UUID) error
}

// Hooks groups the server-side callbacks attached to a Runner after both the
// runner and API server have been constructed. Nil fields leave any existing
// hook untouched.
type Hooks struct {
	Tools     ToolSource
	TurnNote  TurnNote
	Subagents Subagents
	AfterRun  func(sqlc.Run)
}

// Configure installs any non-nil hooks on r in a single call.
func (r *Runner) Configure(h Hooks) {
	if h.Tools != nil {
		r.AddTools(h.Tools)
	}
	if h.TurnNote != nil {
		r.SetTurnNote(h.TurnNote)
	}
	if h.Subagents != nil {
		r.SetSubagents(h.Subagents)
	}
	if h.AfterRun != nil {
		r.AfterRun(h.AfterRun)
	}
}

// SetSubagents hands the runner its side of sub-agents; like AddTools, it acts
// through the API server, which is made after the runner.
func (r *Runner) SetSubagents(s Subagents) {
	r.subagents.Store(&s)
}

// TurnNote is what a run's model should know that its transcript does not
// say - a document the person edited since the model last wrote it. It is
// asked once per run, at its first request, and added to the run's input
// message on every request of the run; it is never stored. Empty says nothing.
type TurnNote func(ctx context.Context) (string, error)

// AfterRun registers what to do once a run has finished — titling its
// conversation, say. It is called on the run's goroutine and must not block.
func (r *Runner) AfterRun(fn func(sqlc.Run)) {
	r.afterRun.Store(&fn)
}

// AddTools offers every run more tools, after the ToolSource's: the ones that
// act through the API server - scheduling a task - which is made after the
// runner. A run resumed before they are added goes without them that request.
func (r *Runner) AddTools(more ToolSource) {
	r.moreTools.Store(&more)
}

// SetTurnNote has every run's model told what note says, from the next run
// on: like AddTools, it acts through the API server, which is made after the
// runner.
func (r *Runner) SetTurnNote(note TurnNote) {
	r.turnNote.Store(&note)
}

// offered is every tool a request may use.
func (r *Runner) offered(ctx context.Context) []Tool {
	tools := r.tools(ctx)
	if more := r.moreTools.Load(); more != nil {
		tools = append(tools, (*more)(ctx)...)
	}
	return tools
}

func NewRunner(pool *pgxpool.Pool, hub *Hub, models ModelResolver, tools ToolSource, opts Options) *Runner {
	base, stop := context.WithCancelCause(context.Background())
	if tools == nil {
		tools = func(context.Context) []Tool { return nil }
	}
	recorder := ledger.NewRecorder(sqlc.New(pool))
	recorder.SetReserver(opts.Reserver)
	recorder.SetTracer(opts.Tracer)
	return &Runner{
		pool:           pool,
		q:              sqlc.New(pool),
		hub:            hub,
		models:         models,
		tools:          tools,
		opts:           opts.withDefaults(),
		now:            time.Now,
		usage:          recorder,
		compactor:      NewCompactor(pool, recorder),
		base:           base,
		stop:           stop,
		active:         map[uuid.UUID]context.CancelCauseFunc{},
		executing:      map[uuid.UUID]*execution{},
		reaperInterval: defaultReaperInterval,
		reaperGrace:    defaultReaperGrace,
		loadBackoff:    defaultLoadBackoff,
	}
}

// Recorder is the usage ledger the runner writes, which the server's own model
// requests share so that they are held back and counted in one place.
func (r *Runner) Recorder() *ledger.Recorder { return r.usage }

// Hub is where this runner publishes.
func (r *Runner) Hub() *Hub { return r.hub }

// Compactor is the runner's summary writer, for the compressions that are not
// part of a run: the ones a person asks for.
func (r *Runner) Compactor() *Compactor { return r.compactor }

// ActiveRuns reports how many runs this process is currently executing.
func (r *Runner) ActiveRuns() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.active)
}

// Start executes a run in the background. Starting one that is already running
// here is a no-op.
func (r *Runner) Start(runID uuid.UUID) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.active[runID]; ok {
		return
	}
	if r.base.Err() != nil {
		return // shutting down; the next process picks it up
	}
	ctx, cancel := context.WithCancelCause(r.base)
	r.active[runID] = cancel
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		defer func() {
			r.mu.Lock()
			delete(r.active, runID)
			r.mu.Unlock()
			cancel(nil)
		}()
		r.execute(ctx, runID)
	}()
}

// Resume starts every run a previous process left unfinished.
func (r *Runner) Resume(ctx context.Context) error {
	runs, err := r.q.ListRunningRuns(ctx)
	if err != nil {
		return err
	}
	for _, run := range runs {
		slog.InfoContext(ctx, "resuming run", "run_id", run.ID, "conversation_id", run.ConversationID)
		r.Start(run.ID)
	}
	return nil
}

// StartReaper periodically checks for `running` rows that have no active
// goroutine driving them (for example after a transient database outage during
// load or commit) and re-launches them via Start. Runs currently tracked in
// r.active are never touched regardless of how long a tool call takes.
func (r *Runner) StartReaper(ctx context.Context) {
	interval := r.reaperInterval
	if interval <= 0 {
		interval = defaultReaperInterval
	}
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-r.base.Done():
				return
			case <-ticker.C:
				r.ReapOrphans(ctx)
			}
		}
	}()
}

// ReapOrphans performs one orphan-recovery scan and returns how many runs were
// re-launched.
func (r *Runner) ReapOrphans(ctx context.Context) int {
	if ctx.Err() != nil || r.base.Err() != nil {
		return 0
	}
	runs, err := r.q.ListRunningRuns(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.WarnContext(ctx, "reap orphaned runs", "error", err)
		}
		return 0
	}
	now := r.now()
	reaped := 0
	for _, run := range runs {
		if r.reaperGrace > 0 && run.UpdatedAt.Valid && now.Sub(run.UpdatedAt.Time) < r.reaperGrace {
			continue
		}
		r.mu.Lock()
		_, running := r.active[run.ID]
		r.mu.Unlock()
		if running {
			continue
		}
		slog.WarnContext(ctx, "reaping orphaned run", "run_id", run.ID, "conversation_id", run.ConversationID)
		r.Start(run.ID)
		reaped++
	}
	return reaped
}

// LiveOf is a run's work in flight as this process holds it - ahead of the
// database by what was published since the last commit - with the version and
// step of the last batch it published (Batch). ok is false when the run is not
// executing here, and the database's copy is then all there is.
func (r *Runner) LiveOf(runID uuid.UUID) (version int64, step int, live []byte, ok bool) {
	r.mu.Lock()
	ex := r.executing[runID]
	r.mu.Unlock()
	if ex == nil {
		return 0, 0, nil, false
	}
	ex.mu.Lock()
	defer ex.mu.Unlock()
	return ex.run.Version, ex.step, mustJSON(ex.live), true
}

// Cancel stops a run. The caller has already recorded the request in the
// database, so a run that is not executing here — between processes, say —
// sees it when it next starts; Start is called for exactly that case.
func (r *Runner) Cancel(runID uuid.UUID) {
	r.mu.Lock()
	cancel, ok := r.active[runID]
	r.mu.Unlock()
	if ok {
		cancel(errCancelled)
		return
	}
	r.Start(runID)
}

// Shutdown stops every run without finishing it, and waits for the goroutines.
// The runs stay `running` and resume in the next process.
func (r *Runner) Shutdown(ctx context.Context) error {
	r.stop(errShutdown)
	done := make(chan struct{})
	go func() {
		r.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// execute drives one run through its phases until it is terminal or the
// process stops it.
func (r *Runner) execute(ctx context.Context, runID uuid.UUID) {
	ex, err := r.loadWithRetry(runID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) || errors.Is(context.Cause(r.base), errShutdown) {
			return
		}
		var corrupt *corruptRunError
		if errors.As(err, &corrupt) {
			broken := &execution{r: r, run: corrupt.run, parent: corrupt.parent}
			broken.logger().Error("corrupt run state; failing run", "error", corrupt.err)
			broken.fail(corrupt.err)
			return
		}
		slog.Error("load run", "run_id", runID, "error", err)
		return
	}
	if ex == nil {
		return // already terminal
	}
	r.mu.Lock()
	r.executing[runID] = ex
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		delete(r.executing, runID)
		r.mu.Unlock()
	}()
	ctx = WithScope(ctx, Scope{RunID: runID, UserID: ex.run.UserID, ConversationID: ex.run.ConversationID, Parent: ex.parent, State: &RunState{}, FromApp: ex.run.FromApp, Research: ex.run.Research, Unattended: ex.run.Unattended})
	// A panic in a provider adapter, the summariser or anything else on this
	// goroutine would otherwise take the whole process down — and, the run
	// still `running`, take it down again on every restart that resumes it.
	// It ends this run as failed instead.
	defer func() {
		if p := recover(); p != nil {
			ex.logger().Error("run panicked", "panic", p, "stack", string(debug.Stack()))
			ex.fail(fmt.Errorf("panic: %v", p))
		}
	}()

	for {
		if errors.Is(context.Cause(ctx), errShutdown) {
			return
		}
		if ctx.Err() != nil || ex.run.CancelRequested {
			ex.fail(ex.finishCancelled())
			return
		}

		var done bool
		switch ex.cp.Phase {
		case PhaseTools:
			done, err = ex.runTools(ctx)
		default:
			done, err = ex.generate(ctx)
		}
		if err != nil {
			if errors.Is(context.Cause(ctx), errShutdown) {
				return
			}
			// A stop that lands between two steps fails whatever database call
			// or lookup comes next with "context canceled"; that is the stop,
			// not a fault, and the run ends cancelled like any other.
			if ctx.Err() != nil {
				ex.fail(ex.finishCancelled())
				return
			}
			ex.fail(err)
			return
		}
		if done {
			return
		}
	}
}

func (r *Runner) loadWithRetry(runID uuid.UUID) (*execution, error) {
	ex, err := r.load(runID)
	if err == nil || errors.Is(err, pgx.ErrNoRows) || errors.Is(context.Cause(r.base), errShutdown) {
		return ex, err
	}
	var corrupt *corruptRunError
	if errors.As(err, &corrupt) {
		return nil, err
	}
	for attempt, delay := range r.loadBackoff {
		slog.Warn("load run failed; retrying", "run_id", runID, "attempt", attempt+1, "delay", delay, "error", err)
		timer := time.NewTimer(delay)
		select {
		case <-r.base.Done():
			timer.Stop()
			return nil, context.Cause(r.base)
		case <-timer.C:
		}
		ex, err = r.load(runID)
		if err == nil || errors.Is(err, pgx.ErrNoRows) || errors.Is(context.Cause(r.base), errShutdown) {
			return ex, err
		}
		if errors.As(err, &corrupt) {
			return nil, err
		}
	}
	return nil, err
}

func (r *Runner) load(runID uuid.UUID) (*execution, error) {
	// Derive from r.base (cancelled only on process shutdown), NOT the per-run
	// ctx: a run cancelled before load finishes must still load and commit its
	// `cancelled` terminal status.
	ctx, cancel := context.WithTimeout(r.base, 10*time.Second)
	defer cancel()
	run, err := r.q.GetRun(ctx, runID)
	if err != nil {
		return nil, err
	}
	if run.Status != sqlc.RunStatusRunning {
		return nil, nil
	}
	conv, err := r.q.GetConversationKind(ctx, run.ConversationID)
	if err != nil {
		return nil, err
	}
	var parent *uuid.UUID
	if conv.Kind == "subagent" {
		parent = conv.ParentID
	}
	cp, err := decodeCheckpoint(run.Checkpoint)
	if err != nil {
		return nil, &corruptRunError{run: run, parent: parent, err: err}
	}
	live, err := decodeLive(run.Live)
	if err != nil {
		return nil, &corruptRunError{run: run, parent: parent, err: err}
	}
	return &execution{r: r, run: run, cp: cp, live: live, parent: parent}, nil
}

// ShuttingDown reports whether ctx, a run's or one of its tool calls', ended
// because the process is going away rather than because the run was stopped:
// a tool that waits on something should then leave it be, since the run and
// what it waits on both resume in the next process.
func ShuttingDown(ctx context.Context) bool {
	return errors.Is(context.Cause(ctx), errShutdown)
}

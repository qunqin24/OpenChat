// Package api implements the generated ServerInterface on top of the database,
// the blob store, and the agent runner.
package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/approvals"
	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/httpx"
	"github.com/qunqin24/openchat/apps/server/internal/imagesearch"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
	"github.com/qunqin24/openchat/apps/server/internal/usage"
)

// Server wires the handlers to their dependencies.
type Server struct {
	// Serialize partial updates to the search preference and blocklist.
	webSearchMu sync.Mutex
	cfg         *config.Config
	pool        *pgxpool.Pool
	q           *sqlc.Queries
	store       blobStore
	// local is the store's local driver, which is what serves the signed URLs
	// of files kept on this server's disk. Nil when the store has none.
	local func() *storage.Local
	// storageSwitch is the store again when it can be reconfigured while
	// running, which is what the admin storage settings need; nil otherwise.
	storageSwitch *storage.Switch
	// storageMu serializes changes to the storage settings.
	storageMu sync.Mutex
	runner    *agent.Runner
	// secrets seals plugin credentials (internal/secrets); without a key the
	// parts of plugins that need one are refused.
	secrets *secrets.Box
	// approvals coordinates in-process waits for plugin and browser
	// confirmation prompts (internal/approvals).
	approvals approvals.Broker
	// pluginRefreshes holds, by person and plugin, the one-slot channel a token
	// refresh holds while it runs (pluginToken), so concurrent tool calls do
	// not each spend the same refresh token.
	pluginRefreshes sync.Map
	// avatars holds the read URLs issued for account pictures.
	avatars avatarCache
	// usage is the ledger of model requests, for the ones the server makes
	// itself (titles). Runs write theirs through the runner.
	usage *usage.Recorder
	// imageSearch finds the pictures answers describe (pictures.go); nil is
	// the configured service. Tests point it elsewhere.
	imageSearch imagesearch.Searcher
	// moderationClient makes the requests to OpenAI's moderation endpoint; nil
	// is a client with the check's own timeout. Tests point it elsewhere.
	moderationClient *http.Client
	// endUsers makes the identifiers sent with model requests (end_user.go).
	endUsers *EndUsers
	// now is the clock the spending caps' periods are read from; time.Now
	// unless a test has set another.
	now func() time.Time
	// updates is the last look at the project's releases (version.go).
	updates updateChecker
	// browser is the browser tool's sessions and proxy (browser.go).
	browser browsers
	// bg tracks background loops and post-run goroutines for clean shutdown.
	bg bgGroup
	// shuttingDown is set when shutdown starts so /readyz returns 503 immediately.
	shuttingDown atomic.Bool
	// codemodeSlots bounds concurrent plugin_code Goja VMs across the process.
	codemodeOnce  sync.Once
	codemodeSlots chan struct{}
	// fileDeleteWake nudges the background pending_file_deletions worker.
	fileDeleteOnce sync.Once
	fileDeleteWake chan struct{}
}

var _ ServerInterface = (*Server)(nil)

func NewServer(cfg *config.Config, pool *pgxpool.Pool, store storage.Backend, runner *agent.Runner) *Server {
	s := &Server{
		cfg:    cfg,
		pool:   pool,
		q:      sqlc.New(pool),
		store:  store,
		local:  func() *storage.Local { return nil },
		runner: runner,
		usage:  usage.NewRecorder(sqlc.New(pool)),

		endUsers: NewEndUsers(pool),
	}
	if runner != nil {
		// One ledger, and one set of holds against the caps, for every request
		// the process makes.
		s.usage = runner.Recorder()
	}
	switch store := store.(type) {
	case *storage.Switch:
		s.storageSwitch = store
		s.local = store.Local
	case *storage.Local:
		s.local = func() *storage.Local { return store }
	}
	return s
}

// UseSecrets gives the server the box that seals plugin credentials.
func (s *Server) UseSecrets(box *secrets.Box) { s.secrets = box }

// UseEndUsers lets the server share the EndUsers cache constructed for the
// runner instead of keeping a second copy in memory.
func (s *Server) UseEndUsers(eu *EndUsers) {
	if eu != nil {
		s.endUsers = eu
	}
}

// BindRunner attaches the server's runtime hooks (ordered server tools, turn
// notes, sub-agent delivery, and post-run side effects) to r in one call.
func (s *Server) BindRunner(r *agent.Runner) {
	if r == nil {
		return
	}
	r.Configure(agent.Hooks{
		Tools:     s.ServerTools,
		TurnNote:  s.TurnNote,
		Subagents: s.SubagentHooks(),
		AfterRun:  s.AfterRun,
	})
}

// GetHealth reports liveness and, best-effort, database reachability.
func (s *Server) GetHealth(w http.ResponseWriter, r *http.Request) {
	status := HealthStatus("ok")
	if err := s.pool.Ping(r.Context()); err != nil {
		status = HealthStatus("degraded")
	}
	httpx.JSON(w, http.StatusOK, Health{Status: status, Version: s.cfg.Version})
}

// GetLivez reports process liveness without touching external dependencies.
func (s *Server) GetLivez(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// GetReadyz reports whether the server is ready to serve traffic: 503 once
// shutdown has started or when PostgreSQL cannot be reached within 2 seconds.
func (s *Server) GetReadyz(w http.ResponseWriter, r *http.Request) {
	if s.shuttingDown.Load() {
		httpx.JSON(w, http.StatusServiceUnavailable, map[string]string{"status": "shutting_down"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if s.pool == nil {
		httpx.JSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}
	if err := s.pool.Ping(ctx); err != nil {
		httpx.JSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable"})
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// logWarn records a failure that should not fail the request.
func logWarn(r *http.Request, msg string, err error) {
	slog.WarnContext(r.Context(), msg, "error", err, "path", r.URL.Path)
}

// dbErr maps pgx sentinel errors onto the contract's error shape.
func dbErr(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	return err
}

// validateUsername trims a username and rejects the two values the column will
// not hold: empty, and anything containing `@`.
//
// The `@` rule is what keeps usernames and email addresses in disjoint name
// spaces, which sign-in depends on — it takes either one in a single field. A
// CHECK constraint enforces the same rule, so this is the readable error rather
// than the guarantee.
func validateUsername(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	switch {
	case name == "":
		return "", httpx.NewFieldError("name", "name_required", "a username is required")
	case strings.ContainsRune(name, '@'):
		return "", httpx.NewFieldError("name", "name_invalid", "a username cannot contain @")
	}
	return name, nil
}

// conflictingField names the input a duplicate-key error blames, or "" when the
// error is something else.
//
// Checking for a collision before writing would still race with a concurrent
// insert, so the unique index is the check and this reads its verdict. Two
// indexes can fire, and telling a form "that email is taken" when the username
// is what clashed sends the person to fix the wrong field.
func conflictingField(err error) string {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != uniqueViolation {
		return ""
	}
	switch pgErr.ConstraintName {
	case "users_name_lower_idx":
		return "name"
	case "users_email_lower_idx":
		return "email"
	case "channels_name_lower_idx":
		return "channel_name"
	default:
		// A unique index we have not taught this function about. Blaming a
		// field at random would be worse than owning up to a server error.
		return ""
	}
}

// duplicateError turns a duplicate-key error into the field error its form can
// show, or nil when the error was not a duplicate.
func duplicateError(err error) error {
	switch conflictingField(err) {
	case "email":
		return httpx.NewFieldError("email", "email_taken", "that email is already registered")
	case "name":
		return httpx.NewFieldError("name", "name_taken", "that username is already taken")
	case "channel_name":
		return httpx.NewFieldError("name", "channel_name_taken", "a channel with that name already exists")
	default:
		return nil
	}
}

// conversationExists returns httpx.ErrNotFound when the id is unknown, deleted,
// or owned by someone else — the three are indistinguishable to the caller by
// design.
func (s *Server) conversationExists(ctx context.Context, id ConversationId) error {
	user := auth.MustUser(ctx)
	if _, err := s.q.GetConversation(ctx, sqlc.GetConversationParams{ID: id, UserID: &user.ID}); err != nil {
		return dbErr(err)
	}
	return nil
}

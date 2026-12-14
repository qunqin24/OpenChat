// Command openchat runs the OpenChat API server.
//
// Usage:
//
//	openchat            start the HTTP server (migrating on boot)
//	openchat migrate    apply pending migrations and exit
//	openchat rollback   revert the most recent migration and exit
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	// The zone database, inside the binary. The production image (Alpine) installs
	// none, and without it TZ=Asia/Shanghai is silently read as UTC -
	// which would move the day and month a model's spending cap starts over at.
	_ "time/tzdata"

	"github.com/joho/godotenv"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/api"
	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/logging"
	"github.com/qunqin24/openchat/apps/server/internal/plugins"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
)

func main() {
	if err := run(); err != nil {
		slog.Error("fatal", "error", err)
		os.Exit(1)
	}
}

func run() error {
	// Loaded one at a time on purpose: godotenv.Load returns at the first
	// missing file, so passing both paths at once would skip the repo-root .env
	// whenever the server is started from apps/server (which `make ser` does).
	for _, path := range []string{".env", "../../.env"} {
		_ = godotenv.Load(path)
	}

	cfg := config.Load()
	setupLogging(cfg)
	logTimeZone()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	switch command() {
	case "migrate":
		if err := db.Migrate(ctx, pool); err != nil {
			return err
		}
		slog.Info("migrations applied")
		return nil
	case "rollback":
		if err := db.Rollback(ctx, pool); err != nil {
			return err
		}
		slog.Info("migration rolled back")
		return nil
	}

	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	// The key that seals stored external credentials and plugin tokens: loaded
	// before storage and runner start so encrypted S3, channel, search, fetch,
	// moderation, and Pixabay keys can be opened from the first request. Made on
	// the first start in the data directory beside local files, never in the
	// database. A malformed key stops the start; an unwritable path leaves
	// secret sealing off.
	box, source, err := secrets.Load("./data")
	switch {
	case err != nil && box == nil:
		return err
	case err != nil:
		slog.Warn("stored credentials cannot be sealed", "error", err)
	case source == secrets.Generated:
		slog.Info("made the key that seals stored credentials; back up the data directory with the database",
			"file", "./data/"+secrets.KeyFile)
	}

	// Where attachments go is a setting, read from the database and changeable
	// from the admin panel without a restart.
	store, err := api.OpenStorageWithSecrets(ctx, pool, box)
	if err != nil {
		return err
	}

	queries := sqlc.New(pool)
	// The plugins OpenChat ships with, made once, switched off.
	if err := plugins.EnsureBuiltins(ctx, queries); err != nil {
		return err
	}
	// And the skills they come with.
	if err := plugins.EnsureBuiltinSkills(ctx, pool); err != nil {
		return err
	}

	// One end-user identifier cache shared by both the agent runner and
	// server-initiated calls (titles, moderation, etc.).
	endUsers := api.NewEndUsers(pool)

	// The agent layer: runs execute here, in the background, and outlive the
	// requests that start them.
	runner := agent.NewRunner(pool, agent.NewHub(), api.NewModelResolver(pool).UseSecrets(box), api.NewToolSourceWithSecrets(pool, box),
		agent.Options{SystemPrompt: api.NewSystemPromptWithSecrets(pool, box), Blobs: store, Modalities: api.NewModalities(pool),
			Compression: api.NewCompression(pool),
			Capacity:    api.NewCapacityCheck(pool),
			EndUser:     endUsers.ForRun,
			Reserver:    api.NewSpendReserver(pool),
			Tracer:      api.NewTracer(pool)})
	server := api.NewServer(cfg, pool, store, runner)
	server.UseSecrets(box)
	server.UseEndUsers(endUsers)
	// Attach server-side tools, turn notes, sub-agent delivery, and post-run
	// hooks before resuming unfinished runs.
	server.BindRunner(runner)
	// Before the listener opens and before runs resume, so a server started
	// with debug logging on logs recovery in detail, built-in plugin tools are
	// populated, and the browser pool/proxy is ready before any resumed run
	// pins its offered tools for the turn.
	server.LoadSettings(ctx)
	server.ListBuiltinPluginTools(ctx)
	server.StartBrowser(ctx)
	defer server.CloseBrowser()
	// Runs a previous process left unfinished pick up from their checkpoints -
	// after every hook and runtime dependency above is in place: a sub-agent's
	// run resumed without them would end without leaving its report, and a run
	// resumed before StartBrowser would pin the turn without the browser tool.
	if err := runner.Resume(ctx); err != nil {
		return err
	}
	loopCtx, stopLoops := context.WithCancel(ctx)
	defer stopLoops()
	// Recovers runs left `running` without an active goroutine (e.g. after a
	// transient DB error during load).
	runner.StartReaper(loopCtx)
	// Deliberately not waited on: the model catalogue comes from a third party,
	// and a boot that blocked on it would be a boot somebody else can hold up.
	server.StartCatalogRefresh(loopCtx)
	// Temporary chats are deleted a day after they were made.
	server.StartCleanup(loopCtx)
	// Stored objects whose DB rows were deleted are removed asynchronously with retry.
	server.StartFileDeleteWorker(loopCtx)
	// Scheduled tasks start at their times.
	server.StartTaskScheduler(loopCtx)
	// Sub-agent reports nothing else delivered (a process that died) go out.
	server.StartSubagentSweep(loopCtx)

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           api.NewRouter(cfg, server, auth.NewMiddleware(queries)),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// No WriteTimeout: an events stream stays open as long as its page.
		//
		// Requests inherit the signal context, so a shutdown ends the open
		// events streams too. Shutdown waits for connections to go idle, and
		// a stream never would.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("http server listening", "addr", cfg.HTTPAddr, "env", cfg.Env)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		slog.Info("shutting down", "timeout", cfg.ShutdownTimeout)
	}

	server.SetShuttingDown()
	stopLoops()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()
	httpErr := srv.Shutdown(shutdownCtx)
	// Runs are stopped, not finished: they stay `running` and the next process
	// resumes them, so a deploy does not cancel anyone's answer.
	if err := runner.Shutdown(shutdownCtx); err != nil {
		slog.Warn("runs did not stop in time", "error", err)
	}
	if err := server.ShutdownBackground(shutdownCtx); err != nil {
		slog.Warn("background tasks did not stop in time", "error", err)
	}
	return httpErr
}

func command() string {
	if len(os.Args) < 2 {
		return ""
	}
	return os.Args[1]
}

func setupLogging(cfg *config.Config) {
	// Development used to start at Debug. It starts at Info now, in both
	// environments, so that the switch in the admin panel is what turns detail
	// on — a toggle that changes nothing where you develop is not a toggle.
	logging.Setup(cfg.IsProduction(), logging.File{
		Path:     cfg.LogFile,
		MaxBytes: int64(cfg.LogFileMB) << 20,
		Keep:     cfg.LogFileKeep,
	})
}

// logTimeZone says which zone the day and month boundaries are in. A model's
// daily and monthly spending caps start over at the server's local midnight,
// and Go reads an unknown TZ as UTC without a word.
func logTimeZone() {
	_, offset := time.Now().Zone()
	tz := os.Getenv("TZ")
	if tz != "" {
		if _, err := time.LoadLocation(tz); err != nil {
			slog.Warn("TZ is not a known time zone; days and months (spending caps) are counted in UTC", "tz", tz, "error", err)
			return
		}
	}
	slog.Info("time zone", "tz", tz, "utc_offset_hours", float64(offset)/3600)
}

package api

import (
	"context"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"time"
)

var processStartedAt = time.Now()

// GetAdminMetrics exposes lightweight runtime, database pool, SSE, runner, and
// queue gauges in Prometheus text exposition format (version 0.0.4). Mounted
// behind mw.RequireAdmin so non-administrators receive 404.
func (s *Server) GetAdminMetrics(w http.ResponseWriter, r *http.Request) {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	var b strings.Builder
	writeGauge := func(name, help string, value any) {
		fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s gauge\n%s %v\n", name, help, name, name, value)
	}
	writeCounter := func(name, help string, value any) {
		fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s counter\n%s %v\n", name, help, name, name, value)
	}

	writeGauge("openchat_up", "Whether the OpenChat API server is serving requests.", 1)
	writeGauge("openchat_uptime_seconds", "Seconds since the process started.", fmt.Sprintf("%.2f", time.Since(processStartedAt).Seconds()))
	writeGauge("openchat_goroutines", "Number of live Go goroutines.", runtime.NumGoroutine())
	writeGauge("openchat_heap_alloc_bytes", "Current heap bytes allocated and still in use.", mem.HeapAlloc)

	if s.pool != nil {
		st := s.pool.Stat()
		writeGauge("openchat_db_pool_acquired_conns", "PostgreSQL connections currently acquired.", st.AcquiredConns())
		writeGauge("openchat_db_pool_idle_conns", "PostgreSQL connections currently idle.", st.IdleConns())
		writeGauge("openchat_db_pool_total_conns", "Total PostgreSQL connections in the pool.", st.TotalConns())
		writeGauge("openchat_db_pool_max_conns", "Configured PostgreSQL pool maximum connections.", st.MaxConns())
		writeCounter("openchat_db_pool_empty_acquire_total", "Total acquires that had to wait because the pool was empty.", st.EmptyAcquireCount())
	}

	if s.runner != nil {
		writeGauge("openchat_runner_active_runs", "Agent runs currently executing in this process.", s.runner.ActiveRuns())
		if hub := s.runner.Hub(); hub != nil {
			subs, topics := hub.Stats()
			writeGauge("openchat_sse_subscriptions", "Active conversation SSE event streams.", subs)
			writeGauge("openchat_sse_topics", "Distinct conversations with active SSE subscribers.", topics)
		}
	}

	s.codemodeOnce.Do(func() {
		if s.codemodeSlots == nil {
			s.codemodeSlots = make(chan struct{}, maxConcurrentScripts)
		}
	})
	writeGauge("openchat_codemode_active_scripts", "Plugin Goja scripts currently executing.", len(s.codemodeSlots))
	writeGauge("openchat_pending_approvals", "Plugin and browser confirmation prompts currently awaiting a user decision.", s.approvals.Pending())

	if s.pool != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		var pendingFiles int64
		if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM pending_file_deletions`).Scan(&pendingFiles); err == nil {
			writeGauge("openchat_pending_file_deletions", "Queued object-storage deletions awaiting worker completion.", pendingFiles)
		}
		var pendingDispatches int64
		if err := s.pool.QueryRow(ctx, `SELECT count(*) FROM scheduled_task_dispatches WHERE status = 'pending'`).Scan(&pendingDispatches); err == nil {
			writeGauge("openchat_pending_task_dispatches", "Claimed scheduled task turns awaiting run creation.", pendingDispatches)
		}
	}

	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}

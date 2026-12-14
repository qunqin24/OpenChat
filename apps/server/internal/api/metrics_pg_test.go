package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
)

func TestAdminMetricsAndSearchTrgmIndexes(t *testing.T) {
	pool := dbtest.Pool(t, "api_metrics")
	ctx := context.Background()

	// Verify pg_trgm extension and both partial GIN trigram indexes exist.
	for _, idx := range []string{"conversations_title_trgm_idx", "messages_content_trgm_idx"} {
		var exists bool
		if err := pool.QueryRow(ctx,
			`SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = $1)`, idx).Scan(&exists); err != nil {
			t.Fatal(err)
		}
		if !exists {
			t.Errorf("expected trigram index %s to exist after migration", idx)
		}
	}

	hub := agent.NewHub()
	runner := agent.NewRunner(pool, hub, NewModelResolver(pool), nil, agent.Options{})
	t.Cleanup(func() { _ = runner.Shutdown(context.Background()) })
	server := NewServer(&config.Config{}, pool, nil, runner)

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/metrics", nil)
	server.GetAdminMetrics(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("metrics status = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Fatalf("metrics Content-Type = %q", ct)
	}
	body := rec.Body.String()
	for _, metric := range []string{
		"openchat_up 1",
		"openchat_db_pool_max_conns",
		"openchat_runner_active_runs",
		"openchat_sse_subscriptions",
		"openchat_codemode_active_scripts",
		"openchat_pending_approvals",
		"openchat_pending_file_deletions",
		"openchat_pending_task_dispatches",
	} {
		if !strings.Contains(body, metric) {
			t.Errorf("metrics response missing %q:\n%s", metric, body)
		}
	}
}

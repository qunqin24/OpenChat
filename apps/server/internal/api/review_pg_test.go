package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
)

func TestReviewStorageSwitch(t *testing.T) {
	pool := dbtest.Pool(t, "file_switch")
	q := sqlc.New(pool)
	ctx := context.Background()
	sw := storage.NewSwitch([]byte("testingtestingtestingtesting1234"))
	a, b := t.TempDir(), t.TempDir()
	if err := sw.Apply(ctx, storage.Settings{Driver: storage.DriverLocal, LocalDir: a}); err != nil {
		t.Fatal(err)
	}
	old := sw.Local()
	defer old.Close()
	key := "uploads/" + uuid.NewString() + ".txt"
	if err := sw.PutObject(ctx, key, "text/plain", []byte("sample")); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Add(time.Second)
	server := &Server{pool: pool, q: q, store: sw, now: func() time.Time { return now }}
	if err := server.enqueueFileDeletions(ctx, q, []string{key}); err != nil {
		t.Fatal(err)
	}
	if err := sw.Apply(ctx, storage.Settings{Driver: storage.DriverLocal, LocalDir: b}); err != nil {
		t.Fatal(err)
	}
	defer sw.Local().Close()
	if err := sw.PutObject(ctx, key, "text/plain", []byte("unrelated")); err != nil {
		t.Fatal(err)
	}
	count := server.DrainFileDeletions(ctx)
	var pending int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM pending_file_deletions WHERE storage_key=$1", key).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	if pending != 1 || count != 0 || !old.Has(key) || !sw.Local().Has(key) {
		t.Fatalf("changed location: old=%v new=%v removed=%d queue=%d", old.Has(key), sw.Local().Has(key), count, pending)
	}
	// Reopen the original directory as on restart. The job is still durable.
	if err := sw.Apply(ctx, storage.Settings{Driver: storage.DriverLocal, LocalDir: a}); err != nil {
		t.Fatal(err)
	}
	defer sw.Local().Close()
	now = now.Add(time.Minute)
	if server.DrainFileDeletions(ctx) != 1 || old.Has(key) {
		t.Error("did not finish deleting the original object after restoring its location")
	}
}

func TestReviewUnavailableKey(t *testing.T) {
	pool := dbtest.Pool(t, "review_keys")
	ctx := context.Background()
	server := &Server{pool: pool, q: sqlc.New(pool), secrets: &secrets.Box{}}
	name := "review-" + uuid.NewString()
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM channels WHERE name=$1", name) })
	body := `{"name":"` + name + `","type":"openai-compatible","baseUrl":"https://example.invalid/v1","apiKey":"dummy-test-value"}`
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	admin := sqlc.User{ID: uuid.New(), Email: "review@test.invalid", Role: sqlc.UserRoleAdmin}
	server.CreateChannel(rec, req.WithContext(auth.WithUser(ctx, admin)))
	var written bool
	if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM channels WHERE name=$1 AND api_key='dummy-test-value')", name).Scan(&written); err != nil {
		t.Fatal(err)
	}
	if written || rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "secret_key_missing") {
		t.Errorf("missing encryption key, HTTP %d, plaintext persisted=%v", rec.Code, written)
	}
}

func TestReviewMixedKeys(t *testing.T) {
	pool := dbtest.Pool(t, "review_keys")
	ctx := context.Background()
	q := sqlc.New(pool)
	first, other := newTestBox(t), newTestBox(t)
	sealed, err := first.SealString("existing")
	if err != nil {
		t.Fatal(err)
	}
	var second uuid.UUID
	for _, key := range []string{sealed, "legacy"} {
		channel, err := q.CreateChannel(ctx, sqlc.CreateChannelParams{Name: uuid.NewString(), Type: sqlc.ChannelTypeOpenaiCompatible, BaseUrl: "https://example.invalid", ApiKey: key})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM channels WHERE id=$1", channel.ID) })
		second = channel.ID
	}
	if report, err := ReencryptCredentials(ctx, pool, other); err == nil || report != (ReencryptReport{}) {
		t.Fatalf("wrong key must abort migration: report=%+v err=%v", report, err)
	}
	row, err := q.GetChannel(ctx, second)
	if err != nil {
		t.Fatal(err)
	}
	if row.ApiKey != "legacy" {
		t.Error("failed migration modified the original row")
	}
}

// Pause the rename between taking its task lock and updating the matching
// conversation title. Run the real startTaskRun concurrently on another connection.
type reviewTitleBarrier struct {
	reached chan uint32
	proceed chan struct{}
}

func (b *reviewTitleBarrier) TraceQueryStart(ctx context.Context, c *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	if strings.Contains(q.SQL, "name: UpdateConversationTitle") {
		select {
		case b.reached <- c.PgConn().PID():
		case <-ctx.Done():
			return ctx
		}
		select {
		case <-b.proceed:
		case <-ctx.Done():
		}
	}
	return ctx
}

func (*reviewTitleBarrier) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func reviewConcurrentRename(t *testing.T, s *Server, user sqlc.User, task Task) {
	t.Helper()
	row, err := s.q.GetTask(context.Background(), sqlc.GetTaskParams{ID: task.Id, UserID: user.ID})
	if err != nil {
		t.Fatal(err)
	}
	barrier := &reviewTitleBarrier{reached: make(chan uint32), proceed: make(chan struct{})}
	config := s.pool.Config()
	config.ConnConfig.Tracer = barrier
	edits, err := pgxpool.NewWithConfig(context.Background(), config)
	if err != nil {
		t.Fatal(err)
	}
	defer edits.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	editor := &Server{pool: edits, q: sqlc.New(edits)}
	renamed, started := make(chan error, 1), make(chan error, 1)
	go func() {
		title := "evening"
		_, err := editor.updateTask(ctx, user, task.Id, taskChange{title: &title}, ModerationSourceTask)
		renamed <- err
	}()
	var pid uint32
	select {
	case err := <-renamed:
		t.Fatalf("rename did not reach title update, err=%v", err)
	case pid = <-barrier.reached:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	go func() { _, err := s.startTaskRun(ctx, user, row, false); started <- err }()
	// Release the editor once the starter has reached the competing row.
	for {
		var waiting bool
		if err := s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid)))", int(pid)).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case err := <-started:
			close(barrier.proceed)
			if editErr := <-renamed; err != nil || editErr != nil {
				t.Errorf("startTaskRun=%v, updateTask=%v", err, editErr)
			}
			return
		case <-time.After(10 * time.Millisecond):
		}
	}
	close(barrier.proceed)
	runErr, editErr := <-started, <-renamed
	if runErr != nil || editErr != nil {
		t.Errorf("startTaskRun=%v, updateTask=%v", runErr, editErr)
	}
}

// Keep a concurrent key rotation uncommitted until the migrator reaches its
// first lock on the same row. The migrator must not restore the stale value.
func TestReviewRotationDuringMigration(t *testing.T) {
	pool := dbtest.Pool(t, "review_rotation")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	q := sqlc.New(pool)
	box := newTestBox(t)
	set := func(q *sqlc.Queries, key string) {
		raw, err := json.Marshal(key)
		if err != nil {
			t.Fatal(err)
		}
		if err := q.SetSetting(ctx, sqlc.SetSettingParams{Key: settingWebSearchKey, Value: raw}); err != nil {
			t.Fatal(err)
		}
	}
	set(q, "previous")
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM app_settings WHERE key=$1", settingWebSearchKey)
	})
	rotation, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer rotation.Rollback(ctx)
	rotated, err := box.SealString("rotated")
	if err != nil {
		t.Fatal(err)
	}
	set(q.WithTx(rotation), rotated)
	done := make(chan error, 1)
	go func() { _, err := ReencryptCredentials(ctx, pool, box); done <- err }()
	for {
		var waiting bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid)))", int(rotation.Conn().PgConn().PID())).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case err := <-done:
			if err != nil {
				t.Fatal(err)
			}
			return
		case <-time.After(10 * time.Millisecond):
		}
	}
	if err := rotation.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	_, value, err := loadWebSearchWithSecrets(ctx, q, box)
	if err != nil {
		t.Fatal(err)
	}
	if value != "rotated" {
		t.Error("migration overwrote a freshly rotated credential with the previous value")
	}
}

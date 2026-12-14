package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
)

// cleanupFixture is a server on a real local disk, with helpers that lay down
// conversations, attachments and files and then age them: the passes are all
// about what is old enough, so the clock is moved by editing the rows and the
// file times rather than by waiting.
type cleanupFixture struct {
	t      *testing.T
	pool   *pgxpool.Pool
	local  *storage.Local
	server *Server
	user   uuid.UUID
}

func newCleanupFixture(t *testing.T) *cleanupFixture {
	t.Helper()
	pool := dbtest.Pool(t, "api_cleanup")
	local, err := storage.NewLocal(filepath.Join(t.TempDir(), "data"), []byte("test-secret"), "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = local.Close() })
	f := &cleanupFixture{t: t, pool: pool, local: local, user: uuid.New()}
	f.server = NewServer(&config.Config{}, pool, local, nil)
	// Cleanup scans all users and the worker consumes all due jobs.
	// Reset its queue and settings only in this dedicated fixture database.
	f.exec("DELETE FROM pending_file_deletions")
	f.exec("DELETE FROM app_settings WHERE key = $1", settingAuditLogRetentionDays)
	f.exec(`INSERT INTO users (id, email, name) VALUES ($1, $2, 'cleanup')`, f.user, f.user.String()+"@test.invalid")
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, f.user) })
	return f
}

func (f *cleanupFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.pool.Exec(context.Background(), sql, args...); err != nil {
		f.t.Fatalf("%s: %v", sql, err)
	}
}

// conversation inserts one, with a user message carrying an attachment whose
// file is on the disk, and returns the conversation id and the file's key.
func (f *cleanupFixture) conversation(temporary bool, age, deletedAge time.Duration) (uuid.UUID, string) {
	f.t.Helper()
	ctx := context.Background()
	var id uuid.UUID
	var deletedAt *time.Time
	if deletedAge > 0 {
		at := time.Now().Add(-deletedAge)
		deletedAt = &at
	}
	if err := f.pool.QueryRow(ctx, `INSERT INTO conversations (user_id, temporary, created_at, deleted_at)
		VALUES ($1, $2, $3, $4) RETURNING id`, f.user, temporary, time.Now().Add(-age), deletedAt).Scan(&id); err != nil {
		f.t.Fatal(err)
	}
	var message uuid.UUID
	if err := f.pool.QueryRow(ctx, `INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', 'hi') RETURNING id`, id).Scan(&message); err != nil {
		f.t.Fatal(err)
	}
	// A run too: it cascades with the conversation, and must not stop it.
	f.exec(`INSERT INTO runs (conversation_id, user_id, input_message_id, model_id, status, finished_at)
		VALUES ($1, $2, $3, 'm', 'completed', now())`, id, f.user, message)
	key := f.file()
	f.exec(`INSERT INTO attachments (message_id, user_id, storage_key, filename, content_type, size_bytes)
		VALUES ($1, $2, $3, 'a.png', 'image/png', 4)`, message, f.user, key)
	return id, key
}

// upload inserts an attachment no message claimed, created age ago.
func (f *cleanupFixture) upload(age time.Duration) string {
	f.t.Helper()
	key := f.file()
	f.exec(`INSERT INTO attachments (user_id, storage_key, filename, content_type, size_bytes, created_at)
		VALUES ($1, $2, 'a.png', 'image/png', 4, $3)`, f.user, key, time.Now().Add(-age))
	return key
}

// file writes a new file under uploads/ and returns its key.
func (f *cleanupFixture) file() string {
	f.t.Helper()
	key := fmt.Sprintf("uploads/2026/10/10/%s.png", uuid.New())
	if _, err := f.local.Put(key, strings.NewReader("data"), 100); err != nil {
		f.t.Fatal(err)
	}
	return key
}

// age makes a file on the disk look as if it was written age ago.
func (f *cleanupFixture) age(key string, age time.Duration) {
	f.t.Helper()
	at := time.Now().Add(-age)
	if err := os.Chtimes(filepath.Join(f.local.Dir(), filepath.FromSlash(key)), at, at); err != nil {
		f.t.Fatal(err)
	}
}

func (f *cleanupFixture) conversationExists(id uuid.UUID) bool {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(context.Background(), `SELECT count(*) FROM conversations WHERE id = $1`, id).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n == 1
}

func (f *cleanupFixture) rowExists(key string) bool {
	f.t.Helper()
	var n int
	if err := f.pool.QueryRow(context.Background(), `SELECT count(*) FROM attachments WHERE storage_key = $1`, key).Scan(&n); err != nil {
		f.t.Fatal(err)
	}
	return n == 1
}

func (f *cleanupFixture) fileExists(key string) bool { return f.local.Has(key) }

func TestCleanupTemporaryChatsTakeTheirFilesWithThem(t *testing.T) {
	f := newCleanupFixture(t)

	oldChat, oldFile := f.conversation(true, temporaryLifetime+time.Hour, 0)
	freshChat, freshFile := f.conversation(true, time.Hour, 0)
	// A permanent conversation of the same age is none of this pass's business.
	permanent, permanentFile := f.conversation(false, 3*temporaryLifetime, 0)

	f.server.CleanupNow(context.Background())

	f.server.DrainFileDeletions(context.Background())
	if f.conversationExists(oldChat) || f.rowExists(oldFile) || f.fileExists(oldFile) {
		t.Error("an expired temporary chat left its conversation, attachment row or file behind")
	}
	if !f.conversationExists(freshChat) || !f.rowExists(freshFile) || !f.fileExists(freshFile) {
		t.Error("a temporary chat inside its day was touched")
	}
	if !f.conversationExists(permanent) || !f.rowExists(permanentFile) || !f.fileExists(permanentFile) {
		t.Error("a permanent conversation was touched")
	}
}

func TestCleanupPurgesDeletedConversationsAfterRetention(t *testing.T) {
	f := newCleanupFixture(t)

	past, pastFile := f.conversation(false, 90*24*time.Hour, deletedRetention+time.Hour)
	within, withinFile := f.conversation(false, 90*24*time.Hour, deletedRetention-time.Hour)
	live, liveFile := f.conversation(false, 90*24*time.Hour, 0)

	f.server.CleanupNow(context.Background())

	f.server.DrainFileDeletions(context.Background())
	if f.conversationExists(past) || f.rowExists(pastFile) || f.fileExists(pastFile) {
		t.Error("a conversation deleted past the retention was kept")
	}
	if !f.conversationExists(within) || !f.rowExists(withinFile) || !f.fileExists(withinFile) {
		t.Error("a conversation deleted inside the retention was purged")
	}
	if !f.conversationExists(live) || !f.rowExists(liveFile) || !f.fileExists(liveFile) {
		t.Error("a conversation that was never deleted was purged")
	}
}

func TestCleanupWorksOffABacklogInBatches(t *testing.T) {
	f := newCleanupFixture(t)
	const n = cleanupBatch*2 + 5
	f.exec(`INSERT INTO conversations (user_id, temporary, created_at)
		SELECT $1, true, now() - interval '3 days' FROM generate_series(1, $2)`, f.user, n)

	f.server.CleanupNow(context.Background())

	var left int
	if err := f.pool.QueryRow(context.Background(), `SELECT count(*) FROM conversations WHERE user_id = $1`, f.user).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Errorf("%d of %d expired conversations are left after one pass", left, n)
	}
}

func TestCleanupDeletesExpiredSessionsAndKeepsLiveOnes(t *testing.T) {
	f := newCleanupFixture(t)
	f.exec(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() - interval '1 minute')`,
		f.user, []byte("expired-"+f.user.String()))
	f.exec(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
		f.user, []byte("live-"+f.user.String()))

	f.server.CleanupNow(context.Background())

	var expired, live int
	if err := f.pool.QueryRow(context.Background(),
		`SELECT count(*) FILTER (WHERE expires_at <= now()), count(*) FILTER (WHERE expires_at > now())
		 FROM sessions WHERE user_id = $1`, f.user).Scan(&expired, &live); err != nil {
		t.Fatal(err)
	}
	if expired != 0 {
		t.Errorf("%d expired session(s) survived the pass", expired)
	}
	if live != 1 {
		t.Errorf("live sessions = %d, want the unexpired one kept", live)
	}
}

func TestCleanupRemovesUnclaimedUploads(t *testing.T) {
	f := newCleanupFixture(t)

	stale := f.upload(unclaimedUploadLifetime + time.Hour)
	fresh := f.upload(time.Hour)
	// An old upload that a message did claim is an attachment, not an upload.
	_, claimed := f.conversation(false, 3*unclaimedUploadLifetime, 0)
	f.exec(`UPDATE attachments SET created_at = now() - interval '5 days' WHERE storage_key = $1`, claimed)

	f.server.CleanupNow(context.Background())

	f.server.DrainFileDeletions(context.Background())
	if f.rowExists(stale) || f.fileExists(stale) {
		t.Error("a stale unclaimed upload was kept")
	}
	if !f.rowExists(fresh) || !f.fileExists(fresh) {
		t.Error("an unclaimed upload from the last hour was removed")
	}
	if !f.rowExists(claimed) || !f.fileExists(claimed) {
		t.Error("an old attachment that belongs to a message was removed")
	}
}

func TestCleanupSweepsOrphanedFilesButNeverLiveOnes(t *testing.T) {
	f := newCleanupFixture(t)

	// What a cascade used to leave behind: a file with no row, long ago.
	orphan := f.file()
	f.age(orphan, orphanGrace+time.Hour)
	// A file with no row that is recent could be anybody's, and is left.
	recentOrphan := f.file()
	// A file with a row is live however old it is: a conversation from last
	// year, and an upload still waiting to be sent.
	_, oldLive := f.conversation(false, 400*24*time.Hour, 0)
	f.age(oldLive, 400*24*time.Hour)
	pending := f.upload(time.Hour)
	f.age(pending, 3*orphanGrace)
	// Something that is not an upload at all.
	if _, err := f.local.Put("keep/other.txt", strings.NewReader("x"), 10); err != nil {
		t.Fatal(err)
	}
	f.age("keep/other.txt", 10*orphanGrace)
	// An upload that died halfway, and one that may still be going.
	dir := filepath.Join(f.local.Dir(), "uploads", "2026", "10", "10")
	staleTemp, liveTemp := filepath.Join(dir, ".tmp-stale"), filepath.Join(dir, ".tmp-live")
	for _, p := range []string{staleTemp, liveTemp} {
		if err := os.WriteFile(p, []byte("half"), 0o640); err != nil {
			t.Fatal(err)
		}
	}
	long := time.Now().Add(-3 * orphanGrace)
	if err := os.Chtimes(staleTemp, long, long); err != nil {
		t.Fatal(err)
	}

	f.server.CleanupNow(context.Background())

	if f.fileExists(orphan) {
		t.Error("an old file with no attachment was kept")
	}
	if !f.fileExists(recentOrphan) {
		t.Error("a recent file with no attachment was removed")
	}
	if !f.fileExists(oldLive) || !f.rowExists(oldLive) {
		t.Error("a file that a live attachment names was removed")
	}
	if !f.fileExists(pending) || !f.rowExists(pending) {
		t.Error("the file of a pending upload was removed")
	}
	if !f.fileExists("keep/other.txt") {
		t.Error("a file outside uploads/ was swept")
	}
	if _, err := os.Stat(staleTemp); !errors.Is(err, os.ErrNotExist) {
		t.Error("a stale temporary file was kept")
	}
	if _, err := os.Stat(liveTemp); err != nil {
		t.Error("a recent temporary file was removed")
	}
}

// A failed object must not stop the rest or disappear from the queue.
func TestCleanupSurvivesAFileThatWillNotGo(t *testing.T) {
	f := newCleanupFixture(t)
	first, firstFile := f.conversation(true, 3*temporaryLifetime, 0)
	second, secondFile := f.conversation(true, 3*temporaryLifetime, 0)

	// A directory where the file should be: removing it fails (it is not empty).
	path := filepath.Join(f.local.Dir(), filepath.FromSlash(firstFile))
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(path, "inner"), 0o750); err != nil {
		t.Fatal(err)
	}

	f.server.CleanupNow(context.Background())

	f.server.DrainFileDeletions(context.Background())
	if f.conversationExists(first) || f.conversationExists(second) || f.rowExists(firstFile) || f.rowExists(secondFile) {
		t.Error("rows were not deleted")
	}
	if f.fileExists(secondFile) {
		t.Error("the file after the failing one was not removed")
	}
	// Simulate a prolonged outage, beyond the former 20-attempt cutoff.
	f.exec("UPDATE pending_file_deletions SET attempts = 20, next_attempt_at = now() WHERE storage_key = $1", firstFile)
	f.server.DrainFileDeletions(context.Background())
	var retry bool
	if err := f.pool.QueryRow(context.Background(), `SELECT attempts=21 AND last_error IS NOT NULL AND next_attempt_at > now()
		FROM pending_file_deletions WHERE storage_key=$1`, firstFile).Scan(&retry); err != nil || !retry {
		t.Fatalf("expected a retained job with backoff: retry=%t err=%v", retry, err)
	}
}

// The periods come from System settings: reported with their defaults, saved
// together or not at all, and used by the next pass.
func TestCleanupPeriodsAreSettings(t *testing.T) {
	f := newCleanupFixture(t)
	ctx := context.Background()
	clear := func() {
		_, _ = f.pool.Exec(context.Background(), `DELETE FROM app_settings WHERE key = ANY($1)`,
			[]string{settingDeletedRetentionDays, settingUnsentUploadHours, settingOrphanFileHours, settingAuditLogRetentionDays})
	}
	clear()
	t.Cleanup(clear)

	admin := sqlc.User{ID: f.user, Email: f.user.String() + "@test.invalid", Role: sqlc.UserRoleAdmin}
	call := func(body string) (int, SystemSettings) {
		rec := httptest.NewRecorder()
		var req *http.Request
		if body == "" {
			req = httptest.NewRequest(http.MethodGet, "/", nil)
			req = req.WithContext(auth.WithUser(req.Context(), admin))
			f.server.GetSystemSettings(rec, req)
		} else {
			req = httptest.NewRequest(http.MethodPatch, "/", strings.NewReader(body))
			req = req.WithContext(auth.WithUser(req.Context(), admin))
			f.server.UpdateSystemSettings(rec, req)
		}
		var out SystemSettings
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}

	if code, got := call(""); code != http.StatusOK || got.DeletedRetentionDays != 30 || got.UnsentUploadHours != 24 || got.OrphanFileHours != 24 || got.AuditLogRetentionDays != 0 {
		t.Fatalf("defaults: %d %+v", code, got)
	}
	for _, days := range []int{-1, 3651} {
		if code, _ := call(fmt.Sprintf(`{"auditLogRetentionDays":%d,"deletedRetentionDays":7}`, days)); code != http.StatusBadRequest {
			t.Fatalf("invalid audit retention %d accepted: %d", days, code)
		}
	}
	if code, got := call(`{"auditLogRetentionDays":90}`); code != http.StatusOK || got.AuditLogRetentionDays != 90 || got.DeletedRetentionDays != 30 {
		t.Fatalf("enable audit retention: %d %+v", code, got)
	}
	if code, got := call(`{"orphanFileHours":24}`); code != http.StatusOK || got.AuditLogRetentionDays != 90 {
		t.Fatalf("unrelated edit changed audit retention: %d %+v", code, got)
	}
	if code, got := call(`{"auditLogRetentionDays":0}`); code != http.StatusOK || got.AuditLogRetentionDays != 0 {
		t.Fatalf("disable audit retention: %d %+v", code, got)
	}
	// One out of range: none of the periods is saved.
	if code, _ := call(`{"deletedRetentionDays":7,"unsentUploadHours":0,"orphanFileHours":48}`); code != http.StatusBadRequest {
		t.Fatalf("out of range accepted: %d", code)
	}
	if _, got := call(""); got.DeletedRetentionDays != 30 || got.OrphanFileHours != 24 {
		t.Fatalf("a rejected update changed something: %+v", got)
	}
	if code, got := call(`{"deletedRetentionDays":2,"unsentUploadHours":6,"orphanFileHours":48}`); code != http.StatusOK ||
		got.DeletedRetentionDays != 2 || got.UnsentUploadHours != 6 || got.OrphanFileHours != 48 {
		t.Fatalf("update: %d %+v", code, got)
	}

	// Deleted three days ago: past a two-day retention, though well within the
	// default thirty. Deleted a day ago: kept.
	past, pastFile := f.conversation(false, 10*24*time.Hour, 3*24*time.Hour)
	recent, _ := f.conversation(false, 10*24*time.Hour, 24*time.Hour)
	f.server.CleanupNow(ctx)
	f.server.DrainFileDeletions(ctx)
	if f.conversationExists(past) || f.fileExists(pastFile) {
		t.Fatal("a conversation past the configured retention was kept")
	}
	if !f.conversationExists(recent) {
		t.Fatal("a conversation within the configured retention was purged")
	}
}

func TestCleanupPurgesGrowingTables(t *testing.T) {
	f := newCleanupFixture(t)
	ctx := context.Background()

	convID, _ := f.conversation(false, 2*time.Hour, 0)
	var runID uuid.UUID
	if err := f.pool.QueryRow(ctx, `SELECT id FROM runs WHERE conversation_id = $1`, convID).Scan(&runID); err != nil {
		t.Fatal(err)
	}
	// Mark a second running run so a pending confirmation on a live run is not expired.
	var msgID uuid.UUID
	if err := f.pool.QueryRow(ctx, `SELECT id FROM messages WHERE conversation_id = $1 LIMIT 1`, convID).Scan(&msgID); err != nil {
		t.Fatal(err)
	}
	var liveRunID uuid.UUID
	if err := f.pool.QueryRow(ctx, `INSERT INTO runs (conversation_id, user_id, input_message_id, model_id, status)
		VALUES ($1, $2, $3, 'm', 'running') RETURNING id`, convID, f.user, msgID).Scan(&liveRunID); err != nil {
		t.Fatal(err)
	}

	oldConf, recentConf, pendingConf := uuid.New(), uuid.New(), uuid.New()
	f.exec(`INSERT INTO plugin_confirmations (id, run_id, conversation_id, user_id, call_id, seq, site, tool, arguments, status, created_at)
		VALUES ($1, $2, $3, $4, 'c1', 1, 'example.com', 'click', '{}', 'allowed', $5)`,
		oldConf, runID, convID, f.user, time.Now().Add(-10*24*time.Hour))
	f.exec(`INSERT INTO plugin_confirmations (id, run_id, conversation_id, user_id, call_id, seq, site, tool, arguments, status, created_at)
		VALUES ($1, $2, $3, $4, 'c2', 1, 'example.com', 'click', '{}', 'allowed', $5)`,
		recentConf, runID, convID, f.user, time.Now().Add(-2*24*time.Hour))
	f.exec(`INSERT INTO plugin_confirmations (id, run_id, conversation_id, user_id, call_id, seq, site, tool, arguments, status, created_at)
		VALUES ($1, $2, $3, $4, 'c3', 1, 'example.com', 'click', '{}', 'pending', $5)`,
		pendingConf, liveRunID, convID, f.user, time.Now().Add(-10*24*time.Hour))

	var oldCallID, recentCallID int64
	if err := f.pool.QueryRow(ctx, `INSERT INTO plugin_calls (user_id, conversation_id, plugin_slug, tool, ok, created_at)
		VALUES ($1, $2, 'p', 't', true, $3) RETURNING id`, f.user, convID, time.Now().Add(-100*24*time.Hour)).Scan(&oldCallID); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(ctx, `INSERT INTO plugin_calls (user_id, conversation_id, plugin_slug, tool, ok, created_at)
		VALUES ($1, $2, 'p', 't', true, $3) RETURNING id`, f.user, convID, time.Now().Add(-10*24*time.Hour)).Scan(&recentCallID); err != nil {
		t.Fatal(err)
	}

	var oldActionID, recentActionID int64
	if err := f.pool.QueryRow(ctx, `INSERT INTO browser_actions (user_id, conversation_id, site, action, outcome, created_at)
		VALUES ($1, $2, 'example.com', 'click', 'ok', $3) RETURNING id`, f.user, convID, time.Now().Add(-100*24*time.Hour)).Scan(&oldActionID); err != nil {
		t.Fatal(err)
	}
	if err := f.pool.QueryRow(ctx, `INSERT INTO browser_actions (user_id, conversation_id, site, action, outcome, created_at)
		VALUES ($1, $2, 'example.com', 'click', 'ok', $3) RETURNING id`, f.user, convID, time.Now().Add(-10*24*time.Hour)).Scan(&recentActionID); err != nil {
		t.Fatal(err)
	}

	oldImg, recentImg := uuid.New(), uuid.New()
	f.exec(`INSERT INTO image_requests (id, user_id, count, status, created_at) VALUES ($1, $2, 1, 'done', $3)`,
		oldImg, f.user, time.Now().Add(-10*24*time.Hour))
	f.exec(`INSERT INTO image_requests (id, user_id, count, status, created_at) VALUES ($1, $2, 1, 'done', $3)`,
		recentImg, f.user, time.Now().Add(-2*24*time.Hour))

	oldResearch, recentResearch := uuid.New(), uuid.New()
	f.exec(`INSERT INTO research_starts (id, user_id, created_at) VALUES ($1, $2, $3)`,
		oldResearch, f.user, time.Now().Add(-70*24*time.Hour))
	f.exec(`INSERT INTO research_starts (id, user_id, created_at) VALUES ($1, $2, $3)`,
		recentResearch, f.user, time.Now().Add(-20*24*time.Hour))

	f.server.CleanupNow(ctx)

	count := func(query string, arg any) int {
		var n int
		if err := f.pool.QueryRow(ctx, query, arg).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if count(`SELECT count(*) FROM plugin_confirmations WHERE id = $1`, oldConf) != 0 {
		t.Error("old settled plugin_confirmation was not deleted")
	}
	if count(`SELECT count(*) FROM plugin_confirmations WHERE id = $1`, recentConf) != 1 {
		t.Error("recent plugin_confirmation was deleted")
	}
	if count(`SELECT count(*) FROM plugin_confirmations WHERE id = $1`, pendingConf) != 1 {
		t.Error("pending plugin_confirmation on live run was deleted")
	}
	assertAuditKept := func() {
		t.Helper()
		if count(`SELECT count(*) FROM plugin_calls WHERE id = $1`, oldCallID) != 1 ||
			count(`SELECT count(*) FROM browser_actions WHERE id = $1`, oldActionID) != 1 {
			t.Fatal("deleted audit history without an explicit, valid retention period")
		}
	}
	assertAuditKept() // Unconfigured on upgrade.
	for _, raw := range []string{"0", "-1", "3651", `"invalid"`, "3650"} {
		f.exec("INSERT INTO app_settings (key,value) VALUES ($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value=excluded.value", settingAuditLogRetentionDays, raw)
		f.server.CleanupNow(ctx)
		assertAuditKept()
	}
	f.exec("UPDATE app_settings SET value='90'::jsonb WHERE key=$1", settingAuditLogRetentionDays)
	f.server.CleanupNow(ctx)
	if count(`SELECT count(*) FROM plugin_calls WHERE id = $1`, oldCallID) != 0 {
		t.Error("old plugin_call was not deleted")
	}
	if count(`SELECT count(*) FROM plugin_calls WHERE id = $1`, recentCallID) != 1 {
		t.Error("recent plugin_call was deleted")
	}
	if count(`SELECT count(*) FROM browser_actions WHERE id = $1`, oldActionID) != 0 {
		t.Error("old browser_action was not deleted")
	}
	if count(`SELECT count(*) FROM browser_actions WHERE id = $1`, recentActionID) != 1 {
		t.Error("recent browser_action was deleted")
	}
	if count(`SELECT count(*) FROM image_requests WHERE id = $1`, oldImg) != 0 {
		t.Error("old image_request was not deleted")
	}
	if count(`SELECT count(*) FROM image_requests WHERE id = $1`, recentImg) != 1 {
		t.Error("recent image_request was deleted")
	}
	if count(`SELECT count(*) FROM research_starts WHERE id = $1`, oldResearch) != 0 {
		t.Error("old research_start was not deleted")
	}
	if count(`SELECT count(*) FROM research_starts WHERE id = $1`, recentResearch) != 1 {
		t.Error("recent research_start was deleted")
	}
}

// A failed enqueue must roll back the associated deletes, including cascade
// rows. After commit a newly constructed worker alone can finish the batch.
func TestCleanupCommitsFileJobsWithRows(t *testing.T) {
	f := newCleanupFixture(t)
	ctx := context.Background()
	temp, tempKey := f.conversation(true, 2*temporaryLifetime, 0)
	deleted, deletedKey := f.conversation(false, 2*deletedRetention, deletedRetention+time.Hour)
	upload := f.upload(unclaimedUploadLifetime + time.Hour)
	keys := []string{tempKey, deletedKey, upload}
	for _, key := range keys {
		// Even when old enough, the orphan sweep must defer to the queue.
		f.age(key, 2*orphanGrace)
	}
	const reset = "ALTER TABLE pending_file_deletions DROP CONSTRAINT IF EXISTS reject_cleanup_jobs"
	f.exec(reset)
	t.Cleanup(func() { _, _ = f.pool.Exec(ctx, reset) })
	f.exec("ALTER TABLE pending_file_deletions ADD CONSTRAINT reject_cleanup_jobs CHECK (false) NOT VALID")
	f.server.CleanupNow(ctx)
	if !f.conversationExists(temp) || !f.conversationExists(deleted) {
		t.Fatal("failed enqueue did not roll back conversation deletion")
	}
	for _, key := range keys {
		if !f.rowExists(key) || !f.fileExists(key) {
			t.Fatalf("lost row or bytes on enqueue failure for %q", key)
		}
	}
	f.exec(reset)
	f.server.CleanupNow(ctx)
	f.server.CleanupNow(ctx)
	if f.conversationExists(temp) || f.conversationExists(deleted) {
		t.Fatal("cleanup did not remove expired conversations")
	}
	for _, key := range keys {
		var n int
		if err := f.pool.QueryRow(ctx, "SELECT count(*) FROM pending_file_deletions WHERE storage_key=$1", key).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if f.rowExists(key) || !f.fileExists(key) || n != 1 {
			t.Fatalf("expected one durable job and no synchronous delete for %q, jobs=%d", key, n)
		}
	}
	restarted := NewServer(&config.Config{}, f.pool, f.local, nil)
	if n := restarted.DrainFileDeletions(ctx); n != len(keys) {
		t.Fatalf("removed %d files after restart, expected %d", n, len(keys))
	}
	for _, key := range keys {
		if f.fileExists(key) {
			t.Fatalf("worker left %q behind", key)
		}
	}
}

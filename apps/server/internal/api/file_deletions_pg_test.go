package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
)

// flakyDeleteStore wraps memoryStore and lets a test delay or fail Delete calls.
type flakyDeleteStore struct {
	*memoryStore
	mu          sync.Mutex
	failLeft    int
	deleteDelay time.Duration
	deleteCalls int
}

func (f *flakyDeleteStore) Delete(ctx context.Context, key string) error {
	f.mu.Lock()
	f.deleteCalls++
	delay := f.deleteDelay
	fail := false
	if f.failLeft > 0 {
		f.failLeft--
		fail = true
	}
	f.mu.Unlock()
	if delay > 0 {
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if fail {
		return errors.New("simulated S3 outage")
	}
	return f.memoryStore.Delete(ctx, key)
}

func TestEditMessageEnqueuesFileDeletesWithoutBlockingAndRetries(t *testing.T) {
	pool := dbtest.Pool(t, "api_file_deletions")
	ctx := context.Background()
	q := sqlc.New(pool)

	// Clear any leftover queue rows in this dedicated test DB.
	if _, err := pool.Exec(ctx, `DELETE FROM pending_file_deletions`); err != nil {
		t.Fatal(err)
	}

	userID := uuid.New()
	var user sqlc.User
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, email, name) VALUES ($1, $2, 'delq') RETURNING id, email, name, role`,
		userID, userID.String()+"@test.invalid").Scan(&user.ID, &user.Email, &user.Name, &user.Role); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID) })

	// Enable a fake channel + model so EditMessage can pick a model and start a run.
	ch, err := q.CreateChannel(ctx, sqlc.CreateChannelParams{
		Name: "delq-" + uuid.NewString(), Type: sqlc.ChannelTypeOpenaiCompatible, BaseUrl: "http://127.0.0.1:1", ApiKey: "k", Enabled: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, ch.ID) })
	modelID := "m-" + uuid.NewString()
	if _, err := q.AddManualChannelModel(ctx, sqlc.AddManualChannelModelParams{
		ChannelID: ch.ID, ModelID: modelID, DisplayName: modelID,
	}); err != nil {
		t.Fatal(err)
	}

	conv, err := q.CreateConversation(ctx, sqlc.CreateConversationParams{UserID: &user.ID, Title: "edit-q", Model: &modelID})
	if err != nil {
		t.Fatal(err)
	}

	firstMsg, err := appendInput(ctx, q, conv.ID, "first question", inputParts("first question", nil))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * time.Millisecond)

	// Second message carries an attachment that will be deleted when firstMsg is edited.
	store := &flakyDeleteStore{
		memoryStore: &memoryStore{blobs: map[string][]byte{}},
		failLeft:    1,
		deleteDelay: 2 * time.Second,
	}
	attKey := "uploads/" + uuid.NewString() + ".png"
	store.put(attKey, []byte("png"))
	att, err := q.CreateAttachment(ctx, sqlc.CreateAttachmentParams{
		UserID: &user.ID, StorageKey: attKey, Filename: "later.png", ContentType: "image/png", SizeBytes: 3,
	})
	if err != nil {
		t.Fatal(err)
	}
	secondMsg, err := appendInput(ctx, q, conv.ID, "second question", inputParts("second question", []sqlc.Attachment{att}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := q.AttachToMessage(ctx, sqlc.AttachToMessageParams{
		MessageID: &secondMsg.ID, UserID: &user.ID, Ids: []uuid.UUID{att.ID},
	}); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	runner := agent.NewRunner(pool, agent.NewHub(), NewModelResolver(pool), nil, agent.Options{Blobs: store})
	t.Cleanup(func() { _ = runner.Shutdown(context.Background()) })
	server := &Server{pool: pool, q: q, runner: runner, store: store, now: func() time.Time { return now }}

	// Edit firstMsg: must return 202 immediately without waiting on the 2-second Delete delay!
	start := time.Now()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"content":"revised first question"}`))
	req.Header.Set("Content-Type", "application/json")
	server.EditMessage(rec, req.WithContext(auth.WithUser(req.Context(), user)), conv.ID, firstMsg.ID)
	elapsed := time.Since(start)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("EditMessage status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if elapsed > time.Second {
		t.Fatalf("EditMessage blocked on storage delete: took %v", elapsed)
	}
	store.mu.Lock()
	callsDuringReq := store.deleteCalls
	store.mu.Unlock()
	if callsDuringReq != 0 {
		t.Fatalf("expected 0 synchronous store.Delete calls during EditMessage, got %d", callsDuringReq)
	}

	// Now drain asynchronously: first attempt fails (simulated S3 outage) and schedules backoff retry.
	now = time.Now().Add(time.Second)
	store.mu.Lock()
	store.deleteDelay = 0
	store.mu.Unlock()
	if drained := server.DrainFileDeletions(ctx); drained != 0 {
		t.Fatalf("first drain after outage = %d, want 0", drained)
	}
	if _, err := store.Read(ctx, attKey, 100); err != nil {
		t.Fatalf("object should still exist after failed delete: %v", err)
	}
	// Immediately draining again before backoff elapses must not retry yet.
	if drained := server.DrainFileDeletions(ctx); drained != 0 {
		t.Fatalf("drain before backoff = %d, want 0", drained)
	}

	// Advance clock past initial 10s backoff -> retry succeeds and removes queue row + blob.
	now = now.Add(15 * time.Second)
	if drained := server.DrainFileDeletions(ctx); drained != 1 {
		t.Fatalf("second drain after backoff = %d, want 1", drained)
	}
	if _, err := store.Read(ctx, attKey, 100); err == nil {
		t.Fatal("object still exists after successful background retry")
	}
	var pending int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM pending_file_deletions WHERE storage_key = $1`, attKey).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	if pending != 0 {
		t.Fatalf("pending queue rows left = %d, want 0", pending)
	}
}

package agent

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/llm"
)

func TestRunnerFailsCorruptCheckpointRun(t *testing.T) {
	pool := dbtest.Pool(t, "agent_reaper")
	ctx := context.Background()
	q := sqlc.New(pool)

	userID := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, email, name) VALUES ($1, $2, 'reaper')`, userID, userID.String()+"@test.invalid"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID) })

	conv, err := q.CreateConversation(ctx, sqlc.CreateConversationParams{UserID: &userID, Title: "corrupt"})
	if err != nil {
		t.Fatal(err)
	}
	msg, err := q.AppendEntry(ctx, sqlc.AppendEntryParams{
		ConversationID: conv.ID, Role: sqlc.MessageRoleUser, Content: "hi", Parts: []byte(`[{"type":"text","text":"hi"}]`), Status: sqlc.MessageStatusComplete,
	})
	if err != nil {
		t.Fatal(err)
	}
	run, err := q.CreateRun(ctx, sqlc.CreateRunParams{
		ConversationID: conv.ID, UserID: userID, InputMessageID: msg.ID, ModelID: "m",
	})
	if err != nil {
		t.Fatal(err)
	}
	// Corrupt the checkpoint column to an incompatible JSON type so decodeCheckpoint fails.
	if _, err := pool.Exec(ctx, `UPDATE runs SET checkpoint = '"not-an-object"'::jsonb WHERE id = $1`, run.ID); err != nil {
		t.Fatal(err)
	}

	runner := NewRunner(pool, NewHub(), &scripted{}, nil, Options{})
	t.Cleanup(func() { _ = runner.Shutdown(context.Background()) })

	afterCh := make(chan sqlc.Run, 1)
	runner.AfterRun(func(r sqlc.Run) { afterCh <- r })

	runner.Start(run.ID)

	select {
	case finished := <-afterCh:
		if finished.Status != sqlc.RunStatusFailed {
			t.Fatalf("corrupt run status = %s, want failed", finished.Status)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for corrupt run to fail and trigger AfterRun")
	}

	got, err := q.GetRun(ctx, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != sqlc.RunStatusFailed {
		t.Fatalf("DB run status = %s, want failed", got.Status)
	}
}

func TestRunnerReaperRecoversOrphanedRun(t *testing.T) {
	pool := dbtest.Pool(t, "agent_reaper")
	ctx := context.Background()
	q := sqlc.New(pool)

	// Settle any leftovers from earlier runs in this dedicated DB.
	if _, err := pool.Exec(ctx, settleRunning); err != nil {
		t.Fatal(err)
	}

	userID := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO users (id, email, name) VALUES ($1, $2, 'reaper2')`, userID, userID.String()+"@test.invalid"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID) })

	conv, err := q.CreateConversation(ctx, sqlc.CreateConversationParams{UserID: &userID, Title: "orphan"})
	if err != nil {
		t.Fatal(err)
	}
	msg, err := q.AppendEntry(ctx, sqlc.AppendEntryParams{
		ConversationID: conv.ID, Role: sqlc.MessageRoleUser, Content: "hello", Parts: []byte(`[{"type":"text","text":"hello"}]`), Status: sqlc.MessageStatusComplete,
	})
	if err != nil {
		t.Fatal(err)
	}
	run, err := q.CreateRun(ctx, sqlc.CreateRunParams{
		ConversationID: conv.ID, UserID: userID, InputMessageID: msg.ID, ModelID: "m",
	})
	if err != nil {
		t.Fatal(err)
	}
	// Age updated_at past reaperGrace to simulate an orphaned run not in r.active.
	if _, err := pool.Exec(ctx, `UPDATE runs SET updated_at = now() - interval '1 minute' WHERE id = $1`, run.ID); err != nil {
		t.Fatal(err)
	}

	models := &scripted{steps: []func() (llm.ModelClient, error){answer(t, "recovered")}}
	runner := NewRunner(pool, NewHub(), models, nil, Options{})
	t.Cleanup(func() { _ = runner.Shutdown(context.Background()) })

	doneCh := make(chan sqlc.Run, 1)
	runner.AfterRun(func(r sqlc.Run) { doneCh <- r })

	if reaped := runner.ReapOrphans(ctx); reaped != 1 {
		t.Fatalf("ReapOrphans = %d, want 1", reaped)
	}
	// A second immediate call must not double-start while the run is active.
	if reaped := runner.ReapOrphans(ctx); reaped != 0 {
		t.Fatalf("second ReapOrphans while active = %d, want 0", reaped)
	}

	select {
	case finished := <-doneCh:
		if finished.Status != sqlc.RunStatusCompleted {
			t.Fatalf("reaped run status = %s, want completed", finished.Status)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for reaped run to complete")
	}
}

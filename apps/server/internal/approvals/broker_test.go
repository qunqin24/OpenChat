package approvals

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestBrokerRegisterDeliverAndClose(t *testing.T) {
	var b Broker
	id := uuid.New()

	if b.Has(id) || b.Deliver(id, DecisionAllow) {
		t.Fatal("unexpected hit for unregistered id")
	}

	w := b.Register(id)
	defer w.Close()

	if !b.Has(id) || b.Pending() != 1 {
		t.Fatalf("after Register: has=%v pending=%d", b.Has(id), b.Pending())
	}
	if !b.Deliver(id, DecisionAlways) {
		t.Fatal("Deliver returned false for active waiter")
	}
	// Second deliver must not block.
	if !b.Deliver(id, DecisionDeny) {
		t.Fatal("second Deliver returned false")
	}

	got, outcome := w.Wait(context.Background(), time.Second)
	if outcome != OutcomeAnswered || got != DecisionAlways {
		t.Fatalf("Wait = (%q, %d), want (always, OutcomeAnswered)", got, outcome)
	}

	w.Close()
	w.Close() // idempotent
	if b.Has(id) || b.Pending() != 0 {
		t.Fatalf("after Close: has=%v pending=%d", b.Has(id), b.Pending())
	}
}

func TestBrokerTimeoutAndCancel(t *testing.T) {
	var b Broker

	w1 := b.Register(uuid.New())
	defer w1.Close()
	if _, outcome := w1.Wait(context.Background(), 15*time.Millisecond); outcome != OutcomeTimedOut {
		t.Fatalf("timeout outcome = %d, want OutcomeTimedOut", outcome)
	}

	ctx, cancel := context.WithCancel(context.Background())
	w2 := b.Register(uuid.New())
	defer w2.Close()
	cancel()
	if _, outcome := w2.Wait(ctx, time.Second); outcome != OutcomeCancelled {
		t.Fatalf("cancel outcome = %d, want OutcomeCancelled", outcome)
	}
}

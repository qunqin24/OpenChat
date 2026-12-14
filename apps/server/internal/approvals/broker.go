// Package approvals coordinates in-process user confirmation waits shared by
// tools that ask before performing consequential actions (plugin calls and
// browser actions).
//
// Each confirmation is persisted in Postgres by the caller before registering
// here; this broker only handles the live wakeup channel between the tool
// goroutine waiting inside an agent run and the HTTP handler carrying the
// user's decision.
package approvals

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Decision is the user's answer to a pending confirmation.
type Decision string

const (
	DecisionAllow  Decision = "allow"
	DecisionAlways Decision = "always"
	DecisionDeny   Decision = "deny"
)

// ParseDecision validates a wire decision string.
func ParseDecision(raw string) (Decision, bool) {
	switch Decision(raw) {
	case DecisionAllow, DecisionAlways, DecisionDeny:
		return Decision(raw), true
	default:
		return "", false
	}
}

// WaitOutcome reports how Wait concluded.
type WaitOutcome int

const (
	OutcomeAnswered WaitOutcome = iota
	OutcomeTimedOut
	OutcomeCancelled
)

// Broker maps pending confirmation IDs to waiting tool calls. Its zero value is
// ready to use.
type Broker struct {
	mu      sync.Mutex
	waiters map[uuid.UUID]chan Decision
}

// Waiter represents one active confirmation wait. Always defer Close().
type Waiter struct {
	broker *Broker
	id     uuid.UUID
	ch     chan Decision
	once   sync.Once
}

// Register creates a waiter for id so Deliver can wake it.
func (b *Broker) Register(id uuid.UUID) *Waiter {
	ch := make(chan Decision, 1)
	b.mu.Lock()
	if b.waiters == nil {
		b.waiters = map[uuid.UUID]chan Decision{}
	}
	b.waiters[id] = ch
	b.mu.Unlock()
	return &Waiter{broker: b, id: id, ch: ch}
}

// Has reports whether a live waiter is currently registered for id.
func (b *Broker) Has(id uuid.UUID) bool {
	b.mu.Lock()
	_, ok := b.waiters[id]
	b.mu.Unlock()
	return ok
}

// Deliver sends decision to the waiter registered for id. Returns false when
// no waiter is registered (e.g. the run ended or restarted).
func (b *Broker) Deliver(id uuid.UUID, decision Decision) bool {
	b.mu.Lock()
	ch, ok := b.waiters[id]
	b.mu.Unlock()
	if !ok {
		return false
	}
	select {
	case ch <- decision:
	default:
	}
	return true
}

// Pending returns how many confirmations are currently waiting for an answer.
func (b *Broker) Pending() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.waiters)
}

// Wait blocks until Deliver sends a decision, timeout elapses, or ctx ends.
func (w *Waiter) Wait(ctx context.Context, timeout time.Duration) (Decision, WaitOutcome) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case d := <-w.ch:
		return d, OutcomeAnswered
	case <-timer.C:
		return "", OutcomeTimedOut
	case <-ctx.Done():
		return "", OutcomeCancelled
	}
}

// Close removes the waiter from the broker. Safe to call multiple times.
func (w *Waiter) Close() {
	w.once.Do(func() {
		w.broker.mu.Lock()
		if cur, ok := w.broker.waiters[w.id]; ok && cur == w.ch {
			delete(w.broker.waiters, w.id)
		}
		w.broker.mu.Unlock()
	})
}

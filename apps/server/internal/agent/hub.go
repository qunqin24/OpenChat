package agent

import (
	"context"
	"errors"
	"sync"

	"github.com/google/uuid"
)

// maxPendingBatches bounds what a slow subscriber can hold. Past it, the
// pending batches are thrown away and the subscriber is told to take a fresh
// snapshot instead — it converges on the current state without being promised
// every step on the way (pi-durable §9.4).
const maxPendingBatches = 100

// Default SSE subscription caps. Per-user bounds one account's open event
// streams; total bounds the process.
const (
	defaultMaxSubsPerUser = 16
	defaultMaxSubsTotal   = 4096
)

// ErrTooManySubscriptions is returned by Hub.SubscribeFor when the user or
// process has reached its active SSE subscription limit.
var ErrTooManySubscriptions = errors.New("too many active event streams")

// Hub fans committed batches out to a conversation's subscribers.
//
// In-process only. One server process owns the runs it executes, and a
// subscriber connected to another process would see nothing until it
// reconnected; spreading the API over several processes needs this replaced by
// a broker (Postgres LISTEN/NOTIFY would do) and runs assigned by lease.
type Hub struct {
	mu         sync.Mutex
	topics     map[uuid.UUID]map[*Subscription]struct{}
	perUser    map[uuid.UUID]int
	total      int
	maxPerUser int
	maxTotal   int
}

func NewHub() *Hub {
	return &Hub{
		topics:     map[uuid.UUID]map[*Subscription]struct{}{},
		perUser:    map[uuid.UUID]int{},
		maxPerUser: defaultMaxSubsPerUser,
		maxTotal:   defaultMaxSubsTotal,
	}
}

// SetLimits overrides the per-user and process-wide subscription caps.
// Non-positive values keep the defaults.
func (h *Hub) SetLimits(perUser, total int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if perUser > 0 {
		h.maxPerUser = perUser
	}
	if total > 0 {
		h.maxTotal = total
	}
}

// Stats returns the current number of active SSE subscriptions and distinct
// subscribed conversations.
func (h *Hub) Stats() (subscriptions, topics int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.total, len(h.topics)
}

// Subscription receives one conversation's batches.
type Subscription struct {
	hub            *Hub
	conversationID uuid.UUID
	userID         uuid.UUID
	closed         bool

	mu      sync.Mutex
	pending []Batch
	resync  bool
	notify  chan struct{}
}

// Subscribe registers before the caller reads its snapshot, so nothing
// committed in between is missed: a batch the snapshot already contains is
// recognised by its version and dropped.
func (h *Hub) Subscribe(conversationID uuid.UUID) *Subscription {
	sub, _ := h.subscribe(uuid.Nil, conversationID, false)
	return sub
}

// SubscribeFor registers a user's subscription, enforcing per-user and global
// stream caps so one account cannot tie up unlimited goroutines and sockets.
func (h *Hub) SubscribeFor(userID, conversationID uuid.UUID) (*Subscription, error) {
	return h.subscribe(userID, conversationID, true)
}

func (h *Hub) subscribe(userID, conversationID uuid.UUID, enforce bool) (*Subscription, error) {
	sub := &Subscription{hub: h, conversationID: conversationID, userID: userID, notify: make(chan struct{}, 1)}
	h.mu.Lock()
	defer h.mu.Unlock()
	if enforce {
		if h.maxTotal > 0 && h.total >= h.maxTotal {
			return nil, ErrTooManySubscriptions
		}
		if userID != uuid.Nil && h.maxPerUser > 0 && h.perUser[userID] >= h.maxPerUser {
			return nil, ErrTooManySubscriptions
		}
	}
	if h.topics[conversationID] == nil {
		h.topics[conversationID] = map[*Subscription]struct{}{}
	}
	h.topics[conversationID][sub] = struct{}{}
	h.total++
	if userID != uuid.Nil {
		h.perUser[userID]++
	}
	return sub, nil
}

func (s *Subscription) Close() {
	s.hub.mu.Lock()
	defer s.hub.mu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	subs := s.hub.topics[s.conversationID]
	delete(subs, s)
	if len(subs) == 0 {
		delete(s.hub.topics, s.conversationID)
	}
	if s.hub.total > 0 {
		s.hub.total--
	}
	if s.userID != uuid.Nil {
		if n := s.hub.perUser[s.userID] - 1; n <= 0 {
			delete(s.hub.perUser, s.userID)
		} else {
			s.hub.perUser[s.userID] = n
		}
	}
}

// Publish delivers a batch to every subscriber of the conversation. It never
// blocks on a subscriber.
func (h *Hub) Publish(conversationID uuid.UUID, batch Batch) {
	h.mu.Lock()
	subs := make([]*Subscription, 0, len(h.topics[conversationID]))
	for sub := range h.topics[conversationID] {
		subs = append(subs, sub)
	}
	h.mu.Unlock()

	for _, sub := range subs {
		sub.mu.Lock()
		if !sub.resync {
			if len(sub.pending) >= maxPendingBatches {
				sub.pending = nil
				sub.resync = true
			} else {
				sub.pending = append(sub.pending, batch)
			}
		}
		sub.mu.Unlock()
		select {
		case sub.notify <- struct{}{}:
		default:
		}
	}
}

// Next waits for batches. resync means the subscriber fell too far behind:
// the batches it missed are gone and it must start again from a snapshot.
func (s *Subscription) Next(ctx context.Context) (batches []Batch, resync bool, err error) {
	for {
		s.mu.Lock()
		if s.resync || len(s.pending) > 0 {
			batches, resync = s.pending, s.resync
			s.pending, s.resync = nil, false
			s.mu.Unlock()
			return batches, resync, nil
		}
		s.mu.Unlock()

		select {
		case <-ctx.Done():
			return nil, false, ctx.Err()
		case <-s.notify:
		}
	}
}

// Drain returns what is pending without waiting, for a caller selecting on
// Wake alongside its own timers.
func (s *Subscription) Drain() (batches []Batch, resync bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	batches, resync = s.pending, s.resync
	s.pending, s.resync = nil, false
	return batches, resync
}

// Wake returns a channel that receives when Next has something to return,
// for a caller that also waits on a timer.
func (s *Subscription) Wake() <-chan struct{} { return s.notify }

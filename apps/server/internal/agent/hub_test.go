package agent

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestHubSubscriptionLimits(t *testing.T) {
	h := NewHub()
	h.SetLimits(2, 3)

	userA := uuid.New()
	userB := uuid.New()
	conv := uuid.New()

	s1, err := h.SubscribeFor(userA, conv)
	if err != nil {
		t.Fatalf("first sub: %v", err)
	}
	s2, err := h.SubscribeFor(userA, conv)
	if err != nil {
		t.Fatalf("second sub: %v", err)
	}
	if _, err := h.SubscribeFor(userA, conv); !errors.Is(err, ErrTooManySubscriptions) {
		t.Fatalf("third sub for userA: got %v, want ErrTooManySubscriptions", err)
	}

	// Another user still has room up to the global limit.
	s3, err := h.SubscribeFor(userB, conv)
	if err != nil {
		t.Fatalf("first sub for userB: %v", err)
	}
	if _, err := h.SubscribeFor(userB, conv); !errors.Is(err, ErrTooManySubscriptions) {
		t.Fatalf("global cap exceeded: got %v, want ErrTooManySubscriptions", err)
	}

	// Closing twice must not double-decrement; closing once frees one slot.
	s1.Close()
	s1.Close()

	s4, err := h.SubscribeFor(userA, conv)
	if err != nil {
		t.Fatalf("sub after close: %v", err)
	}
	if _, err := h.SubscribeFor(userA, conv); !errors.Is(err, ErrTooManySubscriptions) {
		t.Fatalf("cap still enforced after double close: got %v, want ErrTooManySubscriptions", err)
	}

	s2.Close()
	s3.Close()
	s4.Close()
}

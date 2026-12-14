package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHealthProbesLivezAndReadyz(t *testing.T) {
	s := &Server{}

	rec := httptest.NewRecorder()
	s.GetLivez(rec, httptest.NewRequest(http.MethodGet, "/livez", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("/livez status = %d, want 200", rec.Code)
	}

	// Nil pool -> /readyz must fail closed with 503.
	rec = httptest.NewRecorder()
	s.GetReadyz(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("/readyz with nil pool = %d, want 503", rec.Code)
	}

	// Shutting down -> /readyz fails immediately with 503 while /livez stays 200.
	s.SetShuttingDown()
	rec = httptest.NewRecorder()
	s.GetReadyz(rec, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("/readyz while shutting down = %d, want 503", rec.Code)
	}
	rec = httptest.NewRecorder()
	s.GetLivez(rec, httptest.NewRequest(http.MethodGet, "/livez", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("/livez while shutting down = %d, want 200", rec.Code)
	}
}

func TestShutdownBackgroundCancelsAndDrains(t *testing.T) {
	s := &Server{}
	started := make(chan struct{})
	exited := make(chan struct{})

	if !s.bg.goRun("test-worker", func(ctx context.Context) {
		close(started)
		<-ctx.Done()
		close(exited)
	}) {
		t.Fatal("goRun refused before shutdown")
	}
	<-started

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := s.ShutdownBackground(ctx); err != nil {
		t.Fatalf("ShutdownBackground: %v", err)
	}
	select {
	case <-exited:
	default:
		t.Fatal("background goroutine did not finish before ShutdownBackground returned")
	}
	if s.bg.goRun("after-shutdown", func(context.Context) {}) {
		t.Fatal("goRun accepted task after shutdown")
	}
}

func TestCodemodeSemaphoreBoundsConcurrency(t *testing.T) {
	s := &Server{codemodeSlots: make(chan struct{}, 2)}
	r1, err := s.acquireCodemode(context.Background())
	if err != nil {
		t.Fatalf("slot 1: %v", err)
	}
	r2, err := s.acquireCodemode(context.Background())
	if err != nil {
		t.Fatalf("slot 2: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := s.acquireCodemode(ctx); err == nil {
		t.Fatal("expected third concurrent acquire to block until ctx timeout")
	}

	r1()
	r1() // idempotent release
	r3, err := s.acquireCodemode(context.Background())
	if err != nil {
		t.Fatalf("slot after release: %v", err)
	}
	r2()
	r3()
}

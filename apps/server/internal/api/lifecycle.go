package api

import (
	"context"
	"log/slog"
	"runtime/debug"
	"sync"
)

// maxConcurrentScripts bounds how many Goja plugin_code VMs run at once across
// the process, so concurrent users cannot exhaust CPU or heap unboundedly.
const maxConcurrentScripts = 16

// bgGroup tracks background loops and after-run tasks spawned by Server so
// shutdown can cancel and drain them cleanly before the database pool closes.
// Its zero value is ready to use (for tests that construct &Server{} directly).
type bgGroup struct {
	mu     sync.Mutex
	ctx    context.Context
	cancel context.CancelFunc
	closed bool
	wg     sync.WaitGroup
}

func (g *bgGroup) context() context.Context {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.ctx == nil {
		g.ctx, g.cancel = context.WithCancel(context.Background())
		if g.closed {
			g.cancel()
		}
	}
	return g.ctx
}

// goRun runs fn on a tracked goroutine with the group's lifecycle context.
// Returns false without spawning if ShutdownBackground has already started.
func (g *bgGroup) goRun(name string, fn func(ctx context.Context)) bool {
	g.mu.Lock()
	if g.closed {
		g.mu.Unlock()
		return false
	}
	if g.ctx == nil {
		g.ctx, g.cancel = context.WithCancel(context.Background())
	}
	ctx := g.ctx
	g.wg.Add(1)
	g.mu.Unlock()

	go func() {
		defer g.wg.Done()
		defer func() {
			if p := recover(); p != nil {
				slog.Error(name+" panicked", "panic", p, "stack", string(debug.Stack()))
			}
		}()
		fn(ctx)
	}()
	return true
}

// goLoop runs a background loop until either parent or the group is cancelled.
func (g *bgGroup) goLoop(parent context.Context, name string, fn func(ctx context.Context)) bool {
	return g.goRun(name, func(bgCtx context.Context) {
		ctx, cancel := context.WithCancel(bgCtx)
		defer cancel()
		stop := context.AfterFunc(parent, cancel)
		defer stop()
		fn(ctx)
	})
}

// shutdown cancels the group's context and waits for every tracked goroutine
// to exit, or until ctx expires.
func (g *bgGroup) shutdown(ctx context.Context) error {
	g.mu.Lock()
	g.closed = true
	cancel := g.cancel
	g.mu.Unlock()

	if cancel != nil {
		cancel()
	}

	done := make(chan struct{})
	go func() {
		g.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// SetShuttingDown marks the server as draining so /readyz fails immediately.
func (s *Server) SetShuttingDown() {
	s.shuttingDown.Store(true)
}

// ShutdownBackground cancels background loops and after-run tasks and waits for
// them to finish within ctx.
func (s *Server) ShutdownBackground(ctx context.Context) error {
	return s.bg.shutdown(ctx)
}

func (s *Server) acquireCodemode(ctx context.Context) (func(), error) {
	s.codemodeOnce.Do(func() {
		if s.codemodeSlots == nil {
			s.codemodeSlots = make(chan struct{}, maxConcurrentScripts)
		}
	})
	select {
	case s.codemodeSlots <- struct{}{}:
		var once sync.Once
		return func() {
			once.Do(func() { <-s.codemodeSlots })
		}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

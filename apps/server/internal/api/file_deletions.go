package api

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
)

const (
	// fileDeleteEvery is how often the background worker checks for retryable
	// pending file deletions when no fresh wake signal arrived.
	fileDeleteEvery = 30 * time.Second
	// fileDeleteBatch bounds one claim transaction.
	fileDeleteBatch = 50
	// fileDeleteLease is how long a claimed key stays leased while S3 deletes run.
	fileDeleteLease = 5 * time.Minute
	// fileDeleteTimeout bounds deleting one object so a stalled remote backend
	// cannot wedge the whole batch.
	fileDeleteTimeout = 15 * time.Second
)

func (s *Server) enqueueFileDeletions(ctx context.Context, q *sqlc.Queries, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	clean := make([]string, 0, len(keys))
	for _, k := range keys {
		if strings.TrimSpace(k) != "" {
			clean = append(clean, k)
		}
	}
	if len(clean) == 0 {
		return nil
	}
	args := sqlc.EnqueueFileDeletionsParams{Keys: clean}
	if sw, ok := s.store.(*storage.Switch); ok {
		args.StorageLocation = sw.DeletionLocation()
	}
	return q.EnqueueFileDeletions(ctx, args)
}

func (s *Server) fileDeleteWakeCh() chan struct{} {
	s.fileDeleteOnce.Do(func() {
		if s.fileDeleteWake == nil {
			s.fileDeleteWake = make(chan struct{}, 1)
		}
	})
	return s.fileDeleteWake
}

// wakeFileDeleter nudges the background deletion worker without blocking.
func (s *Server) wakeFileDeleter() {
	select {
	case s.fileDeleteWakeCh() <- struct{}{}:
	default:
	}
}

// StartFileDeleteWorker drains pending_file_deletions in the background until
// ctx ends, waking immediately when handlers enqueue new keys and polling on a
// ticker for exponential-backoff retries.
func (s *Server) StartFileDeleteWorker(ctx context.Context) {
	wake := s.fileDeleteWakeCh()
	s.bg.goLoop(ctx, "file deletion worker", func(ctx context.Context) {
		s.DrainFileDeletions(ctx)
		ticker := time.NewTicker(fileDeleteEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-wake:
				s.DrainFileDeletions(ctx)
			case <-ticker.C:
				s.DrainFileDeletions(ctx)
			}
		}
	})
}

// DrainFileDeletions deletes all currently due rows from pending_file_deletions
// and returns the number of objects deleted.
func (s *Server) DrainFileDeletions(ctx context.Context) int {
	if s.store == nil || s.q == nil {
		return 0
	}
	removed := 0
	for range cleanupMaxBatches {
		if ctx.Err() != nil {
			break
		}
		now := s.clockNow()
		rows, err := s.q.ClaimPendingFileDeletions(ctx, sqlc.ClaimPendingFileDeletionsParams{
			Now:        pgtype.Timestamptz{Time: now, Valid: true},
			LeaseUntil: pgtype.Timestamptz{Time: now.Add(fileDeleteLease), Valid: true},
			RowLimit:   fileDeleteBatch,
		})
		if err != nil {
			if ctx.Err() == nil {
				slog.WarnContext(ctx, "claim pending file deletions", "error", err)
			}
			break
		}
		if len(rows) == 0 {
			break
		}
		for _, row := range rows {
			if ctx.Err() != nil {
				break
			}
			delCtx, cancel := context.WithTimeout(ctx, fileDeleteTimeout)
			var err error
			if sw, ok := s.store.(*storage.Switch); ok {
				err = sw.DeleteAt(delCtx, row.StorageKey, row.StorageLocation)
			} else if row.StorageLocation != "" {
				err = storage.ErrLocationChanged
			} else {
				err = s.store.Delete(delCtx, row.StorageKey)
			}
			cancel()
			if err == nil {
				if derr := s.q.DeletePendingFileDeletion(ctx, row.ID); derr != nil {
					slog.WarnContext(ctx, "complete pending file deletion", "id", row.ID, "key", row.StorageKey, "error", derr)
				} else {
					removed++
				}
				continue
			}
			attempts := int(row.Attempts) + 1
			// Keep the intent even across prolonged outages or a change
			// of storage location. The backoff is capped, not the retries.
			nextAt := s.clockNow().Add(fileDeleteBackoff(attempts))
			errMsg := err.Error()
			if len(errMsg) > 500 {
				errMsg = errMsg[:500]
			}
			if rerr := s.q.RetryPendingFileDeletion(ctx, sqlc.RetryPendingFileDeletionParams{
				ID:            row.ID,
				NextAttemptAt: pgtype.Timestamptz{Time: nextAt, Valid: true},
				LastError:     &errMsg,
			}); rerr != nil {
				slog.WarnContext(ctx, "reschedule pending file deletion", "id", row.ID, "key", row.StorageKey, "error", rerr)
			} else {
				slog.WarnContext(ctx, "delete stored file failed; scheduled retry",
					"id", row.ID, "key", row.StorageKey, "attempts", attempts, "next_attempt_at", nextAt, "error", err)
			}
		}
		if len(rows) < fileDeleteBatch {
			break
		}
	}
	return removed
}

func (s *Server) clockNow() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

// fileDeleteBackoff computes bounded exponential backoff: 10s, 20s, 40s, ... capped at 6h.
func fileDeleteBackoff(attempts int) time.Duration {
	if attempts <= 1 {
		return 10 * time.Second
	}
	shift := min(attempts-1, 12)
	d := (10 * time.Second) << shift
	const maxBackoff = 6 * time.Hour
	if d > maxBackoff {
		return maxBackoff
	}
	return d
}

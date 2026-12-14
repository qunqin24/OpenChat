package api

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
)

const (
	// temporaryLifetime is how long a temporary chat lives, counted from its
	// creation, however recently it was used.
	temporaryLifetime = 24 * time.Hour
	// The next three are defaults; an administrator sets each in System
	// settings (retentionOf).
	//
	// deletedRetention is how long a conversation the user deleted is kept
	// before it is removed for good, with its messages, attachments and files.
	// The delete is soft until then, so this is the window in which an operator
	// can still bring one back by clearing deleted_at.
	deletedRetention = 30 * 24 * time.Hour
	// unclaimedUploadLifetime is how long an upload no message has claimed is
	// kept. Sending a message takes minutes at the outside; a day is generous.
	unclaimedUploadLifetime = 24 * time.Hour
	// orphanGrace is how old a file on the local disk must be before it is
	// judged to have no attachment. A row is written before its file, so a
	// file without one is never in the middle of arriving; the grace is for
	// clock skew and for anybody looking at the disk by hand.
	orphanGrace = 24 * time.Hour
	// uploadPrefix is the directory attachments are stored under, which is
	// the only part of the disk the orphan sweep looks at.
	uploadPrefix = "uploads"

	// cleanupEvery is how often expired chats are looked for.
	cleanupEvery = 10 * time.Minute
	// cleanupBatch is how many rows one DELETE removes, so that a backlog (the
	// first pass after retention is introduced, say) is worked off in pieces
	// rather than one statement that holds them all.
	cleanupBatch = 200
	// cleanupMaxBatches bounds one pass; whatever is left waits for the next.
	cleanupMaxBatches = 50

	// Retention windows for operational and quota tables that otherwise grow
	// without bound.
	pluginConfirmationRetention = 7 * 24 * time.Hour
	imageRequestRetention       = 7 * 24 * time.Hour
	researchStartRetention      = 65 * 24 * time.Hour
	taskDispatchRetention       = 30 * 24 * time.Hour
)

// StartCleanup removes what has outlived its time, in the background until ctx
// ends: temporary chats a day after they were made, conversations a user
// deleted once the retention is over, uploads nobody attached, files on the
// disk that no attachment points to, sessions that have expired, and
// memory-log entries past their retention.
//
// Safe with several servers on one database. Each row is removed by a single
// DELETE with the age in its WHERE clause, and the statement hands back the
// storage keys of what it removed, so a row — and its files — is dealt with by
// whichever server gets to it and the others find it gone; nothing needs
// electing or locking.
func (s *Server) StartCleanup(ctx context.Context) {
	s.bg.goLoop(ctx, "cleanup", func(ctx context.Context) {
		s.CleanupNow(ctx)
		ticker := time.NewTicker(cleanupEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.CleanupNow(ctx)
			}
		}
	})
}

// CleanupNow is one pass of StartCleanup.
//
// Each batch commits its row deletions and file deletion jobs together.
// The storage worker can resume from the queue after a restart.
func (s *Server) CleanupNow(ctx context.Context) {
	now := time.Now()
	keep := retentionOf(ctx, s.q)
	at := func(age time.Duration) pgtype.Timestamptz {
		return pgtype.Timestamptz{Time: now.Add(-age), Valid: true}
	}

	if _, err := s.q.ExpireStalePluginConfirmations(ctx); err != nil {
		slog.WarnContext(ctx, "expire stale plugin confirmations", "error", err)
	}
	if _, err := s.q.DeleteStalePluginOAuthStates(ctx); err != nil {
		slog.WarnContext(ctx, "clean up plugin sign-ins", "error", err)
	}
	if n, err := s.q.DeleteExpiredSearchCache(ctx); err != nil {
		slog.WarnContext(ctx, "clean up expired search results", "error", err)
	} else if n > 0 {
		slog.InfoContext(ctx, "cleaned up expired search results", "count", n)
	}

	s.purgeWithFiles(ctx, "expired temporary chats", func(q *sqlc.Queries) (int, []string, error) {
		rows, err := q.DeleteExpiredTemporaryConversations(ctx,
			sqlc.DeleteExpiredTemporaryConversationsParams{Before: at(temporaryLifetime), RowLimit: cleanupBatch})
		var keys []string
		for _, r := range rows {
			keys = append(keys, r.StorageKeys...)
		}
		return len(rows), keys, err
	})
	s.purgeWithFiles(ctx, "deleted conversations past their retention", func(q *sqlc.Queries) (int, []string, error) {
		rows, err := q.PurgeDeletedConversations(ctx,
			sqlc.PurgeDeletedConversationsParams{Before: at(keep.deleted), RowLimit: cleanupBatch})
		var keys []string
		for _, r := range rows {
			keys = append(keys, r.StorageKeys...)
		}
		return len(rows), keys, err
	})
	s.purgeWithFiles(ctx, "unclaimed uploads", func(q *sqlc.Queries) (int, []string, error) {
		keys, err := q.DeleteStaleUploads(ctx,
			sqlc.DeleteStaleUploadsParams{Before: at(keep.unsentUploads), RowLimit: cleanupBatch})
		return len(keys), keys, err
	})

	// Sessions past their expiry: no request can use one (GetSessionUser).
	if _, err := s.q.DeleteExpiredSessions(ctx); err != nil {
		slog.WarnContext(ctx, "delete expired sessions", "error", err)
	}
	// The sign-in and sign-up attempts no limit looks at any more.
	s.purgeAuthAttempts(ctx, now)
	// Passkey ceremonies nobody finished.
	s.purgeChallenges(ctx, now)

	// The moderation log past its 90 days.
	s.purgeModeration(ctx, now)

	s.sweepOrphanFiles(ctx, now.Add(-keep.orphanFiles))

	// Request traces are a week's debugging aid, not a record.
	s.purgeTraces(ctx, at(traceRetention))

	if _, err := s.notes().PurgeEvents(ctx); err != nil {
		slog.WarnContext(ctx, "purge old memory events", "error", err)
	}

	// Operational, audit, and quota tables past their retention windows.
	s.purgeRows(ctx, "old plugin confirmations", func() (int64, error) {
		return s.q.DeleteOldPluginConfirmations(ctx, sqlc.DeleteOldPluginConfirmationsParams{
			Before: at(pluginConfirmationRetention), RowLimit: cleanupBatch,
		})
	})
	// Upgrading or starting a server never opts it into deleting audit history.
	if keep.auditLogs > 0 {
		s.purgeRows(ctx, "old plugin call logs", func() (int64, error) {
			return s.q.DeleteOldPluginCalls(ctx, sqlc.DeleteOldPluginCallsParams{
				Before: at(keep.auditLogs), RowLimit: cleanupBatch,
			})
		})
		s.purgeRows(ctx, "old browser action logs", func() (int64, error) {
			return s.q.DeleteOldBrowserActions(ctx, sqlc.DeleteOldBrowserActionsParams{
				Before: at(keep.auditLogs), RowLimit: cleanupBatch,
			})
		})
	}
	s.purgeRows(ctx, "old image request quota rows", func() (int64, error) {
		return s.q.DeleteOldImageRequests(ctx, sqlc.DeleteOldImageRequestsParams{
			Before: at(imageRequestRetention), RowLimit: cleanupBatch,
		})
	})
	s.purgeRows(ctx, "old research quota rows", func() (int64, error) {
		return s.q.DeleteOldResearchStarts(ctx, sqlc.DeleteOldResearchStartsParams{
			Before: at(researchStartRetention), RowLimit: cleanupBatch,
		})
	})
	s.purgeRows(ctx, "old scheduled task dispatches", func() (int64, error) {
		return s.q.DeleteOldTaskDispatches(ctx, sqlc.DeleteOldTaskDispatchesParams{
			Before: at(taskDispatchRetention), RowLimit: cleanupBatch,
		})
	})
}

func (s *Server) purgeRows(ctx context.Context, what string, step func() (int64, error)) {
	var total int64
	for range cleanupMaxBatches {
		if ctx.Err() != nil {
			break
		}
		n, err := step()
		if err != nil {
			slog.WarnContext(ctx, "delete "+what, "error", err)
			break
		}
		total += n
		if n < cleanupBatch {
			break
		}
	}
	if total > 0 {
		slog.InfoContext(ctx, "deleted "+what, "count", total)
	}
}

// purgeWithFiles keeps each transaction bounded and never does storage I/O.
// If enqueueing fails, the rows that tell us which objects to delete survive.
func (s *Server) purgeWithFiles(ctx context.Context, what string, step func(*sqlc.Queries) (int, []string, error)) {
	total, files := 0, 0
	for range cleanupMaxBatches {
		if ctx.Err() != nil {
			break
		}
		var n int
		var keys []string
		err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
			q := s.q.WithTx(tx)
			var err error
			n, keys, err = step(q)
			if err != nil {
				return err
			}
			return s.enqueueFileDeletions(ctx, q, keys)
		})
		if err != nil {
			slog.WarnContext(ctx, "delete "+what, "error", err)
			break
		}
		total += n
		files += len(keys)
		if len(keys) > 0 {
			s.wakeFileDeleter()
		}
		if n < cleanupBatch {
			break
		}
	}
	if total > 0 {
		slog.InfoContext(ctx, "deleted "+what, "count", total, "files_queued", files)
	}
}

// sweepOrphanFiles removes files from the local disk's upload directory that
// no attachment row names and that were last written before the cutoff. It
// finds what rows deleted by cascade used to leave behind (before deletions
// removed their files), and uploads whose row went but whose delete of the
// file failed. Leftovers of an interrupted write are removed with them.
//
// Only the local disk is swept; a bucket is not listed.
func (s *Server) sweepOrphanFiles(ctx context.Context, before time.Time) {
	if s.local == nil {
		return
	}
	local := s.local()
	if local == nil {
		return
	}

	const batch = 500
	var pending []string
	removed := 0
	flush := func() error {
		if len(pending) == 0 {
			return nil
		}
		keys := pending
		pending = nil
		known, err := s.q.ListKnownStorageKeys(ctx, keys)
		if err != nil {
			return err
		}
		wanted := make(map[string]bool, len(known))
		for _, key := range known {
			wanted[key] = true
		}
		for _, key := range keys {
			if wanted[key] {
				continue
			}
			if err := local.Delete(ctx, key); err != nil {
				slog.WarnContext(ctx, "delete orphaned file", "key", key, "error", err)
				continue
			}
			removed++
		}
		return nil
	}

	err := local.Walk(uploadPrefix, func(o storage.Object) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !o.ModTime.Before(before) {
			return nil
		}
		pending = append(pending, o.Key)
		if len(pending) >= batch {
			return flush()
		}
		return nil
	})
	if err == nil {
		err = flush()
	}
	if err != nil {
		slog.WarnContext(ctx, "sweep orphaned files", "error", err)
	}
	if temp, err := local.RemoveStaleTemp(uploadPrefix, before); err != nil {
		slog.WarnContext(ctx, "remove stale temporary files", "error", err)
	} else {
		removed += temp
	}
	if removed > 0 {
		slog.InfoContext(ctx, "removed orphaned files", "count", removed)
	}
}

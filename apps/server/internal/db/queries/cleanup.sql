-- Deletions that take files with them. An attachment row is the only thing
-- that says a stored file is wanted, so each statement hands back the storage
-- keys of the rows it removed, in the same statement: the caller deletes the
-- files once the rows are gone, and no other server can be handed the same
-- keys, because only the one whose DELETE removed a row gets it back.

-- name: DeleteExpiredTemporaryConversations :many
-- Soft-deleted ones go too — a day is a day. Messages, runs and attachments
-- follow by cascade; usage rows are kept (their conversation reference is SET
-- NULL). SKIP LOCKED lets servers run this at once without waiting on each
-- other, and a batch keeps one pass from holding a million rows.
WITH gone AS (
    DELETE FROM conversations
        WHERE id IN (SELECT c.id
                     FROM conversations c
                     WHERE c.temporary
                       AND c.created_at < sqlc.arg('before')
                     ORDER BY c.created_at
                     LIMIT sqlc.arg('row_limit')
                         FOR UPDATE SKIP LOCKED)
        RETURNING id),
     files AS (SELECT m.conversation_id, a.storage_key
               FROM attachments a
                        JOIN messages m ON m.id = a.message_id
               WHERE m.conversation_id IN (SELECT id FROM gone))
SELECT gone.id AS conversation_id,
       COALESCE(array_agg(files.storage_key) FILTER (WHERE files.storage_key IS NOT NULL), '{}')::text[] AS storage_keys
FROM gone
         LEFT JOIN files ON files.conversation_id = gone.id
GROUP BY gone.id;

-- name: PurgeDeletedConversations :many
-- The hard delete behind a user's delete: a conversation they deleted stays
-- recoverable by an operator for the retention period, then goes with its
-- messages, runs and attachments. Same shape as the temporary-chat statement.
WITH gone AS (
    DELETE FROM conversations
        WHERE id IN (SELECT c.id
                     FROM conversations c
                     WHERE c.deleted_at IS NOT NULL
                       AND c.deleted_at < sqlc.arg('before')
                     ORDER BY c.deleted_at
                     LIMIT sqlc.arg('row_limit')
                         FOR UPDATE SKIP LOCKED)
        RETURNING id),
     files AS (SELECT m.conversation_id, a.storage_key
               FROM attachments a
                        JOIN messages m ON m.id = a.message_id
               WHERE m.conversation_id IN (SELECT id FROM gone))
SELECT gone.id AS conversation_id,
       COALESCE(array_agg(files.storage_key) FILTER (WHERE files.storage_key IS NOT NULL), '{}')::text[] AS storage_keys
FROM gone
         LEFT JOIN files ON files.conversation_id = gone.id
GROUP BY gone.id;

-- name: DeleteStaleUploads :many
-- Uploads no message ever claimed: the user attached a file and never sent, or
-- the send failed. Anything this old has no request in flight that could still
-- claim it.
DELETE FROM attachments
WHERE id IN (SELECT a.id
             FROM attachments a
             WHERE a.message_id IS NULL
               AND a.created_at < sqlc.arg('before')
             ORDER BY a.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED)
RETURNING storage_key;

-- name: ListKnownStorageKeys :many
-- Queued keys belong to the location-aware worker. The local orphan sweep
-- must not bypass a retry or delete a same-named file at a new location.
SELECT storage_key
FROM attachments
WHERE storage_key = ANY (sqlc.arg('keys')::text[])
UNION ALL
SELECT storage_key
FROM pending_file_deletions
WHERE storage_key = ANY (sqlc.arg('keys')::text[]);

-- name: DeleteOldPluginConfirmations :execrows
-- Settled plugin/browser confirmations past their retention; pending rows of
-- live runs stay until answered or expired.
DELETE FROM plugin_confirmations
WHERE id IN (SELECT c.id
             FROM plugin_confirmations c
             WHERE c.status <> 'pending'
               AND c.created_at < sqlc.arg('before')
             ORDER BY c.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

-- name: DeleteOldPluginCalls :execrows
-- Plugin call audit rows past their retention.
DELETE FROM plugin_calls
WHERE id IN (SELECT p.id
             FROM plugin_calls p
             WHERE p.created_at < sqlc.arg('before')
             ORDER BY p.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

-- name: DeleteOldBrowserActions :execrows
-- Browser action audit rows past their retention.
DELETE FROM browser_actions
WHERE id IN (SELECT b.id
             FROM browser_actions b
             WHERE b.created_at < sqlc.arg('before')
             ORDER BY b.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

-- name: DeleteOldImageRequests :execrows
-- Image generation quota rows past their retention (daily quota only counts today).
DELETE FROM image_requests
WHERE id IN (SELECT r.id
             FROM image_requests r
             WHERE r.created_at < sqlc.arg('before')
             ORDER BY r.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

-- name: DeleteOldResearchStarts :execrows
-- Deep research quota rows past their retention (monthly quota only counts this month).
DELETE FROM research_starts
WHERE id IN (SELECT r.id
             FROM research_starts r
             WHERE r.created_at < sqlc.arg('before')
             ORDER BY r.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

-- name: EnqueueFileDeletions :exec
-- Records storage keys whose owning rows were deleted in the same transaction
-- so a background worker removes their bytes without blocking the request.
INSERT INTO pending_file_deletions (storage_key, storage_location)
SELECT k, sqlc.arg('storage_location')::text
FROM unnest(sqlc.arg('keys')::text[]) AS k
WHERE k <> '';

-- name: ClaimPendingFileDeletions :many
-- Claims a batch of due storage keys and leases them until lease_until so
-- concurrent servers do not delete the same key twice while S3 calls run outside
-- any database transaction.
UPDATE pending_file_deletions
SET next_attempt_at = sqlc.arg('lease_until')
WHERE id IN (SELECT p.id
             FROM pending_file_deletions p
             WHERE p.next_attempt_at <= sqlc.arg('now')
             ORDER BY p.next_attempt_at, p.id
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED)
RETURNING id, storage_key, storage_location, attempts;

-- name: DeletePendingFileDeletion :exec
DELETE FROM pending_file_deletions
WHERE id = $1;

-- name: RetryPendingFileDeletion :exec
UPDATE pending_file_deletions
SET attempts        = attempts + 1,
    next_attempt_at = sqlc.arg('next_attempt_at'),
    last_error      = sqlc.arg('last_error')
WHERE id = sqlc.arg('id');

-- name: DeleteOldTaskDispatches :execrows
-- Settled scheduled_task_dispatches rows past their retention.
DELETE FROM scheduled_task_dispatches
WHERE id IN (SELECT d.id
             FROM scheduled_task_dispatches d
             WHERE d.status <> 'pending'
               AND d.created_at < sqlc.arg('before')
             ORDER BY d.created_at
             LIMIT sqlc.arg('row_limit')
                 FOR UPDATE SKIP LOCKED);

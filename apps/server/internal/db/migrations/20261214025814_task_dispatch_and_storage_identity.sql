-- +goose Up
-- A task owns at most one pending turn. Its id is also the token a worker
-- must present after moderation, even if the same time was scheduled again.
ALTER TABLE scheduled_tasks ADD COLUMN pending_dispatch_id uuid
    REFERENCES scheduled_task_dispatches (id) ON DELETE SET NULL;

-- Recover the most recent outstanding turn on upgrades. Older turns must
-- not run in a burst. A rescheduled one-off cannot inherit its old time.
UPDATE scheduled_tasks t
SET pending_dispatch_id = (
    SELECT d.id FROM scheduled_task_dispatches d
    WHERE d.task_id = t.id AND d.status = 'pending'
      AND (t.kind <> 'once' OR (t.next_run_at IS NULL AND t.run_at = d.scheduled_for))
    ORDER BY d.scheduled_for DESC LIMIT 1
)
WHERE t.enabled AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = t.conversation_id AND c.deleted_at IS NULL);

UPDATE scheduled_task_dispatches d SET status = 'cancelled', updated_at = now()
FROM scheduled_tasks t
WHERE d.task_id = t.id AND d.status = 'pending' AND d.id IS DISTINCT FROM t.pending_dispatch_id;

CREATE INDEX scheduled_tasks_pending ON scheduled_tasks (pending_dispatch_id) WHERE pending_dispatch_id IS NOT NULL;

-- Empty means a legacy row with no recorded destination.
ALTER TABLE pending_file_deletions ADD COLUMN storage_location text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE pending_file_deletions DROP COLUMN storage_location;
ALTER TABLE scheduled_tasks DROP COLUMN pending_dispatch_id;

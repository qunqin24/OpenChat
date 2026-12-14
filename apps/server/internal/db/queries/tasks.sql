-- Scheduled tasks (api/tasks.go). Every statement but the scheduler's names the
-- owner, so another person's task reads as missing.

-- name: ListTasks :many
-- A person's tasks whose conversation they can still open, newest first.
SELECT t.*
FROM scheduled_tasks t
         JOIN conversations c ON c.id = t.conversation_id
WHERE t.user_id = sqlc.arg('user_id')
  AND c.deleted_at IS NULL
ORDER BY t.created_at DESC, t.id DESC;

-- name: GetTask :one
SELECT t.*
FROM scheduled_tasks t
         JOIN conversations c ON c.id = t.conversation_id
WHERE t.id = sqlc.arg('id')
  AND t.user_id = sqlc.arg('user_id')
  AND c.deleted_at IS NULL;

-- name: LockTask :one
-- GetTask for an update: the row is read again under its lock, so a change
-- the scheduler or another request made meanwhile is kept, not written over.
SELECT t.*
FROM scheduled_tasks t
         JOIN conversations c ON c.id = t.conversation_id
WHERE t.id = sqlc.arg('id')
  AND t.user_id = sqlc.arg('user_id')
  AND c.deleted_at IS NULL
    FOR UPDATE OF t;

-- name: CountEnabledTasks :one
-- What the per-person limit counts: tasks still to run.
SELECT count(*)::bigint
FROM scheduled_tasks t
         JOIN conversations c ON c.id = t.conversation_id
WHERE t.user_id = sqlc.arg('user_id')
  AND t.enabled
  AND (t.next_run_at IS NOT NULL OR t.pending_dispatch_id IS NOT NULL)
  AND c.deleted_at IS NULL;

-- name: LockTaskOwner :exec
-- Held while a task is created or switched on, so two requests at once cannot
-- both find room under the limit.
SELECT pg_advisory_xact_lock(hashtextextended('scheduled_tasks:' || sqlc.arg('user_id')::uuid::text, 0));

-- name: CreateTask :one
INSERT INTO scheduled_tasks (user_id, conversation_id, title, prompt, prompt_checked, kind, run_at, minute_of_day,
                             weekdays, month_day, time_zone, enabled, next_run_at)
VALUES (sqlc.arg('user_id'), sqlc.arg('conversation_id'), sqlc.arg('title'), sqlc.arg('prompt'),
        sqlc.narg('prompt_checked'), sqlc.arg('kind'), sqlc.narg('run_at'), sqlc.narg('minute_of_day'),
        sqlc.arg('weekdays'), sqlc.narg('month_day'), sqlc.arg('time_zone'), sqlc.arg('enabled'),
        sqlc.narg('next_run_at'))
RETURNING *;

-- name: UpdateTask :one
-- Everything a person can change at once; the caller fills in what stays.
UPDATE scheduled_tasks
SET title          = sqlc.arg('title'),
    prompt         = sqlc.arg('prompt'),
    prompt_checked = sqlc.narg('prompt_checked'),
    kind           = sqlc.arg('kind'),
    run_at         = sqlc.narg('run_at'),
    minute_of_day  = sqlc.narg('minute_of_day'),
    weekdays       = sqlc.arg('weekdays'),
    month_day      = sqlc.narg('month_day'),
    time_zone      = sqlc.arg('time_zone'),
    enabled        = sqlc.arg('enabled'),
    next_run_at    = sqlc.narg('next_run_at'),
    pending_dispatch_id = sqlc.narg('pending_dispatch_id'),
    last_error     = CASE WHEN sqlc.arg('clear_error')::bool THEN NULL ELSE last_error END,
    updated_at     = now()
WHERE id = sqlc.arg('id')
  AND user_id = sqlc.arg('user_id')
RETURNING *;

-- name: DeleteTask :execrows
DELETE FROM scheduled_tasks
WHERE id = sqlc.arg('id')
  AND user_id = sqlc.arg('user_id');

-- name: ClaimDueTasks :many
-- The scheduler's pick: tasks whose time has come, locked so that another
-- server's pass skips them. The caller moves each one's next_run_at on in the
-- same transaction, so it is taken once.
SELECT t.*
FROM scheduled_tasks t JOIN conversations c ON c.id = t.conversation_id
WHERE t.enabled AND c.deleted_at IS NULL AND t.pending_dispatch_id IS NULL
  AND t.next_run_at <= sqlc.arg('now')
ORDER BY t.next_run_at, t.id
LIMIT sqlc.arg('row_limit')
    FOR UPDATE OF t SKIP LOCKED;

-- name: AdvanceTask :exec
UPDATE scheduled_tasks
SET next_run_at = sqlc.narg('next_run_at'),
    pending_dispatch_id = sqlc.narg('pending_dispatch_id'),
    last_error = CASE WHEN sqlc.arg('missed')::boolean THEN 'missed' ELSE last_error END,
    updated_at = now()
WHERE id = sqlc.arg('id');

-- name: TaskStarted :execrows
-- A manual run does not settle a scheduled turn.
UPDATE scheduled_tasks
SET last_run_at = now(), last_run_id = sqlc.arg('run_id'), last_error = NULL,
    pending_dispatch_id = CASE WHEN sqlc.arg('scheduled')::boolean THEN NULL ELSE pending_dispatch_id END,
    updated_at = now()
WHERE id = sqlc.arg('id');

-- name: CreateTaskDispatch :one
-- A cancelled turn may be scheduled again at exactly the same time. Give
-- it a fresh id so an old worker can never settle the new turn.
INSERT INTO scheduled_task_dispatches (task_id, scheduled_for, lease_until)
VALUES (sqlc.arg('task_id'), sqlc.arg('scheduled_for'), sqlc.narg('lease_until'))
ON CONFLICT (task_id, scheduled_for) DO UPDATE
SET id = EXCLUDED.id, status = 'pending', lease_until = EXCLUDED.lease_until,
    created_at = now(), updated_at = now()
WHERE scheduled_task_dispatches.status = 'cancelled'
RETURNING id;

-- name: ClaimPendingTaskDispatches :many
WITH picked AS (
    SELECT d.id
    FROM scheduled_task_dispatches d
    WHERE d.status = 'pending'
      AND (d.lease_until IS NULL OR d.lease_until <= sqlc.arg('now'))
    ORDER BY d.scheduled_for, d.created_at
    LIMIT sqlc.arg('row_limit')
        FOR UPDATE SKIP LOCKED
),
leased AS (
    UPDATE scheduled_task_dispatches d
    SET lease_until = sqlc.arg('lease_until'), updated_at = now()
    FROM picked
    WHERE d.id = picked.id
    RETURNING d.id, d.scheduled_for
)
SELECT l.scheduled_for, sqlc.embed(t)
FROM leased l JOIN scheduled_tasks t ON t.pending_dispatch_id = l.id
ORDER BY l.scheduled_for;

-- name: StartTaskDispatch :execrows
UPDATE scheduled_task_dispatches
SET status = 'started', run_id = sqlc.arg('run_id'), updated_at = now()
WHERE id = sqlc.arg('id') AND task_id = sqlc.arg('task_id') AND status = 'pending';

-- name: CancelPendingTaskDispatches :exec
UPDATE scheduled_task_dispatches SET status = 'cancelled', updated_at = now()
WHERE task_id = sqlc.arg('task_id') AND status = 'pending';

-- name: FinishUnstartedTask :exec
-- Lock the task before the dispatch, matching the success and edit paths.
-- Losing ownership (edit, pause, deletion, another worker) makes both
-- updates no-ops. A NULL reason represents cancellation.
WITH owned AS (
    SELECT t.id, t.pending_dispatch_id
    FROM scheduled_tasks t
    WHERE t.id = sqlc.arg('task_id') AND t.pending_dispatch_id = sqlc.arg('dispatch_id')::uuid
    FOR UPDATE OF t
), settled AS (
    UPDATE scheduled_task_dispatches d
    SET status = CASE WHEN sqlc.narg('reason')::text IS NULL THEN 'cancelled' ELSE 'failed' END,
        last_error = sqlc.narg('reason'), updated_at = now()
    FROM owned
    WHERE d.task_id = owned.id AND d.id = owned.pending_dispatch_id AND d.status = 'pending'
    RETURNING d.task_id, d.id
)
UPDATE scheduled_tasks t
SET pending_dispatch_id = NULL,
    last_error = COALESCE(sqlc.narg('reason')::text, t.last_error),
    enabled = t.enabled AND NOT sqlc.arg('pause')::boolean,
    next_run_at = CASE WHEN sqlc.arg('pause')::boolean THEN NULL ELSE t.next_run_at END,
    updated_at = now()
FROM settled
WHERE t.id = settled.task_id AND t.pending_dispatch_id = settled.id;

-- name: SetTaskPromptChecked :exec
UPDATE scheduled_tasks
SET prompt_checked = sqlc.arg('prompt_checked')
WHERE id = sqlc.arg('id')
  AND prompt = sqlc.arg('prompt');

-- name: SetUserTimeZone :exec
UPDATE users
SET time_zone = sqlc.arg('time_zone')
WHERE id = sqlc.arg('id');

-- name: TaskToolContext :one
-- What decides whether a run is offered the task tool, and the times it reads:
-- the conversation's owner, outside a temporary conversation.
SELECT u.time_zone, c.temporary, c.model
FROM conversations c
         JOIN users u ON u.id = c.user_id
WHERE c.id = sqlc.arg('conversation_id')
  AND c.user_id = sqlc.arg('user_id');

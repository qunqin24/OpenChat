-- +goose Up
-- +goose StatementBegin
-- Durable record of each due turn claimed by the scheduler so a restart
-- between claiming and starting a run can recover pending dispatches instead
-- of silently dropping them (or marking a one-off completed with 0 runs), and
-- deleting or pausing a task cancels pending dispatches cleanly.
CREATE TABLE scheduled_task_dispatches (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id       uuid        NOT NULL REFERENCES scheduled_tasks (id) ON DELETE CASCADE,
    scheduled_for timestamptz NOT NULL,
    status        text        NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'started', 'failed', 'cancelled')),
    lease_until   timestamptz,
    run_id        uuid        REFERENCES runs (id) ON DELETE SET NULL,
    last_error    text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (task_id, scheduled_for)
);
CREATE INDEX scheduled_task_dispatches_pending_idx
    ON scheduled_task_dispatches (lease_until, created_at)
    WHERE status = 'pending';
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE scheduled_task_dispatches;
-- +goose StatementEnd

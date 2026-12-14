-- +goose Up
-- +goose StatementBegin
-- Stored objects whose owning DB rows were deleted and whose bytes are removed
-- asynchronously with retry/backoff, keeping HTTP handlers and run starts free
-- of synchronous object-storage latency or failure.
CREATE TABLE pending_file_deletions (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    storage_key     text        NOT NULL,
    attempts        integer     NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_error      text,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pending_file_deletions_due ON pending_file_deletions (next_attempt_at, id);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE pending_file_deletions;
-- +goose StatementEnd

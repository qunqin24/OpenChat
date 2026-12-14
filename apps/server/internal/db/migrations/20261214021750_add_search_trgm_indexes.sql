-- +goose Up
-- +goose StatementBegin
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Speed up ILIKE sidebar search on live chat conversation titles.
CREATE INDEX conversations_title_trgm_idx
    ON conversations USING gin (title gin_trgm_ops)
    WHERE deleted_at IS NULL AND kind = 'chat' AND NOT temporary;

-- Speed up ILIKE sidebar search and chat_history search on searchable
-- user/assistant message text without indexing tool/reasoning/blocked rows.
CREATE INDEX messages_content_trgm_idx
    ON messages USING gin (content gin_trgm_ops)
    WHERE role IN ('user', 'assistant') AND status <> 'blocked' AND origin IS NULL;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS messages_content_trgm_idx;
DROP INDEX IF EXISTS conversations_title_trgm_idx;
-- +goose StatementEnd

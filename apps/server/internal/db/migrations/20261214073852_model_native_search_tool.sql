-- +goose Up
-- +goose StatementBegin
-- NULL follows automatic detection on each channel. An explicit 'off'
-- disables hosted search without disabling other model tools.
ALTER TABLE model_overrides ADD COLUMN native_search_tool text
    CHECK (native_search_tool IN ('off', 'web_search', 'web_search_preview',
                                   'web_search_20250305', 'google_search', 'enable_search'));

-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE model_overrides DROP COLUMN native_search_tool;

-- +goose StatementEnd

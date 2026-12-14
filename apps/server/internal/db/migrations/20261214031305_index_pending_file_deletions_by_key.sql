-- +goose Up
-- The local orphan sweep looks up batches of keys, including queued objects
-- whose original location may not match the current storage configuration.
CREATE INDEX pending_file_deletions_key ON pending_file_deletions (storage_key);

-- +goose Down
DROP INDEX pending_file_deletions_key;

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
)

// Only reads support legacy plaintext. A non-empty write always needs a key.
func sealCredential(box *secrets.Box, plain string) (string, error) {
	if plain != "" && !box.Ready() {
		return "", errSecretKeyMissing
	}
	return box.SealString(plain)
}

// openCredential decrypts an enc:v1:... credential when sealed, or returns
// legacy plaintext unchanged.
func openCredential(box *secrets.Box, stored string) (string, error) {
	if stored == "" || !secrets.IsSealedString(stored) {
		return stored, nil
	}
	plain, err := box.OpenString(stored)
	if err != nil {
		// Do not let settings handlers replace encrypted data with defaults
		// when the deployment key is missing or no longer matches.
		return "", errSecretKeyMissing
	}
	return plain, nil
}

// saveCredentialSettings commits configuration and an optional key together.
// A nil value preserves the key, an empty value clears it.
func (s *Server) saveCredentialSettings(ctx context.Context, name string, config any, key string, value *string) error {
	raw, err := json.Marshal(config)
	if err != nil {
		return err
	}
	settings := sqlc.SetSettingParams{Key: name, Value: raw}
	if value == nil {
		return s.q.SetSetting(ctx, settings)
	}
	sealed, err := sealCredential(s.secrets, strings.TrimSpace(*value))
	if err != nil {
		return err
	}
	credential, err := json.Marshal(sealed)
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		if err := q.SetSetting(ctx, settings); err != nil {
			return err
		}
		return q.SetSetting(ctx, sqlc.SetSettingParams{Key: key, Value: credential})
	})
}

// encryptedSettingKeys lists the 5 external API credentials stored in
// app_settings. Internal keys (storage_signing_key, end_user_key) are
// deliberately excluded.
var encryptedSettingKeys = []string{
	settingStorageS3Secret,
	settingWebSearchKey,
	settingWebFetchKey,
	settingModerationOpenAIKey,
	settingPixabayKey,
}

// ReencryptReport summarizes an idempotent credential encryption pass.
type ReencryptReport struct {
	ChannelsEncrypted int
	SettingsEncrypted int
	AlreadyEncrypted  int
}

// ReencryptCredentials locks and rereads the affected rows in a single
// transaction. A concurrent key rotation either happens before our read or
// after our commit. Any incompatible ciphertext aborts the entire migration.
func ReencryptCredentials(ctx context.Context, pool *pgxpool.Pool, box *secrets.Box) (ReencryptReport, error) {
	var report ReencryptReport
	if !box.Ready() {
		return report, secrets.ErrNoKey
	}
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if err := verifyPluginCredentials(ctx, tx, box); err != nil {
			return err
		}
		type channelKey struct {
			ID    uuid.UUID
			Value string
		}
		rows, err := tx.Query(ctx, `SELECT id, api_key FROM channels WHERE api_key <> '' ORDER BY id FOR UPDATE`)
		if err != nil {
			return err
		}
		channels, err := pgx.CollectRows(rows, pgx.RowToStructByPos[channelKey])
		if err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `SELECT key, value FROM app_settings WHERE key = ANY($1) ORDER BY key FOR UPDATE`, encryptedSettingKeys)
		if err != nil {
			return err
		}
		settings, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sqlc.SetSettingParams])
		if err != nil {
			return err
		}

		// Validate every existing envelope before issuing the first write.
		prepare := func(value string) (string, error) {
			if secrets.IsSealedString(value) {
				if _, err := box.OpenString(value); err != nil {
					return "", fmt.Errorf("cannot decrypt an existing credential with this key: %w", err)
				}
				report.AlreadyEncrypted++
				return "", nil
			}
			return box.SealString(value)
		}
		for i, item := range channels {
			channels[i].Value, err = prepare(item.Value)
			if err != nil {
				return err
			}
		}
		for i, item := range settings {
			var value string
			if err := json.Unmarshal(item.Value, &value); err != nil {
				return fmt.Errorf("app_settings %s: %w", item.Key, err)
			}
			sealed, err := prepare(value)
			if err != nil {
				return err
			}
			settings[i].Value = nil
			if sealed != "" {
				settings[i].Value, err = json.Marshal(sealed)
				if err != nil {
					return err
				}
			}
		}
		for _, item := range channels {
			if item.Value == "" {
				continue
			}
			if _, err := tx.Exec(ctx, `UPDATE channels SET api_key=$2, updated_at=now() WHERE id=$1`, item.ID, item.Value); err != nil {
				return err
			}
			report.ChannelsEncrypted++
		}
		q := sqlc.New(tx)
		for _, item := range settings {
			if item.Value == nil {
				continue
			}
			if err := q.SetSetting(ctx, item); err != nil {
				return err
			}
			report.SettingsEncrypted++
		}
		return nil
	})
	if err != nil {
		return ReencryptReport{}, err
	}
	return report, nil
}

// On a first migration the only existing ciphertext may belong to plugins.
// Stream it rather than keeping user credentials in memory.
func verifyPluginCredentials(ctx context.Context, tx pgx.Tx, box *secrets.Box) error {
	rows, err := tx.Query(ctx, `
		SELECT header_secret FROM plugins WHERE header_secret IS NOT NULL
		UNION ALL SELECT oauth_client_secret FROM plugins WHERE oauth_client_secret IS NOT NULL
		UNION ALL SELECT access_token FROM plugin_installs WHERE access_token IS NOT NULL
		UNION ALL SELECT refresh_token FROM plugin_installs WHERE refresh_token IS NOT NULL
		UNION ALL SELECT verifier FROM plugin_oauth_states`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var encrypted []byte
		if err := rows.Scan(&encrypted); err != nil {
			return err
		}
		if len(encrypted) > 0 {
			if _, err := box.Open(encrypted); err != nil {
				return fmt.Errorf("cannot decrypt an existing plugin credential with this key: %w", err)
			}
		}
	}
	return rows.Err()
}

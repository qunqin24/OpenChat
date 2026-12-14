package api

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
	"github.com/qunqin24/openchat/apps/server/internal/storage"
)

func newTestBox(t *testing.T) *secrets.Box {
	t.Helper()
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		t.Fatal(err)
	}
	box, err := secrets.New(base64.StdEncoding.EncodeToString(raw))
	if err != nil {
		t.Fatal(err)
	}
	return box
}

func TestExternalCredentialsEncryptedAtRest(t *testing.T) {
	pool := dbtest.Pool(t, "api_credentials")
	ctx := context.Background()
	q := sqlc.New(pool)
	box := newTestBox(t)

	// Clean any leftovers in this dedicated DB.
	for _, k := range encryptedSettingKeys {
		_, _ = pool.Exec(ctx, `DELETE FROM app_settings WHERE key = $1`, k)
	}

	adminID := uuid.New()
	var admin sqlc.User
	if err := pool.QueryRow(ctx, `INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'secadmin', 'admin') RETURNING id, email, name, role`,
		adminID, adminID.String()+"@test.invalid").Scan(&admin.ID, &admin.Email, &admin.Name, &admin.Role); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, adminID) })

	localDir := t.TempDir()
	sw := storage.NewSwitch([]byte("test-signing-key-32-bytes-long!!"))
	if err := sw.Apply(ctx, storage.Settings{Driver: storage.DriverLocal, LocalDir: localDir}); err != nil {
		t.Fatal(err)
	}
	server := NewServer(&config.Config{}, pool, sw, nil)
	server.UseSecrets(box)

	call := func(method, body string, fn func(http.ResponseWriter, *http.Request)) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, "/", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		fn(rec, req.WithContext(auth.WithUser(req.Context(), admin)))
		return rec
	}

	// 1. Channel API key is stored encrypted while keyPreview still reflects the plaintext suffix.
	rec := call(http.MethodPost, `{"name":"enc-chan-`+uuid.NewString()+`","type":"openai-compatible","baseUrl":"https://api.example.com/v1","apiKey":"sk-chan-secret-4321"}`, server.CreateChannel)
	if rec.Code != http.StatusCreated {
		t.Fatalf("CreateChannel: %d %s", rec.Code, rec.Body)
	}
	var ch Channel
	if err := json.Unmarshal(rec.Body.Bytes(), &ch); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, ch.Id) })
	if !ch.HasKey || ch.KeyPreview == nil || *ch.KeyPreview != "…4321" {
		t.Fatalf("channel preview = %+v, want …4321", ch.KeyPreview)
	}
	var storedChanKey string
	if err := pool.QueryRow(ctx, `SELECT api_key FROM channels WHERE id = $1`, ch.Id).Scan(&storedChanKey); err != nil {
		t.Fatal(err)
	}
	if !secrets.IsSealedString(storedChanKey) || strings.Contains(storedChanKey, "4321") {
		t.Fatalf("channels.api_key not encrypted in DB: %q", storedChanKey)
	}
	if opened, err := openCredential(box, storedChanKey); err != nil || opened != "sk-chan-secret-4321" {
		t.Fatalf("open channel key = %q, %v", opened, err)
	}

	// 2. S3 secret key (keeping driver local so Probe/Apply succeeds offline).
	rec = call(http.MethodPatch, `{"driver":"local","localDir":`+jsonString(localDir)+`,"s3":{"secretAccessKey":"s3-secret-7788"}}`, server.UpdateStorageSettings)
	if rec.Code != http.StatusOK {
		t.Fatalf("UpdateStorageSettings: %d %s", rec.Code, rec.Body)
	}
	var stor StorageSettings
	_ = json.Unmarshal(rec.Body.Bytes(), &stor)
	if !stor.S3.SecretKeySet || stor.S3.SecretKeyPreview == nil || *stor.S3.SecretKeyPreview != "…7788" {
		t.Fatalf("storage preview = %+v", stor.S3)
	}

	// 3. Web search key.
	rec = call(http.MethodPatch, `{"apiKey":"tvly-secret-1122"}`, server.UpdateWebSearchSettings)
	if rec.Code != http.StatusOK {
		t.Fatalf("UpdateWebSearchSettings: %d %s", rec.Code, rec.Body)
	}
	var ws WebSearchSettings
	_ = json.Unmarshal(rec.Body.Bytes(), &ws)
	if !ws.KeySet || ws.KeyPreview == nil || *ws.KeyPreview != "…1122" {
		t.Fatalf("web search preview = %+v", ws)
	}

	// 4. Web fetch Jina key.
	rec = call(http.MethodPatch, `{"jinaKey":"jina-secret-3344"}`, server.UpdateWebFetchSettings)
	if rec.Code != http.StatusOK {
		t.Fatalf("UpdateWebFetchSettings: %d %s", rec.Code, rec.Body)
	}
	var wf WebFetchSettings
	_ = json.Unmarshal(rec.Body.Bytes(), &wf)
	if !wf.JinaKeySet || wf.JinaKeyPreview == nil || *wf.JinaKeyPreview != "…3344" {
		t.Fatalf("web fetch preview = %+v", wf)
	}

	// 5. Moderation OpenAI key.
	rec = call(http.MethodPatch, `{"mode":"openai","openaiApiKey":"sk-mod-secret-5566"}`, server.UpdateModerationSettings)
	if rec.Code != http.StatusOK {
		t.Fatalf("UpdateModerationSettings: %d %s", rec.Code, rec.Body)
	}
	var mod ModerationSettings
	_ = json.Unmarshal(rec.Body.Bytes(), &mod)
	if !mod.OpenaiKeySet || mod.OpenaiKeyPreview == nil || *mod.OpenaiKeyPreview != "…5566" {
		t.Fatalf("moderation preview = %+v", mod)
	}

	// 6. Image search Pixabay key.
	rec = call(http.MethodPatch, `{"pixabayKey":"px-secret-9900"}`, server.UpdateImageSearchSettings)
	if rec.Code != http.StatusOK {
		t.Fatalf("UpdateImageSearchSettings: %d %s", rec.Code, rec.Body)
	}
	var img ImageSearchSettings
	_ = json.Unmarshal(rec.Body.Bytes(), &img)
	if !img.PixabayKeySet || img.PixabayKeyPreview == nil || *img.PixabayKeyPreview != "…9900" {
		t.Fatalf("pixabay preview = %+v", img)
	}

	// Verify all 5 app_settings rows are encrypted ciphertext in Postgres and decrypt cleanly.
	expectedPlain := map[string]string{
		settingStorageS3Secret:     "s3-secret-7788",
		settingWebSearchKey:        "tvly-secret-1122",
		settingWebFetchKey:         "jina-secret-3344",
		settingModerationOpenAIKey: "sk-mod-secret-5566",
		settingPixabayKey:          "px-secret-9900",
	}
	for k, want := range expectedPlain {
		raw, err := stringSetting(ctx, q, k)
		if err != nil {
			t.Fatalf("read %s: %v", k, err)
		}
		if !secrets.IsSealedString(raw) || strings.Contains(raw, want[len(want)-4:]) {
			t.Errorf("%s not encrypted in DB: %q", k, raw)
		}
		if plain, err := openCredential(box, raw); err != nil || plain != want {
			t.Errorf("open %s = %q, %v; want %q", k, plain, err, want)
		}
	}

	// Verify ReencryptCredentials encrypts legacy plaintext rows and is idempotent.
	legacyChan, err := q.CreateChannel(ctx, sqlc.CreateChannelParams{
		Name: "legacy-" + uuid.NewString(), Type: sqlc.ChannelTypeOpenaiCompatible, BaseUrl: "https://api.example.com/v1", ApiKey: "sk-legacy-plain-1234", Enabled: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `DELETE FROM channels WHERE id = $1`, legacyChan.ID) })
	rawPlain, _ := json.Marshal("tvly-legacy-plain-9999")
	if err := q.SetSetting(ctx, sqlc.SetSettingParams{Key: settingWebSearchKey, Value: rawPlain}); err != nil {
		t.Fatal(err)
	}

	// Legacy plaintext reads transparently before re-encryption.
	if _, key, err := loadWebSearchWithSecrets(ctx, q, box); err != nil || key != "tvly-legacy-plain-9999" {
		t.Fatalf("legacy plaintext read failed: %q, %v", key, err)
	}

	report, err := ReencryptCredentials(ctx, pool, box)
	if err != nil {
		t.Fatal(err)
	}
	if report.ChannelsEncrypted < 1 || report.SettingsEncrypted != 1 {
		t.Fatalf("unexpected reencrypt report: %+v", report)
	}
	// Running again is a no-op.
	second, err := ReencryptCredentials(ctx, pool, box)
	if err != nil {
		t.Fatal(err)
	}
	if second.ChannelsEncrypted != 0 || second.SettingsEncrypted != 0 || second.AlreadyEncrypted < 6 {
		t.Fatalf("second reencrypt not idempotent: %+v", second)
	}
	// Re-encrypted value still decrypts to the original plaintext.
	if _, key, err := loadWebSearchWithSecrets(ctx, q, box); err != nil || key != "tvly-legacy-plain-9999" {
		t.Fatalf("post-reencrypt read failed: %q, %v", key, err)
	}
}

func TestMissingKeyDoesNotPartiallySaveSettings(t *testing.T) {
	pool := dbtest.Pool(t, "credential_settings")
	ctx := context.Background()
	q := sqlc.New(pool)
	s := &Server{q: q, pool: pool}
	name, key := "test_config", "test_secret"
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, "DELETE FROM app_settings WHERE key IN ($1,$2)", name, key)
	})
	for _, field := range []string{name, key} {
		if err := q.SetSetting(ctx, sqlc.SetSettingParams{Key: field, Value: []byte(`"old"`)}); err != nil {
			t.Fatal(err)
		}
	}
	value := "rotated"
	if err := s.saveCredentialSettings(ctx, name, "new", key, &value); err != errSecretKeyMissing {
		t.Fatalf("save without key: %v", err)
	}
	for _, field := range []string{name, key} {
		if got, err := stringSetting(ctx, q, field); err != nil || got != "old" {
			t.Fatalf("%s changed despite error", field)
		}
	}
}

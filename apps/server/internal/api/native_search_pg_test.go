package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/config"
	"github.com/qunqin24/openchat/apps/server/internal/db/dbtest"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
)

// Exercise the settings, the market and a real run against the same channel.
// Native search must also work without a Tavily key.
func TestNativeSearchEndToEnd(t *testing.T) {
	pool := dbtest.Pool(t, "api_native_search")
	ctx := context.Background()
	q := sqlc.New(pool)
	tag := uuid.NewString()
	model := "gpt-5-" + tag
	var admin sqlc.User
	err := pool.QueryRow(ctx, `INSERT INTO users(email,name,role) VALUES($1,'admin','admin') RETURNING id,email,name,role`, tag+"@test.invalid").Scan(&admin.ID, &admin.Email, &admin.Name, &admin.Role)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM users WHERE id=$1", admin.ID) })
	if _, err = pool.Exec(ctx, "DELETE FROM app_settings WHERE key IN ('web_search','web_search_key')"); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	var seen []string
	var reject bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Tools        []struct{ Type, Name string }
			EnableSearch bool `json:"enable_search"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			return
		}
		mode := "off"
		if body.EnableSearch {
			mode = "enable_search"
		}
		for _, tool := range body.Tools {
			if tool.Name == "native_web_search" {
				t.Error("native marker leaked")
			}
			if tool.Type == "web_search" || tool.Type == "web_search_preview" || tool.Name == "web_search" {
				if mode != "off" {
					t.Error("two search tools")
				}
				mode = tool.Type
			}
		}
		mu.Lock()
		seen = append(seen, mode)
		refused := reject && mode == "web_search"
		mu.Unlock()
		if refused {
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":{"type":"invalid_request_error","message":"Unsupported tool: web_search"}}`)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		if strings.HasSuffix(r.URL.Path, "/chat/completions") {
			fmt.Fprint(w, "data: "+`{"choices":[{"index":0,"delta":{"content":"Answer"},"finish_reason":"stop"}]}`+"\n\ndata: [DONE]\n\n")
			return
		}
		fmt.Fprint(w, nativeResponseFrames)
	}))
	t.Cleanup(upstream.Close)
	ch, err := q.CreateChannel(ctx, sqlc.CreateChannelParams{Name: tag, Type: sqlc.ChannelTypeOpenaiCompatible, BaseUrl: upstream.URL + "/v1", ApiKey: "fake", Enabled: true, ApiFormat: "responses"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM channels WHERE id=$1", ch.ID) })
	if err = q.CreateSelectedChannelModels(ctx, sqlc.CreateSelectedChannelModelsParams{ChannelID: ch.ID, ModelIds: []string{model}, DisplayNames: []string{""}, Sources: []string{"manual"}}); err != nil {
		t.Fatal(err)
	}
	runner := agent.NewRunner(pool, agent.NewHub(), NewModelResolver(pool), NewToolSource(pool), agent.Options{SystemPrompt: NewSystemPrompt(pool)})
	t.Cleanup(func() { _ = runner.Shutdown(ctx) })
	server := NewServer(&config.Config{}, pool, nil, runner)
	server.secrets = newTestBox(t)
	req := func(method, body string) *http.Request {
		return httptest.NewRequest(method, "/", strings.NewReader(body)).WithContext(auth.WithUser(ctx, admin))
	}
	patch := func(body string, code int, prefer bool) {
		t.Helper()
		rec := httptest.NewRecorder()
		server.UpdateWebSearchSettings(rec, req("PATCH", body))
		if rec.Code != code {
			t.Fatalf("patch %s: %d %s", body, rec.Code, rec.Body)
		}
		saved, _, err := loadWebSearchWithSecrets(ctx, q, server.secrets)
		if err != nil || saved.PreferNative != prefer {
			t.Fatalf("patch %s: %+v err %v", body, saved, err)
		}
		if code == 200 {
			var settings WebSearchSettings
			if json.Unmarshal(rec.Body.Bytes(), &settings) != nil || settings.PreferNative != prefer {
				t.Fatalf("settings: %s", rec.Body)
			}
		}
	}
	market := func(wantNative, wantEnabled bool) {
		t.Helper()
		rec := httptest.NewRecorder()
		server.ListCatalogModels(rec, req("GET", ""), ListCatalogModelsParams{Search: &model})
		var page CatalogModelPage
		if json.Unmarshal(rec.Body.Bytes(), &page) != nil || len(page.Items) != 1 || page.Items[0].NativeWebSearch != wantNative || page.Items[0].Enabled != wantEnabled {
			t.Fatalf("market: %s", rec.Body)
		}
	}
	run := func(web, refuse bool, want ...string) {
		t.Helper()
		mu.Lock()
		seen = nil
		reject = refuse
		mu.Unlock()
		conv, err := q.CreateConversation(ctx, sqlc.CreateConversationParams{UserID: &admin.ID, Title: tag})
		if err != nil {
			t.Fatal(err)
		}
		body := fmt.Sprintf(`{"model":%q,"content":"search","webSearch":%t,"requestId":%q}`, model, web, uuid.NewString())
		rec := httptest.NewRecorder()
		server.CreateMessage(rec, req("POST", body), conv.ID)
		var created CreateMessageResponse
		if rec.Code != 202 || json.Unmarshal(rec.Body.Bytes(), &created) != nil {
			t.Fatalf("send %d %s", rec.Code, rec.Body)
		}
		deadline := time.Now().Add(10 * time.Second)
		for {
			result, err := q.GetRun(ctx, created.Run.Id)
			if err != nil {
				t.Fatal(err)
			}
			if result.Status == sqlc.RunStatusCompleted {
				break
			}
			if result.Status != sqlc.RunStatusRunning || time.Now().After(deadline) {
				t.Fatalf("run status %s", result.Status)
			}
			time.Sleep(10 * time.Millisecond)
		}
		mu.Lock()
		defer mu.Unlock()
		if !slices.Equal(seen, want) {
			t.Fatalf("got %v, want %v", seen, want)
		}
	}

	saveTool := func(body string, code int, want NativeSearchTool) {
		t.Helper()
		w := httptest.NewRecorder()
		server.UpdateModelSettings(w, req("PUT", body), model)
		if w.Code != code {
			t.Fatalf("save %s: %d %s", body, w.Code, w.Body)
		}
		settings, err := loadModelSettings(ctx, q, model)
		if err != nil || NativeSearchTool(settings.NativeSearchTool) != want {
			t.Fatalf("effective settings %+v %v", settings, err)
		}
		if code == 200 {
			var saved ModelOverride
			if err := json.Unmarshal(w.Body.Bytes(), &saved); err != nil {
				t.Fatal(err)
			}
			if want == NativeSearchAuto {
				if saved.NativeSearchTool != nil {
					t.Fatalf("unexpected override: %v", saved.NativeSearchTool)
				}
			} else if saved.NativeSearchTool == nil || *saved.NativeSearchTool != want {
				t.Fatalf("saved %+v", saved)
			}
		}
	}
	market(true, true)
	// A disabled channel still describes a capability in the marketplace
	// but must not be usable by the model resolver.
	if _, err = pool.Exec(ctx, "UPDATE channels SET enabled=false WHERE id=$1", ch.ID); err != nil {
		t.Fatal(err)
	}
	market(true, false)
	if _, err = NewModelResolver(pool).Client(ctx, &ch.ID, model); !errors.Is(err, agent.ErrNoModel) {
		t.Fatalf("disabled channel resolved: %v", err)
	}
	if _, err = pool.Exec(ctx, "UPDATE channels SET enabled=true WHERE id=$1", ch.ID); err != nil {
		t.Fatal(err)
	}
	market(true, true)
	patch(`{"enabled":true}`, 200, false)
	run(true, false, "off")
	patch(`{"preferNative":true}`, 200, true)
	rec := httptest.NewRecorder()
	server.GetChatFeatures(rec, req("GET", ""))
	var features ChatFeatures
	if json.Unmarshal(rec.Body.Bytes(), &features) != nil || !features.WebSearch {
		t.Fatalf("no native-only feature: %s", rec.Body)
	}
	run(true, false, "web_search")
	run(false, false, "off")
	saveTool(`{"nativeSearchTool":"off"}`, 200, NativeSearchOff)
	market(false, true)
	run(true, false, "off")
	saveTool(`{"nativeSearchTool":"web_search_preview"}`, 200, NativeSearchPreview)
	saveTool(`{"nativeSearchTool":"bogus"}`, 400, NativeSearchPreview)
	saveTool(`{"nativeSearchTool":"google_search"}`, 400, NativeSearchPreview)
	market(true, true)
	run(true, false, "web_search_preview")
	run(false, false, "off")
	saveTool(`{"nativeSearchTool":"auto"}`, 200, NativeSearchAuto)
	if _, err := q.GetModelOverride(ctx, model); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("auto-only override left a row: %v", err)
	}
	run(true, false, "web_search")
	// An alias with no catalogue match can opt in. The original model is
	// unaffected, even though both use the very same channel.
	original := model
	model = "custom-" + uuid.NewString()
	if err := q.CreateSelectedChannelModels(ctx, sqlc.CreateSelectedChannelModelsParams{ChannelID: ch.ID, ModelIds: []string{model}, DisplayNames: []string{""}, Sources: []string{"manual"}}); err != nil {
		t.Fatal(err)
	}
	market(false, true)
	saveTool(`{"nativeSearchTool":"web_search"}`, 200, NativeSearchResponses)
	market(true, true)
	run(true, false, "web_search")
	// The same alias over Gemini must not receive a Responses tool.
	alt, err := q.CreateChannel(ctx, sqlc.CreateChannelParams{Name: "gemini-" + tag, Type: sqlc.ChannelTypeGemini, Enabled: true, BaseUrl: upstream.URL + "/v1beta", ApiKey: "fake", ApiFormat: "chat"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = pool.Exec(ctx, "DELETE FROM channels WHERE id=$1", alt.ID) })
	if err := q.CreateSelectedChannelModels(ctx, sqlc.CreateSelectedChannelModelsParams{ChannelID: alt.ID, ModelIds: []string{model}, DisplayNames: []string{""}, Sources: []string{"manual"}}); err != nil {
		t.Fatal(err)
	}
	checkRoute := func(channelID uuid.UUID, want bool) {
		t.Helper()
		client, err := NewModelResolver(pool).Client(ctx, &channelID, model)
		if err != nil {
			t.Fatal(err)
		}
		if client.(agent.NativeSearchCapable).SupportsNativeSearch() != want {
			t.Errorf("unexpected search capability on %s, want %t", channelID, want)
		}
	}
	checkRoute(ch.ID, true)
	checkRoute(alt.ID, false)
	saveTool(`{"nativeSearchTool":"google_search"}`, 200, NativeSearchGemini)
	checkRoute(ch.ID, false)
	checkRoute(alt.ID, true)
	market(true, true)
	if _, err := pool.Exec(ctx, "UPDATE channels SET enabled=false WHERE id=$1", alt.ID); err != nil {
		t.Fatal(err)
	}
	saveTool(`{"nativeSearchTool":"web_search","toolCall":false}`, 200, NativeSearchResponses)
	market(false, true)
	run(true, false, "off")
	reset := httptest.NewRecorder()
	server.ResetModelSettings(reset, req("DELETE", ""), model)
	if reset.Code != 204 {
		t.Fatalf("reset %d", reset.Code)
	}
	market(false, true)
	run(true, false, "off")
	model = original
	market(true, true)
	// Neither a saved Tavily credential nor the ability to decrypt one
	// should be required by native chat and research.
	patch(`{"apiKey":"tvly-inactive"}`, 200, true)
	if cfg, key, err := activeWebSearch(ctx, q, nil); err != nil || key != "" || !cfg.available(key) {
		t.Fatalf("native search with inactive key: %v %v", cfg, err)
	}
	run(true, false, "web_search")
	patch(`{"preferNative":false}`, 200, false)
	if _, key, err := activeWebSearch(ctx, q, server.secrets); err != nil || key != "tvly-inactive" {
		t.Fatalf("saved key did not survive mode switch: %v", err)
	}
	patch(`{"preferNative":true,"apiKey":""}`, 200, true)
	patch(`{"provider":"free"}`, 200, true)
	run(true, true, "web_search", "off")
	// A stale admin tab must not send even a test query to a third party.
	rec = httptest.NewRecorder()
	server.TestWebSearch(rec, req("POST", `{}`))
	if rec.Code != http.StatusConflict {
		t.Fatalf("third-party test in native mode: %d %s", rec.Code, rec.Body)
	}
	patch(`{"preferNative":false}`, 200, false)
	run(true, false, "function")
	patch(`{"preferNative":true}`, 200, true)
	run(true, false, "web_search")
	saveTool(`{"nativeSearchTool":"web_search_preview"}`, 200, NativeSearchPreview)
	patch(`{"blocklist":["example.org"]}`, 200, false)
	patch(`{"preferNative":true}`, 400, false)
	run(true, false, "function")
	patch(`{"blocklist":[]}`, 200, false)
	patch(`{"preferNative":true,"blocklist":["*.example.org"]}`, 400, false)
	run(true, false, "function")
	patch(`{"enabled":false,"preferNative":true}`, 200, true)
	run(true, false, "off")
	if _, err = pool.Exec(ctx, "UPDATE channels SET api_format='chat' WHERE id=$1", ch.ID); err != nil {
		t.Fatal(err)
	}
	market(false, true)
	patch(`{"enabled":true}`, 200, true)
	// The same model over Chat Completions has no hosted search. The
	// previously saved free service must not be offered behind the scenes.
	run(true, false, "off")
	saveTool(`{"nativeSearchTool":"enable_search"}`, 200, NativeSearchDashScope)
	market(true, true)
	run(true, false, "enable_search")
	saveTool(`{"nativeSearchTool":null}`, 200, NativeSearchAuto)
	run(true, false, "off")
}

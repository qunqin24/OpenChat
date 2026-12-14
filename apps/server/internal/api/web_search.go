package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/httpx"
	"github.com/qunqin24/openchat/apps/server/internal/secrets"
	"github.com/qunqin24/openchat/apps/server/internal/tools"
)

// settingWebSearch holds how searches run, as JSON. The API key lives apart,
// under settingWebSearchKey, so a read of these never carries it.
const settingWebSearch = "web_search"

// settingWebSearchKey holds the search service's API key. Write-only through
// the API, like a channel's key: reads return whether one is set and its last
// four characters.
const settingWebSearchKey = "web_search_key"

// webSearchConfig is the stored form of the settings.
type webSearchConfig struct {
	Enabled bool `json:"enabled"`
	// Keep the saved key and the wire format. True selects native search
	// exclusively, even if this particular channel cannot search.
	PreferNative   bool     `json:"preferNative"`
	Provider       string   `json:"provider"`
	MaxResults     int      `json:"maxResults"`
	Depth          string   `json:"depth"`
	Compression    string   `json:"compression"`
	TruncateLength int      `json:"truncateLength"`
	Blocklist      []string `json:"blocklist"`
}

// defaultWebSearch is what an installation starts with — and what it had
// before these settings existed: search on as soon as a key is stored, five
// excerpts a search.
func defaultWebSearch() webSearchConfig {
	return webSearchConfig{
		Enabled:        true,
		Provider:       string(Tavily),
		MaxResults:     5,
		Depth:          string(Basic),
		Compression:    string(WebSearchCompressionSnippet),
		TruncateLength: 2000,
		Blocklist:      []string{},
	}
}

func loadWebSearch(ctx context.Context, q *sqlc.Queries) (webSearchConfig, string, error) {
	return loadWebSearchWithSecrets(ctx, q, nil)
}

func loadWebSearchWithSecrets(ctx context.Context, q *sqlc.Queries, box *secrets.Box) (webSearchConfig, string, error) {
	config, stored, err := readSearchSettings(ctx, q)
	if err != nil {
		return config, "", err
	}
	key, err := openCredential(box, stored)
	return config, key, err
}

// A native request must not need the key for a dormant third-party service.
// Admin reads still need it for the preview and for preserving saved settings.
func activeWebSearch(ctx context.Context, q *sqlc.Queries, box *secrets.Box) (webSearchConfig, string, error) {
	config, stored, err := readSearchSettings(ctx, q)
	if err != nil || config.PreferNative || !config.Enabled || config.Provider == string(Free) {
		return config, "", err
	}
	key, err := openCredential(box, stored)
	return config, key, err
}

func readSearchSettings(ctx context.Context, q *sqlc.Queries) (webSearchConfig, string, error) {
	config := defaultWebSearch()
	bag, err := loadSettingBag(ctx, q, settingWebSearch, settingWebSearchKey)
	if err != nil {
		return config, "", err
	}
	if raw, ok := bag[settingWebSearch]; ok {
		// Over the defaults, so a field added later reads as its default in
		// settings saved before it existed.
		if err := json.Unmarshal(raw, &config); err != nil {
			return config, "", err
		}
	}
	if len(config.Blocklist) > 0 {
		config.PreferNative = false
	}
	stored, err := bag.stringVal(settingWebSearchKey)
	return config, stored, err
}

// searchConfig is the tools' view of the settings. The blocklist was checked
// when it was saved; a rule that no longer parses drops the list rather than
// the tool.
func (c webSearchConfig) searchConfig() tools.SearchConfig {
	blocklist, err := tools.ParseBlocklist(c.Blocklist)
	if err != nil {
		slog.Warn("web search blocklist does not parse", "error", err)
	}
	return tools.SearchConfig{
		MaxResults:     c.MaxResults,
		Depth:          c.Depth,
		Compression:    tools.Compression(c.Compression),
		TruncateLength: c.TruncateLength,
		Blocklist:      blocklist,
	}
}

// available is shared by the composer and research. Only the selected
// service can make search available. Native support is checked per channel.
func (c webSearchConfig) available(key string) bool {
	return c.nativeAllowed() || (c.Enabled && c.searcher(key) != nil)
}

// A third-party credential can stay saved while native search is selected.
// No request, including a replayed tool call, may use it in that mode.
func (c webSearchConfig) searcher(key string) tools.Searcher {
	if c.PreferNative {
		return nil
	}
	switch c.Provider {
	case string(Free):
		return tools.FreeSearch{Gate: tools.DefaultFreeGate}
	default:
		if key == "" {
			return nil
		}
		return tools.Tavily{APIKey: key}
	}
}

func toWebSearchSettings(c webSearchConfig, key string) WebSearchSettings {
	out := WebSearchSettings{
		Enabled:        c.Enabled,
		PreferNative:   c.PreferNative,
		Provider:       WebSearchProvider(c.Provider),
		KeySet:         key != "",
		MaxResults:     c.MaxResults,
		Depth:          WebSearchDepth(c.Depth),
		Compression:    WebSearchCompression(c.Compression),
		TruncateLength: c.TruncateLength,
		Blocklist:      c.Blocklist,
	}
	if out.Blocklist == nil {
		out.Blocklist = []string{}
	}
	if preview := keyPreview(key); preview != "" {
		out.KeyPreview = &preview
	}
	return out
}

func (s *Server) GetWebSearchSettings(w http.ResponseWriter, r *http.Request) {
	config, key, err := loadWebSearchWithSecrets(r.Context(), s.q, s.secrets)
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toWebSearchSettings(config, key))
}

func (s *Server) UpdateWebSearchSettings(w http.ResponseWriter, r *http.Request) {
	var body UpdateWebSearchSettingsRequest
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	ctx := r.Context()
	s.webSearchMu.Lock()
	defer s.webSearchMu.Unlock()
	config, _, err := loadWebSearchWithSecrets(ctx, s.q, s.secrets)
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	invalid := func(code, message string) {
		httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, code, message))
	}

	if body.Enabled != nil {
		config.Enabled = *body.Enabled
	}
	if body.PreferNative != nil {
		config.PreferNative = *body.PreferNative
	}
	if body.Provider != nil {
		if !body.Provider.Valid() {
			invalid("invalid_provider", "unknown search provider")
			return
		}
		config.Provider = string(*body.Provider)
	}
	if body.MaxResults != nil {
		if *body.MaxResults < 1 || *body.MaxResults > 20 {
			invalid("invalid_max_results", "results per search must be between 1 and 20")
			return
		}
		config.MaxResults = *body.MaxResults
	}
	if body.Depth != nil {
		if !body.Depth.Valid() {
			invalid("invalid_depth", "unknown search depth")
			return
		}
		config.Depth = string(*body.Depth)
	}
	if body.Compression != nil {
		if !body.Compression.Valid() {
			invalid("invalid_compression", "unknown compression")
			return
		}
		config.Compression = string(*body.Compression)
	}
	if body.TruncateLength != nil {
		if *body.TruncateLength < 200 || *body.TruncateLength > 20000 {
			invalid("invalid_truncate_length", "the length must be between 200 and 20000 characters")
			return
		}
		config.TruncateLength = *body.TruncateLength
	}
	if body.Blocklist != nil {
		rules := make([]string, 0, len(*body.Blocklist))
		seen := map[string]bool{}
		for _, rule := range *body.Blocklist {
			rule = strings.TrimSpace(rule)
			if rule == "" || seen[rule] {
				continue
			}
			seen[rule] = true
			rules = append(rules, rule)
		}
		if _, err := tools.ParseBlocklist(rules); err != nil {
			invalid("invalid_blocklist", err.Error())
			return
		}
		config.Blocklist = rules
	}

	// A newly saved blocklist wins and permanently clears the preference.
	// Reject an explicit attempt to turn it on with an effective blocklist.
	if len(config.Blocklist) > 0 {
		if body.PreferNative != nil && *body.PreferNative {
			invalid("native_search_blocked", "clear the site blocklist before enabling native web search")
			return
		}
		config.PreferNative = false
	}
	if err := s.saveCredentialSettings(ctx, settingWebSearch, config, settingWebSearchKey, body.ApiKey); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	// Never the key itself, not even at debug level.
	slog.InfoContext(ctx, "web search settings changed",
		"enabled", config.Enabled, "prefer_native", config.PreferNative, "key_changed", body.ApiKey != nil, "actor", auth.MustUser(ctx).Email)

	config, key, err := loadWebSearchWithSecrets(ctx, s.q, s.secrets)
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toWebSearchSettings(config, key))
}

// testSearchQuery is searched when the test names nothing: recent and general,
// so a working setup always finds something.
const testSearchQuery = "latest technology news"

func (s *Server) TestWebSearch(w http.ResponseWriter, r *http.Request) {
	var body WebSearchTestRequest
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	config, key, err := loadWebSearchWithSecrets(r.Context(), s.q, s.secrets)
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	if config.PreferNative {
		httpx.Fail(w, r, httpx.NewError(http.StatusConflict, "third_party_search_inactive", "switch to third-party search before testing it"))
		return
	}
	if body.ApiKey != nil && strings.TrimSpace(*body.ApiKey) != "" {
		key = strings.TrimSpace(*body.ApiKey)
	}
	searcher := config.searcher(key)
	if searcher == nil {
		message := "No API key is stored."
		httpx.JSON(w, http.StatusOK, WebSearchTestResult{Error: &message, Results: []WebSearchTestHit{}})
		return
	}
	query := testSearchQuery
	if body.Query != nil && strings.TrimSpace(*body.Query) != "" {
		query = strings.TrimSpace(*body.Query)
	}

	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	search := tools.WebSearch{Searcher: searcher, Config: config.searchConfig()}
	started := time.Now()
	results, hits, blocked, err := search.Run(ctx, tools.Query{Text: query})
	result := WebSearchTestResult{
		LatencyMs: time.Since(started).Milliseconds(),
		Results:   make([]WebSearchTestHit, 0, len(hits)),
		Blocked:   &blocked,
	}
	if err != nil {
		var toolErr *agent.ToolError
		message := "The search failed."
		if errors.As(err, &toolErr) {
			message = toolErr.Message
		}
		result.Error = &message
		httpx.JSON(w, http.StatusOK, result)
		return
	}
	result.Ok = true
	if len(results) > 0 && results[0].Source != "" {
		result.ServedBy = &results[0].Source
	}
	for _, hit := range hits {
		result.Results = append(result.Results, WebSearchTestHit{Title: hit.Title, Url: hit.URL, Content: hit.Content})
	}
	httpx.JSON(w, http.StatusOK, result)
}

// searchStore keeps search results in the database (tools.CachedSearch), so
// every server process and every user shares them.
type searchStore struct{ q *sqlc.Queries }

func (s searchStore) GetSearch(ctx context.Context, key string) ([]byte, bool) {
	raw, err := s.q.GetSearchCache(ctx, key)
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.WarnContext(ctx, "read cached search", "error", err)
		}
		return nil, false
	}
	return raw, true
}

func (s searchStore) PutSearch(ctx context.Context, key string, results []byte, ttl time.Duration) {
	if err := s.q.PutSearchCache(ctx, sqlc.PutSearchCacheParams{
		Key: key, Results: agent.StorableJSON(results), ExpiresAt: pgtype.Timestamptz{Time: time.Now().Add(ttl), Valid: true},
	}); err != nil {
		slog.WarnContext(ctx, "cache search results", "error", err)
	}
}

// cachedSearcher is the configured search behind the shared cache, nil when
// there is none.
func (c webSearchConfig) cachedSearcher(key string, q *sqlc.Queries) tools.Searcher {
	searcher := c.searcher(key)
	if searcher == nil {
		return nil
	}
	return tools.CachedSearch{Searcher: searcher, Store: searchStore{q: q}, Backend: c.Provider}
}

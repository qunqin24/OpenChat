package api

import (
	"slices"
	"strings"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/tools"
)

// A manual choice bypasses model-name detection, never the wire protocol.
// Re-evaluate on each channel, including after a failover or a format change.
func nativeSearchOptions(channel ChannelType, format, model string) (NativeSearchTool, []NativeSearchTool) {
	wire, _ := wireForModel(channel, format, model)
	tools := []NativeSearchTool{}
	switch wire {
	case wireResponses:
		tools = append(tools, NativeSearchResponses)
		if channel == "openai" || channel == "openai-compatible" {
			tools = append(tools, NativeSearchPreview)
		}
	case wireAnthropic:
		tools = append(tools, NativeSearchClaude)
	case wireGemini:
		tools = append(tools, NativeSearchGemini)
	case wireOpenAI:
		// enable_search is a Chat Completions extension. Only assume it
		// on DashScope, but allow a compatible relay to opt in explicitly.
		tools = append(tools, NativeSearchDashScope)
	}
	if len(tools) > 0 && autoSearchSupported(channel, wire, model) {
		return tools[0], tools
	}
	return NativeSearchOff, tools
}

func resolveSearchTool(choice, automatic NativeSearchTool, compatible []NativeSearchTool) NativeSearchTool {
	if choice == NativeSearchAuto {
		return automatic
	}
	if slices.Contains(compatible, choice) {
		return choice
	}
	return NativeSearchOff
}

func autoSearchSupported(channel ChannelType, wire, model string) bool {
	id := strings.ToLower(model)
	if i := strings.LastIndexByte(id, '/'); i >= 0 {
		id = id[i+1:]
	}
	has := func(prefixes ...string) bool {
		for _, prefix := range prefixes {
			if id == prefix || strings.HasPrefix(id, prefix+"-") || strings.HasPrefix(id, prefix+".") {
				return true
			}
		}
		return false
	}
	for _, other := range []string{"image", "audio", "realtime", "embedding", "preview-tts", "computer-use", "moderation", "deep-research"} {
		if strings.Contains(id, other) {
			return false
		}
	}
	qwen := channel == "dashscope" && has("qwen-plus", "qwen-turbo", "qwen-max", "qwen3-max",
		"qwen3.5-plus", "qwen3.5-flash", "qwen3.6-plus", "qwen3.6-flash")
	switch wire {
	case wireResponses:
		return id == "chat-latest" || qwen || (!has("gpt-4.1-nano") &&
			has("gpt-4o", "gpt-4.1", "gpt-5", "gpt-6", "o3", "o4-mini", "grok-4"))
	case wireAnthropic:
		return has("claude-3-5-sonnet", "claude-3-5-haiku", "claude-3-7-sonnet",
			"claude-4", "claude-sonnet-4", "claude-opus-4", "claude-haiku-4",
			"claude-5", "claude-sonnet-5", "claude-opus-5", "claude-haiku-5", "claude-fable-5")
	case wireGemini:
		return has("gemini-2.0-flash", "gemini-2.5", "gemini-3", "gemini-flash", "gemini-pro")
	case wireOpenAI:
		return qwen
	}
	return false
}

// Hosted searches cannot be filtered after the fact. A blocklist requires
// the site service even when the selected provider supports hosted search.
func (c webSearchConfig) nativeAllowed() bool {
	return c.Enabled && c.PreferNative && len(c.Blocklist) == 0
}

func (c webSearchConfig) offerSearch(scope agent.Scope, key string, q *sqlc.Queries, search tools.SearchConfig, available []agent.Tool) []agent.Tool {
	if scope.CanUseNativeSearch && c.nativeAllowed() {
		return append([]agent.Tool{agent.NativeWebSearch{}}, available...)
	}
	if searcher := c.cachedSearcher(key, q); c.Enabled && searcher != nil {
		return append([]agent.Tool{tools.WebSearch{Searcher: searcher, Config: search}}, available...)
	}
	return available
}

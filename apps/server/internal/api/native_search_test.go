package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/llm"
)

func TestNativeSearchCapabilities(t *testing.T) {
	for _, test := range []struct {
		channel       ChannelType
		format, model string
		want          bool
	}{
		{"openai", "responses", "chat-latest", true},
		{"openai", "chat", "chat-latest", false},
		{"openai", "responses", "gpt-6-luna", true},
		{"openai", "responses", "gpt-6.1-terra", true},
		{"openai", "responses", "gpt-image-2.5-flare", false},
		{"openai", "responses", "gpt-transcribe", false},
		{"openai", "responses", "gpt-5.4", true},
		{"openai", "chat", "gpt-5.4", false},
		{"openai-compatible", "responses", "openai/gpt-4.1", true},
		{"openai", "responses", "gpt-4.1-nano", false},
		{"openai", "responses", "gpt-image-1", false},
		{"openai", "responses", "gpt-4o-audio-preview", false},
		{"xai", "responses", "grok-4-fast", true},
		{"gemini", "chat", "gemini-3-pro-preview", true},
		{"gemini", "chat", "gemini-2.5-flash-image", false},
		{"anthropic", "chat", "claude-sonnet-4-6", true},
		{"anthropic", "chat", "claude-sonnet-5-5", true},
		{"anthropic", "chat", "claude-opus-5-5", true},
		{"anthropic", "chat", "claude-haiku-5-5", true},
		{"anthropic", "chat", "anthropic/claude-fable-5-1", true},
		{"anthropic", "chat", "kimi-k3.1-pro", false},
		{"openai-compatible", "chat", "claude-sonnet-5-5", false},
		{"opencode-go", "chat", "deepseek-v4.1-flash", false},
		{"dashscope", "chat", "qwen-plus", true},
		{"openai-compatible", "chat", "qwen-plus", false},
		{"unknown", "responses", "gpt-5", false},
		{"openai", "responses", "unlisted", false},
	} {
		auto, _ := nativeSearchOptions(test.channel, test.format, test.model)
		if got := auto != NativeSearchOff; got != test.want {
			t.Errorf("%s/%s %s: got %t", test.channel, test.format, test.model, got)
		}
	}
}

const nativeResponseFrames = `data: {"type":"response.output_item.added","output_index":0,"item":{"type":"web_search_call","id":"ws_1"}}

data: {"type":"response.output_text.delta","output_index":1,"delta":"Answer"}

data: {"type":"response.output_text.annotation.added","output_index":1,"annotation":{"type":"url_citation","url":"https://example.org/fact"}}

data: {"type":"response.output_item.done","output_index":1,"item":{"type":"message","content":[{"text":"Answer","annotations":[{"type":"url_citation","url":"https://example.org/fact"},{"type":"url_citation","url":"javascript:invalid"}]}]}}

data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":11,"output_tokens":3}}}

`

func TestNativeSearchProviderStreams(t *testing.T) {
	cases := []struct{ kind, format, model, field, frames string }{
		{"openai", "responses", "gpt-5", `"type":"web_search"`, nativeResponseFrames},
		{"xai", "responses", "grok-4", `"type":"web_search"`, nativeResponseFrames},
		{"dashscope", "chat", "qwen-plus", `"enable_search":true`, `data: {"search_info":{"search_results":[{"url":"https://example.org/fact"}]},"choices":[{"index":0,"delta":{"content":"Answer"},"finish_reason":"stop"}]}

data: [DONE]

`},
		{"gemini", "chat", "gemini-3-flash-preview", `"googleSearch":{}`, `data: {"candidates":[{"content":{"parts":[{"toolCall":{"toolType":"GOOGLE_SEARCH_WEB"}},{"toolResponse":{"toolType":"GOOGLE_SEARCH_WEB"}},{"text":"Answer"}]}}]}

data: {"candidates":[{"finishReason":"STOP","groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://example.org/fact"}},{"web":{"uri":"https://example.org/fact"}}]}}]}

`},
		{"anthropic", "chat", "claude-sonnet-4-6", `"type":"web_search_20250305"`, `data: {"type":"message_start","message":{"role":"assistant","model":"claude-sonnet-4-6"}}

data: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","name":"web_search","id":"srv_1"}}

data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}

data: {"type":"content_block_stop","index":0}

data: {"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"srv_1","content":[]}}

data: {"type":"content_block_stop","index":1}

data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":"Answer"}}

data: {"type":"content_block_delta","index":2,"delta":{"type":"citations_delta","citation":{"type":"web_search_result_location","url":"https://example.org/fact"}}}

data: {"type":"content_block_stop","index":2}

data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}

data: {"type":"message_stop"}

`},
	}
	for _, test := range cases {
		t.Run(test.kind, func(t *testing.T) {
			endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				data, _ := io.ReadAll(r.Body)
				if !json.Valid(data) || !strings.Contains(string(data), test.field) || !strings.Contains(string(data), "web_fetch") {
					t.Errorf("unexpected tools: %s", data)
				}
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprint(w, test.frames)
			}))
			defer endpoint.Close()
			tool, _ := nativeSearchOptions(ChannelType(test.kind), test.format, test.model)
			client, err := clientFor(sqlc.Channel{Type: sqlc.ChannelType(test.kind), ApiFormat: test.format, BaseUrl: endpoint.URL + "/v1", ApiKey: "test"}, test.model, false, tool)
			if err != nil {
				t.Fatal(err)
			}
			var live strings.Builder
			req := llm.Request{Model: test.model, NativeWebSearch: true, Messages: []llm.Message{llm.TextMessage(llm.RoleUser, "search")}, Tools: []llm.Tool{{Name: "web_fetch", Parameters: json.RawMessage(`{"type":"object","properties":{}}`)}}}
			resp, err := client.Stream(context.Background(), req, func(e llm.Event) error {
				if e.PartKind == llm.PartToolCall {
					t.Error("server-side call reached client tool dispatch")
				}
				if e.PartKind == llm.PartText {
					live.WriteString(e.Delta)
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			if got := resp.Message.Text(); got != "Answer [1](<https://example.org/fact>)" || live.String() != got || resp.FinishReason != llm.FinishStop {
				t.Errorf("response %q live %q finish %v", got, live.String(), resp.FinishReason)
			}
		})
	}
}

// A forced choice applies to the model, but is checked against the wire of
// each request. A failover can use a different protocol for the same alias.
func TestNativeSearchToolSelection(t *testing.T) {
	for _, tc := range []struct {
		channel      ChannelType
		format       string
		choice, want NativeSearchTool
	}{
		{"openai-compatible", "responses", NativeSearchAuto, NativeSearchOff},
		{"openai-compatible", "responses", NativeSearchResponses, NativeSearchResponses},
		{"openai-compatible", "responses", NativeSearchPreview, NativeSearchPreview},
		{"openai-compatible", "chat", NativeSearchResponses, NativeSearchOff},
		{"openai-compatible", "chat", NativeSearchDashScope, NativeSearchDashScope},
		{"anthropic", "chat", NativeSearchClaude, NativeSearchClaude},
		{"anthropic", "chat", NativeSearchGemini, NativeSearchOff},
		{"gemini", "chat", NativeSearchGemini, NativeSearchGemini},
		{"gemini", "chat", NativeSearchClaude, NativeSearchOff},
		{"xai", "responses", NativeSearchPreview, NativeSearchOff},
		{"xai", "responses", NativeSearchResponses, NativeSearchResponses},
		{"unknown", "responses", NativeSearchResponses, NativeSearchOff},
	} {
		auto, tools := nativeSearchOptions(tc.channel, tc.format, "custom-alias")
		if got := resolveSearchTool(tc.choice, auto, tools); got != tc.want {
			t.Errorf("%s/%s %s: got %s want %s", tc.channel, tc.format, tc.choice, got, tc.want)
		}
	}
}

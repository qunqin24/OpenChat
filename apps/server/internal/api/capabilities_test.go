package api

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/google/uuid"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
	"github.com/qunqin24/openchat/apps/server/internal/llm"
)

type stubTool string

func (t stubTool) Definition() llm.Tool { return llm.Tool{Name: string(t)} }
func (stubTool) Replayable() bool       { return true }
func (stubTool) Execute(context.Context, json.RawMessage) (agent.ToolResult, error) {
	return agent.ToolResult{}, nil
}

func TestCollectCapabilitiesPreservesOrderAndFiltersSubagents(t *testing.T) {
	providers := []capabilityProvider{
		{name: "tasks", allowSubagent: false, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("tasks")} }},
		{name: "documents", allowSubagent: true, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("documents")} }},
		{name: "subagents", allowSubagent: false, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("subagents")} }},
		{name: "browser", allowSubagent: false, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("browser")} }},
		{name: "images", allowSubagent: false, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("images")} }},
		{name: "plugins", allowSubagent: true, tools: func(context.Context) []agent.Tool { return []agent.Tool{stubTool("plugins")} }},
	}

	names := func(tools []agent.Tool) []string {
		out := make([]string, len(tools))
		for i, tool := range tools {
			out[i] = tool.Definition().Name
		}
		return out
	}

	// Main chat keeps exact declaration order across repeated calls.
	mainCtx := agent.WithScope(context.Background(), agent.Scope{UserID: uuid.New(), ConversationID: uuid.New()})
	wantMain := []string{"tasks", "documents", "subagents", "browser", "images", "plugins"}
	for range 5 {
		if got := names(collectCapabilities(mainCtx, providers)); !reflect.DeepEqual(got, wantMain) {
			t.Fatalf("main capabilities = %v, want %v", got, wantMain)
		}
	}

	// Sub-agent receives only explicitly subagent-allowed capabilities, in order.
	parentID := uuid.New()
	subCtx := agent.WithScope(context.Background(), agent.Scope{UserID: uuid.New(), ConversationID: uuid.New(), Parent: &parentID})
	wantSub := []string{"documents", "plugins"}
	if got := names(collectCapabilities(subCtx, providers)); !reflect.DeepEqual(got, wantSub) {
		t.Fatalf("subagent capabilities = %v, want %v", got, wantSub)
	}
}

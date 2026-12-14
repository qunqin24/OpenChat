package api

import (
	"context"

	"github.com/qunqin24/openchat/apps/server/internal/agent"
)

// capabilityProvider registers one domain's server-side tools in a fixed order.
// Order is explicit (a slice, never a map) so tool declarations stay byte-for-byte
// stable across requests, preserving Prompt Cache prefixes and Anthropic
// thinking-block prefix bindings.
type capabilityProvider struct {
	name          string
	allowSubagent bool
	tools         func(ctx context.Context) []agent.Tool
}

func (s *Server) serverCapabilities() []capabilityProvider {
	return []capabilityProvider{
		{name: "tasks", allowSubagent: false, tools: s.TaskTools},
		{name: "documents", allowSubagent: true, tools: s.DocumentTools},
		{name: "subagents", allowSubagent: false, tools: s.SubagentTools},
		{name: "browser", allowSubagent: false, tools: s.BrowserTools},
		{name: "images", allowSubagent: false, tools: s.ImageTools},
		{name: "plugins", allowSubagent: true, tools: s.PluginTools},
	}
}

// ServerTools collects server-side tools offered to a run in deterministic
// capability order, filtering to subagent-allowed capabilities when running
// inside a sub-agent.
func (s *Server) ServerTools(ctx context.Context) []agent.Tool {
	return collectCapabilities(ctx, s.serverCapabilities())
}

func collectCapabilities(ctx context.Context, providers []capabilityProvider) []agent.Tool {
	subagent := false
	if scope, ok := agent.ScopeFrom(ctx); ok && scope.Subagent() {
		subagent = true
	}
	var out []agent.Tool
	for _, cap := range providers {
		if subagent && !cap.allowSubagent {
			continue
		}
		out = append(out, cap.tools(ctx)...)
	}
	return out
}

package agent

import (
	"testing"

	"github.com/qunqin24/openchat/apps/server/internal/llm"
)

func TestNativeSearchRejection(t *testing.T) {
	for _, example := range []struct {
		err  llm.Error
		want bool
	}{
		{llm.Error{Kind: llm.ErrorProvider, Message: "Unsupported tool: web_search"}, true},
		{llm.Error{Kind: llm.ErrorProvider, Message: "Tool use with function calling is unsupported"}, true},
		{llm.Error{Kind: llm.ErrorProvider, Message: "invalid tools[0].parameters"}, false},
		{llm.Error{Kind: llm.ErrorProvider, Message: "web_search safety rejection"}, false},
		{llm.Error{Kind: llm.ErrorAuth, Message: "web_search"}, false},
		{llm.Error{Kind: llm.ErrorRateLimit, Message: "web_search"}, false},
		{llm.Error{Kind: llm.ErrorProvider, Message: "web_search", Retryable: true}, false},
	} {
		if nativeSearchRejected(&example.err) != example.want {
			t.Errorf("%v", &example.err)
		}
	}
}

package providers

import (
	"strings"
	"testing"
)

func TestWebSourcesKeepOnlySafeNewLinks(t *testing.T) {
	var sources WebSources
	for _, url := range []string{"javascript:alert(1)", "https://test.example/>)[x](<file://abc", "//example.org", "https://user:pass@test.example", "https://test.example/trailing\n", "https://test.example/" + strings.Repeat("x", 4096)} {
		sources.Add(url)
	}
	if got := sources.Links(); got != "" {
		t.Fatalf("unsafe links %q", got)
	}
	sources.Add("https://example.org/a(b)")
	sources.Add("https://example.org/a(b)")
	if got := sources.Links(); got != " [1](<https://example.org/a(b)>)" {
		t.Fatalf("links %q", got)
	}
	sources.Add("https://example.org/a(b)")
	sources.Add("http://example.org/")
	if got := sources.Links(); got != " [2](<http://example.org/>)" || sources.Links() != "" {
		t.Fatalf("repeated links %q", got)
	}
}

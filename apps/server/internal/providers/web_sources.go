package providers

import (
	"net/url"
	"strconv"
	"strings"
)

// WebSources turns provider annotations into bounded Markdown links shared
// by the live stream and saved transcript. Never render provider-supplied
// HTML, load a preview, or use a title as markup.
type WebSources struct {
	urls    []string
	bytes   int
	written int
}

func (s *WebSources) Add(raw string) {
	if len(s.urls) >= 32 || len(raw) > 4096 || s.bytes+len(raw) > 16384 || strings.ContainsAny(raw, "<>\\ \t\r\n") {
		return
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" {
		return
	}
	for _, old := range s.urls {
		if old == raw {
			return
		}
	}
	s.bytes += len(raw)
	s.urls = append(s.urls, raw)
}

// Links returns only citations not already emitted, in provider order.
func (s *WebSources) Links() string {
	var b strings.Builder
	for s.written < len(s.urls) {
		raw := s.urls[s.written]
		s.written++
		b.WriteString(" [" + strconv.Itoa(s.written) + "](<" + raw + ">)")
	}
	return b.String()
}

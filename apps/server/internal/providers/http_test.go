package providers_test

import (
	"net/http"
	"testing"

	"github.com/qunqin24/openchat/apps/server/internal/providers"
)

func TestPooledHTTPClients(t *testing.T) {
	chat1 := providers.ChatHTTPClient()
	chat2 := providers.ChatHTTPClient()
	if chat1 != chat2 || chat1.Transport != chat2.Transport {
		t.Fatalf("ChatHTTPClient must reuse the same client and transport across calls")
	}

	trans := providers.TranscriptionHTTPClient()
	img := providers.ImageHTTPClient()
	if chat1.Transport == trans.Transport || chat1.Transport == img.Transport || trans.Transport == img.Transport {
		t.Fatalf("chat, transcription, and image tiers must keep distinct transports for their header timeouts")
	}

	check := func(name string, c *http.Client, want any) {
		t.Helper()
		tr, ok := c.Transport.(*http.Transport)
		if !ok {
			t.Fatalf("%s transport is %T, want *http.Transport", name, c.Transport)
		}
		if tr.ResponseHeaderTimeout != want {
			t.Fatalf("%s ResponseHeaderTimeout = %v, want %v", name, tr.ResponseHeaderTimeout, want)
		}
		if tr.MaxIdleConnsPerHost < 16 {
			t.Fatalf("%s MaxIdleConnsPerHost = %d, want >= 16", name, tr.MaxIdleConnsPerHost)
		}
	}
	check("chat", chat1, providers.ChatHeaderTimeout)
	check("transcription", trans, providers.TranscriptionHeaderTimeout)
	check("image", img, providers.ImageHeaderTimeout)
}

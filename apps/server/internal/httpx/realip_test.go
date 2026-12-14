package httpx

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRealIP(t *testing.T) {
	defaults := []string{"127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7"}

	run := func(trusted []string, remoteAddr string, headers map[string]string) (gotAddr string, fromProxy bool) {
		h := RealIP(trusted)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotAddr = r.RemoteAddr
			fromProxy = FromTrustedProxy(r)
		}))
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.RemoteAddr = remoteAddr
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		h.ServeHTTP(httptest.NewRecorder(), req)
		return gotAddr, fromProxy
	}

	t.Run("ignores spoofed headers from untrusted public peer", func(t *testing.T) {
		addr, fromProxy := run(defaults, "198.51.100.7:54321", map[string]string{
			"True-Client-IP":  "1.1.1.1",
			"X-Real-IP":       "2.2.2.2",
			"X-Forwarded-For": "3.3.3.3",
		})
		if fromProxy {
			t.Fatal("public peer should not be marked as trusted proxy")
		}
		if addr != "198.51.100.7:54321" {
			t.Fatalf("RemoteAddr = %q, want socket peer preserved", addr)
		}
	})

	t.Run("uses X-Real-IP from trusted proxy and ignores True-Client-IP", func(t *testing.T) {
		addr, fromProxy := run(defaults, "172.18.0.2:41234", map[string]string{
			"True-Client-IP":  "9.9.9.9",
			"X-Real-IP":       "203.0.113.9",
			"X-Forwarded-For": "8.8.8.8, 203.0.113.9",
		})
		if !fromProxy {
			t.Fatal("private proxy peer should be marked trusted")
		}
		if addr != "203.0.113.9" {
			t.Fatalf("RemoteAddr = %q, want 203.0.113.9", addr)
		}
	})

	t.Run("picks rightmost untrusted address from X-Forwarded-For", func(t *testing.T) {
		addr, _ := run(defaults, "10.0.0.2:40000", map[string]string{
			"True-Client-IP":  "9.9.9.9",
			"X-Forwarded-For": "1.1.1.1, 203.0.113.42, 10.0.0.1",
		})
		if addr != "203.0.113.42" {
			t.Fatalf("RemoteAddr = %q, want 203.0.113.42", addr)
		}
	})

	t.Run("empty allowlist trusts no proxy headers", func(t *testing.T) {
		addr, fromProxy := run(nil, "127.0.0.1:12345", map[string]string{
			"X-Real-IP":       "203.0.113.9",
			"X-Forwarded-For": "203.0.113.9",
		})
		if fromProxy {
			t.Fatal("empty allowlist must not mark loopback as trusted")
		}
		if addr != "127.0.0.1:12345" {
			t.Fatalf("RemoteAddr = %q, want 127.0.0.1:12345", addr)
		}
	})
}

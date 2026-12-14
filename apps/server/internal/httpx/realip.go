package httpx

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

type trustedProxyKey struct{}

// FromTrustedProxy reports whether the request arrived through a proxy matched
// by RealIP's trusted-proxy allowlist.
func FromTrustedProxy(r *http.Request) bool {
	v, _ := r.Context().Value(trustedProxyKey{}).(bool)
	return v
}

// RealIP replaces r.RemoteAddr with the visitor's IP only when the immediate
// TCP peer belongs to one of the trusted proxy CIDRs/IPs. Direct requests from
// untrusted peers keep their socket RemoteAddr so forged forwarded headers
// cannot bypass per-IP rate limits.
//
// Unlike chi/middleware.RealIP, True-Client-IP is never honored because common
// reverse proxies (Nginx, Traefik, ALB) pass it through untouched. Among
// trusted proxies, X-Real-IP (set from the connection by deploy/Caddyfile) is
// checked first; otherwise X-Forwarded-For is walked right-to-left, skipping
// trusted proxies, to pick the rightmost untrusted client address.
func RealIP(trusted []string) func(http.Handler) http.Handler {
	prefixes := parsePrefixes(trusted)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			peer, ok := parseAddr(r.RemoteAddr)
			if !ok || !inPrefixes(peer, prefixes) {
				next.ServeHTTP(w, r)
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), trustedProxyKey{}, true))
			if client, ok := forwardedClientIP(r, prefixes); ok {
				r.RemoteAddr = client.String()
			}
			next.ServeHTTP(w, r)
		})
	}
}

func parsePrefixes(raw []string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(raw))
	for _, entry := range raw {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if p, err := netip.ParsePrefix(entry); err == nil {
			out = append(out, p)
			continue
		}
		if a, err := netip.ParseAddr(entry); err == nil {
			a = a.Unmap()
			out = append(out, netip.PrefixFrom(a, a.BitLen()))
		}
	}
	return out
}

func parseAddr(raw string) (netip.Addr, bool) {
	host := strings.TrimSpace(raw)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	a, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}, false
	}
	return a.Unmap(), true
}

func inPrefixes(addr netip.Addr, prefixes []netip.Prefix) bool {
	for _, p := range prefixes {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

func forwardedClientIP(r *http.Request, trusted []netip.Prefix) (netip.Addr, bool) {
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		if a, ok := parseAddr(xri); ok {
			return a, true
		}
	}
	xff := r.Header.Get("X-Forwarded-For")
	if xff == "" {
		return netip.Addr{}, false
	}
	parts := strings.Split(xff, ",")
	var fallback netip.Addr
	hasFallback := false
	for i := len(parts) - 1; i >= 0; i-- {
		a, ok := parseAddr(parts[i])
		if !ok {
			continue
		}
		if !hasFallback {
			fallback, hasFallback = a, true
		}
		if !inPrefixes(a, trusted) {
			return a, true
		}
	}
	return fallback, hasFallback
}

// Package config loads runtime configuration from the environment.
package config

import (
	"fmt"
	"os"
	"strings"
	"time"
)

type Config struct {
	Env     string
	Version string

	HTTPAddr        string
	ShutdownTimeout time.Duration
	CORSOrigins     []string
	// PublicURL, when set (PUBLIC_URL), pins the site's external origin for
	// server-constructed callback URLs (OAuth redirect_uri) instead of deriving
	// it from request headers.
	PublicURL string
	// TrustedProxies lists the proxy CIDRs/IPs whose forwarded IP headers
	// (X-Real-IP / X-Forwarded-For) are honored. Defaults to loopback and
	// private RFC1918/ULA ranges so Docker/Caddy/Nginx deployments work out of
	// the box while direct internet clients cannot spoof their IP. Set
	// TRUSTED_PROXIES=none to trust no proxy headers.
	TrustedProxies []string

	DatabaseURL string

	// LogFile, when set, gets a copy of the log as JSON lines, started over
	// at LogFileMB megabytes with LogFileKeep earlier files kept. The Docker
	// image sets it to a file on the data volume, which outlives the container.
	LogFile     string
	LogFileMB   int
	LogFileKeep int
}

// buildVersion is the version this binary was built as, written in at build
// time (the image: -ldflags "-X .../config.buildVersion=1.2.3", from the tag);
// "dev" otherwise. Deliberately not an environment variable: it once was
// (APP_VERSION, set in the image), and panels that upgrade a container by
// recreating it - 1Panel, Portainer - carry the old container's environment
// over, the old image's APP_VERSION with it, so an upgraded server went on
// reporting the version it had replaced.
var buildVersion = "dev"

// Load reads configuration from the environment. Everything has a default that
// is safe for local development, so it cannot fail.
func Load() *Config {
	return &Config{
		Env:             env("APP_ENV", "development"),
		Version:         buildVersion,
		HTTPAddr:        env("HTTP_ADDR", ":8080"),
		ShutdownTimeout: envDuration("SHUTDOWN_TIMEOUT", 15*time.Second),
		CORSOrigins:     envList("CORS_ORIGINS", []string{"http://localhost:5173"}),
		PublicURL:       strings.TrimRight(strings.TrimSpace(os.Getenv("PUBLIC_URL")), "/"),
		TrustedProxies:  envTrustedProxies(),
		DatabaseURL:     env("DATABASE_URL", "postgres://openchat:openchat@localhost:5432/openchat?sslmode=disable"),
		LogFile:         env("LOG_FILE", ""),
		LogFileMB:       envInt("LOG_FILE_MAX_MB", 20),
		LogFileKeep:     envInt("LOG_FILE_KEEP", 5),
	}
}

func (c *Config) IsProduction() bool { return c.Env == "production" }

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	v, ok := os.LookupEnv(key)
	if !ok || v == "" {
		return fallback
	}
	var n int
	if _, err := fmt.Sscan(v, &n); err != nil || n < 1 {
		return fallback
	}
	return n
}

func envDuration(key string, fallback time.Duration) time.Duration {
	v, ok := os.LookupEnv(key)
	if !ok || v == "" {
		return fallback
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return fallback
	}
	return d
}

func envList(key string, fallback []string) []string {
	v, ok := os.LookupEnv(key)
	if !ok || v == "" {
		return fallback
	}
	var out []string
	for _, part := range strings.Split(v, ",") {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	if len(out) == 0 {
		return fallback
	}
	return out
}

var defaultTrustedProxies = []string{
	"127.0.0.0/8",
	"::1/128",
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"fc00::/7",
}

func envTrustedProxies() []string {
	v, ok := os.LookupEnv("TRUSTED_PROXIES")
	if !ok || strings.TrimSpace(v) == "" {
		return append([]string(nil), defaultTrustedProxies...)
	}
	if strings.EqualFold(strings.TrimSpace(v), "none") {
		return nil
	}
	return envList("TRUSTED_PROXIES", nil)
}

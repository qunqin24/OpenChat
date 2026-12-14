package db

import "testing"

func TestPoolConfigMaxConns(t *testing.T) {
	base := "postgres://openchat:openchat@localhost:5432/openchat?sslmode=disable"

	t.Run("default", func(t *testing.T) {
		t.Setenv("DB_MAX_CONNS", "")
		cfg, err := poolConfig(base)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.MaxConns != defaultMaxConns {
			t.Fatalf("MaxConns = %d, want %d", cfg.MaxConns, defaultMaxConns)
		}
	})

	t.Run("env override", func(t *testing.T) {
		t.Setenv("DB_MAX_CONNS", "16")
		cfg, err := poolConfig(base)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.MaxConns != 16 {
			t.Fatalf("MaxConns = %d, want 16", cfg.MaxConns)
		}
	})

	t.Run("url param takes precedence", func(t *testing.T) {
		t.Setenv("DB_MAX_CONNS", "16")
		cfg, err := poolConfig(base + "&pool_max_conns=40")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.MaxConns != 40 {
			t.Fatalf("MaxConns = %d, want 40", cfg.MaxConns)
		}
	})
}

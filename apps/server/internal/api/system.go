package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/qunqin24/openchat/apps/server/internal/auth"
	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/httpx"
	"github.com/qunqin24/openchat/apps/server/internal/logging"
	"github.com/qunqin24/openchat/apps/server/internal/memory"
	"github.com/qunqin24/openchat/apps/server/internal/skills"
)

// settingDebugLogging is the app_settings key holding the log-level switch.
const settingDebugLogging = "debug_logging"

// LoadSettings applies the stored settings to the running process. Called once
// at boot, so a switch left on survives the restart it was flipped before.
func (s *Server) LoadSettings(ctx context.Context) {
	on, err := s.boolSetting(ctx, settingDebugLogging)
	if err != nil {
		// A missing or unreadable setting is not worth refusing to start over;
		// the default is the quiet one.
		slog.WarnContext(ctx, "read debug_logging setting", "error", err)
		return
	}
	logging.SetDebug(on)
	if on {
		slog.InfoContext(ctx, "debug logging is on", "source", "app_settings")
	}
}

func (s *Server) boolSetting(ctx context.Context, key string) (bool, error) {
	return boolSetting(ctx, s.q, key)
}

func boolSetting(ctx context.Context, q *sqlc.Queries, key string) (bool, error) {
	return boolSettingOr(ctx, q, key, false)
}

// boolSettingOr is a switch that has not been set to what it should be: a
// feature that is on until an administrator turns it off.
func boolSettingOr(ctx context.Context, q *sqlc.Queries, key string, unset bool) (bool, error) {
	raw, err := q.GetSetting(ctx, key)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return unset, nil
		}
		return unset, err
	}
	var value bool
	if err := json.Unmarshal(raw, &value); err != nil {
		return false, err
	}
	return value, nil
}

func (s *Server) GetSystemSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := s.systemSettings(r.Context())
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, settings)
}

// settingBag holds a batch of app_settings rows fetched in a single query.
type settingBag map[string][]byte

func loadSettingBag(ctx context.Context, q *sqlc.Queries, keys ...string) (settingBag, error) {
	rows, err := q.GetSettings(ctx, keys)
	if err != nil {
		return nil, err
	}
	bag := make(settingBag, len(rows))
	for _, row := range rows {
		bag[row.Key] = row.Value
	}
	return bag, nil
}

func (b settingBag) boolOr(key string, unset bool) (bool, error) {
	raw, ok := b[key]
	if !ok {
		return unset, nil
	}
	var value bool
	if err := json.Unmarshal(raw, &value); err != nil {
		return false, err
	}
	return value, nil
}

func (b settingBag) intOr(key string, unset int) (int, error) {
	raw, ok := b[key]
	if !ok {
		return unset, nil
	}
	var value int
	if err := json.Unmarshal(raw, &value); err != nil {
		return unset, err
	}
	return value, nil
}

func (b settingBag) stringVal(key string) (string, error) {
	raw, ok := b[key]
	if !ok {
		return "", nil
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", err
	}
	return value, nil
}

var systemSettingKeys = []string{
	settingGenerativeUI,
	settingAskUser,
	settingCompressContext,
	memory.SettingEnabled,
	memory.SettingChatHistory,
	skills.SettingEnabled,
	skills.SettingPersonal,
	settingDeepResearch,
	settingResearchMonthly,
	settingAvatarUploads,
	settingScheduledTasks,
	settingRequestTraces,
	settingTaskModel,
	settingMaxRuns,
	settingAllowRegistration,
	settingRegistrationApproval,
	settingDeletedRetentionDays,
	settingUnsentUploadHours,
	settingOrphanFileHours,
	settingAuditLogRetentionDays,
}

func (s *Server) systemSettings(ctx context.Context) (SystemSettings, error) {
	// Read the live level rather than the column: they agree, and if they ever
	// disagree the one that matters is the one actually filtering log lines.
	settings := SystemSettings{DebugLogging: logging.Debug()}
	bag, err := loadSettingBag(ctx, s.q, systemSettingKeys...)
	if err != nil {
		return settings, err
	}
	if settings.GenerativeUi, err = bag.boolOr(settingGenerativeUI, false); err != nil {
		return settings, err
	}
	if settings.AskUser, err = bag.boolOr(settingAskUser, true); err != nil {
		return settings, err
	}
	if settings.CompressContext, err = bag.boolOr(settingCompressContext, true); err != nil {
		return settings, err
	}
	if settings.Memory, err = bag.boolOr(memory.SettingEnabled, true); err != nil {
		return settings, err
	}
	if settings.ChatHistory, err = bag.boolOr(memory.SettingChatHistory, true); err != nil {
		return settings, err
	}
	if settings.Skills, err = bag.boolOr(skills.SettingEnabled, true); err != nil {
		return settings, err
	}
	if settings.PersonalSkills, err = bag.boolOr(skills.SettingPersonal, true); err != nil {
		return settings, err
	}
	if settings.DeepResearch, err = bag.boolOr(settingDeepResearch, true); err != nil {
		return settings, err
	}
	if settings.DeepResearchMonthly, err = bag.intOr(settingResearchMonthly, defaultResearchMonthly); err != nil {
		return settings, err
	}
	if settings.AvatarUploads, err = bag.boolOr(settingAvatarUploads, false); err != nil {
		return settings, err
	}
	if settings.ScheduledTasks, err = bag.boolOr(settingScheduledTasks, true); err != nil {
		return settings, err
	}
	if settings.RequestTraces, err = bag.boolOr(settingRequestTraces, false); err != nil {
		return settings, err
	}
	if settings.TaskModel, err = bag.stringVal(settingTaskModel); err != nil {
		return settings, err
	}
	if settings.MaxConcurrentRuns, err = bag.intOr(settingMaxRuns, defaultMaxRuns); err != nil {
		return settings, err
	}
	if settings.AllowRegistration, err = bag.boolOr(settingAllowRegistration, true); err != nil {
		return settings, err
	}
	if settings.RegistrationApproval, err = bag.boolOr(settingRegistrationApproval, true); err != nil {
		return settings, err
	}
	keep := retentionFromBag(ctx, bag)
	settings.DeletedRetentionDays = int(keep.deleted / (24 * time.Hour))
	settings.UnsentUploadHours = int(keep.unsentUploads / time.Hour)
	settings.OrphanFileHours = int(keep.orphanFiles / time.Hour)
	settings.AuditLogRetentionDays = int(keep.auditLogs / (24 * time.Hour))
	return settings, nil
}

func (s *Server) UpdateSystemSettings(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body UpdateSystemSettingsRequest
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.Fail(w, r, err)
		return
	}

	// Validate everything before writing so a bad field never leaves partial updates.
	if err := validRunLimit(body.MaxConcurrentRuns); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	if err := validResearchLimit(body.DeepResearchMonthly); err != nil {
		httpx.Fail(w, r, err)
		return
	}

	periods := []struct {
		value    *int
		key      string
		min, max int
	}{
		{body.DeletedRetentionDays, settingDeletedRetentionDays, minRetentionDays, maxRetentionDays},
		{body.UnsentUploadHours, settingUnsentUploadHours, minCleanupHours, maxCleanupHours},
		{body.OrphanFileHours, settingOrphanFileHours, minCleanupHours, maxCleanupHours},
		{body.AuditLogRetentionDays, settingAuditLogRetentionDays, 0, maxRetentionDays},
	}
	for _, p := range periods {
		if p.value != nil && (*p.value < p.min || *p.value > p.max) {
			httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, "invalid_retention",
				fmt.Sprintf("%s must be between %d and %d", p.key, p.min, p.max)))
			return
		}
	}

	var taskModel *string
	if body.TaskModel != nil {
		task := strings.TrimSpace(*body.TaskModel)
		// Only a model something can answer with; empty is each
		// conversation's own, and always available.
		if task != "" {
			// Whether it can be answered with, not whether it has money left:
			// at its cap the titles fall back to the conversation's model, and
			// the operator may be topping the cap up next.
			if _, _, err := s.pickChannel(ctx, task, asker{staff: true, admin: true, ignoreCap: true}); err != nil {
				httpx.Fail(w, r, err)
				return
			}
		}
		taskModel = &task
	}

	type pendingWrite struct {
		key   string
		value []byte
		log   string
		field string
		shown any
	}
	var writes []pendingWrite
	addWrite := func(key string, raw any, logMsg, field string, shown any) {
		b, _ := json.Marshal(raw)
		writes = append(writes, pendingWrite{key: key, value: b, log: logMsg, field: field, shown: shown})
	}

	for _, p := range periods {
		if p.value != nil {
			addWrite(p.key, *p.value, "cleanup period changed", "value", *p.value)
		}
	}
	for _, b := range []struct {
		key   string
		value *bool
		log   string
	}{
		{settingDebugLogging, body.DebugLogging, "debug logging changed"},
		{settingGenerativeUI, body.GenerativeUi, "generative ui changed"},
		{settingAskUser, body.AskUser, "ask_user changed"},
		{settingCompressContext, body.CompressContext, "context compression changed"},
		{settingAvatarUploads, body.AvatarUploads, "avatar uploads changed"},
		{settingRequestTraces, body.RequestTraces, "request traces changed"},
		{settingScheduledTasks, body.ScheduledTasks, "scheduled tasks changed"},
		{memory.SettingEnabled, body.Memory, "memory changed"},
	} {
		if b.value != nil {
			addWrite(b.key, *b.value, b.log, "enabled", *b.value)
		}
	}
	for _, g := range []struct {
		key   string
		value any
		log   string
	}{
		{settingAllowRegistration, body.AllowRegistration, "allow registration changed"},
		{settingRegistrationApproval, body.RegistrationApproval, "registration approval changed"},
		{settingMaxRuns, body.MaxConcurrentRuns, "concurrent run limit changed"},
		{memory.SettingChatHistory, body.ChatHistory, "chat history changed"},
		{skills.SettingEnabled, body.Skills, "skills changed"},
		{skills.SettingPersonal, body.PersonalSkills, "personal skills changed"},
		{settingDeepResearch, body.DeepResearch, "deep research changed"},
		{settingResearchMonthly, body.DeepResearchMonthly, "deep research monthly limit changed"},
	} {
		switch v := g.value.(type) {
		case *bool:
			if v != nil {
				addWrite(g.key, *v, g.log, "value", *v)
			}
		case *int:
			if v != nil {
				addWrite(g.key, *v, g.log, "value", *v)
			}
		}
	}
	if taskModel != nil {
		addWrite(settingTaskModel, *taskModel, "task model changed", "model", *taskModel)
	}

	if len(writes) > 0 {
		err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
			q := s.q.WithTx(tx)
			for _, w := range writes {
				if err := q.SetSetting(ctx, sqlc.SetSettingParams{Key: w.key, Value: w.value}); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			httpx.Fail(w, r, err)
			return
		}
		// Apply live log-level switch only after persistence commits.
		if body.DebugLogging != nil {
			logging.SetDebug(*body.DebugLogging)
		}
		actor := auth.MustUser(ctx).Email
		for _, wr := range writes {
			if wr.log == "cleanup period changed" {
				slog.InfoContext(ctx, wr.log, "setting", wr.key, wr.field, wr.shown, "actor", actor)
			} else {
				slog.InfoContext(ctx, wr.log, wr.field, wr.shown, "actor", actor)
			}
		}
	}

	settings, err := s.systemSettings(ctx)
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, settings)
}

// settingGenerativeUI turns interfaces in answers on: with it, every request's
// system prompt teaches how to write one (internal/genui). Off by default — it costs a few
// thousand prompt tokens on every request whether or not a reply uses it.
const settingGenerativeUI = "generative_ui"

// settingAskUser offers models the ask_user tool. On unless an administrator
// has turned it off: it costs a short tool definition per request and nothing
// when a model has no question to ask.
const settingAskUser = "ask_user"

// settingAvatarUploads lets people upload a picture of their own. Off unless
// an administrator turns it on; without one, the first letter of the name is
// shown, and a picture already set can still be removed.
const settingAvatarUploads = "avatar_uploads"

func stringSetting(ctx context.Context, q *sqlc.Queries, key string) (string, error) {
	raw, err := q.GetSetting(ctx, key)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil
		}
		return "", err
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", err
	}
	return value, nil
}

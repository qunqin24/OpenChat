package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
)

const (
	// taskCheckEvery is how often due tasks are looked for: a task runs within
	// this of its time.
	taskCheckEvery = 30 * time.Second
	// taskBatch is how many due tasks one pass takes; the rest wait a pass.
	taskBatch = 20
	// taskMissedAfter is how late a repeating task's turn may be and still
	// run. Later - the server was down, or the switch off - it is skipped for
	// the next one rather than run at a time nobody asked for. A one-off runs
	// however late: it is the only turn it has.
	taskMissedAfter = time.Hour
	// taskDispatchLease is how long a claimed pending dispatch stays reserved
	// for the worker that claimed it before another pass may recover it.
	taskDispatchLease = 30 * time.Second
)

// StartTaskScheduler starts due tasks, in the background until ctx ends.
//
// Safe with several servers on one database: a pass takes its tasks with FOR
// UPDATE SKIP LOCKED, moves each one's next time on, and records a durable
// pending row in scheduled_task_dispatches in the same transaction. If the
// process stops before starting the run, the next pass recovers the pending
// dispatch once its lease expires; if the user deletes or pauses the task in
// between, the pending dispatch is cancelled without creating a run.
func (s *Server) StartTaskScheduler(ctx context.Context) {
	s.bg.goLoop(ctx, "task scheduler", func(ctx context.Context) {
		ticker := time.NewTicker(taskCheckEvery)
		defer ticker.Stop()
		for {
			s.RunDueTasks(ctx, time.Now())
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}

// RunDueTasks is one pass of the scheduler: recovers any interrupted pending
// dispatches whose lease expired, then claims and starts every task due at now.
func (s *Server) RunDueTasks(ctx context.Context, now time.Time) {
	on, err := s.tasksOn(ctx)
	if err != nil {
		slog.WarnContext(ctx, "read scheduled tasks setting", "error", err)
		return
	}
	if !on {
		return
	}
	s.drainPendingDispatches(ctx, now)
	for {
		due, err := s.claimDueTasks(ctx, now)
		if err != nil {
			slog.WarnContext(ctx, "claim due tasks", "error", err)
			return
		}
		for _, task := range due {
			s.runDueTask(ctx, task)
		}
		if len(due) < taskBatch {
			return
		}
	}
}

// drainPendingDispatches recovers pending dispatches left behind by an
// interrupted process once their lease expires.
func (s *Server) drainPendingDispatches(ctx context.Context, now time.Time) {
	for {
		rows, err := s.q.ClaimPendingTaskDispatches(ctx, sqlc.ClaimPendingTaskDispatchesParams{
			Now:        timestamptz(now, true),
			LeaseUntil: timestamptz(now.Add(taskDispatchLease), true),
			RowLimit:   taskBatch,
		})
		if err != nil {
			slog.WarnContext(ctx, "claim pending task dispatches", "error", err)
			return
		}
		for _, row := range rows {
			task := row.ScheduledTask
			if task.Kind != "once" && now.Sub(row.ScheduledFor.Time) > taskMissedAfter {
				missed := "missed"
				s.finishUnstartedTask(ctx, task, &missed, false)
				continue
			}
			s.runDueTask(ctx, task)
		}
		if len(rows) < taskBatch {
			return
		}
	}
}

// claimDueTasks takes the tasks due at now, moves each on to its next time,
// and records a durable pending dispatch for each turn that should run. A
// repeating task's turn missed by too long is only moved on, and marked missed.
func (s *Server) claimDueTasks(ctx context.Context, now time.Time) ([]sqlc.ScheduledTask, error) {
	var run []sqlc.ScheduledTask
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		due, err := q.ClaimDueTasks(ctx, sqlc.ClaimDueTasksParams{Now: timestamptz(now, true), RowLimit: taskBatch})
		if err != nil {
			return err
		}
		for _, task := range due {
			// From now, not from the turn being taken: a task that was due
			// several times over while nothing ran runs once, not once for each.
			next, ok := specOfRow(task).Next(now)
			missed := task.Kind != "once" && now.Sub(task.NextRunAt.Time) > taskMissedAfter
			if !missed {
				id, err := q.CreateTaskDispatch(ctx, sqlc.CreateTaskDispatchParams{
					TaskID: task.ID, ScheduledFor: task.NextRunAt,
					LeaseUntil: timestamptz(now.Add(taskDispatchLease), true),
				})
				if err != nil && !errors.Is(err, pgx.ErrNoRows) {
					return err
				}
				if err == nil {
					task.PendingDispatchID = &id
					run = append(run, task)
				}
			}
			if err := q.AdvanceTask(ctx, sqlc.AdvanceTaskParams{
				ID: task.ID, NextRunAt: timestamptz(next, ok),
				PendingDispatchID: task.PendingDispatchID, Missed: missed,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	return run, err
}

// runDueTask starts one task's run, and records why when it cannot.
func (s *Server) runDueTask(ctx context.Context, task sqlc.ScheduledTask) {
	log := slog.With("task_id", task.ID, "user_id", task.UserID, "conversation_id", task.ConversationID)
	user, err := s.q.GetUser(ctx, task.UserID)
	if err == nil && (user.DisabledAt.Valid || user.Pending) {
		err = errAccountUnavailable
	}
	if err == nil {
		_, err = s.startTaskRun(ctx, user, task, true)
	}
	if err == nil {
		log.InfoContext(ctx, "scheduled task started")
		return
	}
	if errors.Is(err, errTaskCancelled) {
		s.finishUnstartedTask(ctx, task, nil, false)
		log.InfoContext(ctx, "scheduled task dispatch cancelled")
		return
	}
	code := taskErrorCode(err)
	if code == "failed" {
		log.WarnContext(ctx, "scheduled task did not start", "error", err)
	} else {
		log.InfoContext(ctx, "scheduled task did not start", "reason", code)
	}
	// Never pause a revised task or overwrite a newer turn's status.
	s.finishUnstartedTask(ctx, task, &code, isContentBlocked(err))
}

// One statement settles both the claimed turn and the task. An expired
// worker cannot write through an edit or a successful concurrent dispatch.
func (s *Server) finishUnstartedTask(ctx context.Context, task sqlc.ScheduledTask, code *string, pause bool) {
	if task.PendingDispatchID == nil {
		return
	}
	if err := s.q.FinishUnstartedTask(ctx, sqlc.FinishUnstartedTaskParams{
		TaskID: task.ID, DispatchID: *task.PendingDispatchID, Reason: code, Pause: pause,
	}); err != nil {
		slog.WarnContext(ctx, "settle scheduled task dispatch", "task_id", task.ID, "error", err)
	}
}

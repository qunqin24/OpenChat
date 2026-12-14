package api

import (
	"context"
	"errors"
	"math"
	"math/big"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qunqin24/openchat/apps/server/internal/db/sqlc"
	"github.com/qunqin24/openchat/apps/server/internal/usage"
)

// Money held back for requests in flight against a spending cap.
//
// The ledger row of a request is written when the request ends, so the sum a
// cap is checked against leaves out everything that is still out. Left at that,
// every request that starts before the first one ends is checked against the
// same spend and all of them pass - and one account can have many going (a
// run per conversation), and a script many more. A request to a capped model
// therefore holds back what it is expected to cost for as long as it is out,
// and is let go only if the spend so far, what is held for the others and its
// own expected cost together stay under the cap.
//
// What is held is the *input* cost: the request's estimated input tokens
// (llm.EstimateInput, widened) at the model's catalogue input price. That is
// the part known before the request is made and the part a large context
// spends whether or not the answer is ever read. The output is not held: it is
// unknown, and the concurrency limit (runs per account, per address) is what
// bounds how many answers can be growing at once. The cached part is held at
// the full input price, so a request on a warm cache is held for more than it
// will cost - the safe side.
//
// The holds are in this process's memory. That is a decision, not an
// oversight: it needs no table and no cleanup, cannot leave a stale row
// behind, and is exact for a single server, which is how this is deployed.
// With several servers on one database each sees only its own holds and the
// overshoot is bounded by the requests in flight on the others; the
// concurrency limit, which is in the database, still holds across them. A hold
// that was never released (it always is: the meter releases it when its row is
// written, and callers defer the release) expires after holdTTL.
type SpendReserver struct {
	g capacityGuard

	// mu guards only the models map lookup; each model has its own lock so a
	// slow ledger check for model A never blocks reservations or releases for B.
	mu     sync.Mutex
	models map[string]*modelHolds
}

type modelHolds struct {
	// mu is held over the whole of a reservation for this model, the database
	// read included: the read must see every row written before the holds it
	// adds to were given back, and give-backs wait for the same model's lock.
	mu   sync.Mutex
	held map[uint64]hold
	next uint64
}

type hold struct {
	micros int64
	at     time.Time
}

// holdTTL is how long a hold can stand. No request takes this long; it only
// keeps a bug from leaving a model held for good.
const holdTTL = time.Hour

// NewSpendReserver holds money back against the caps in pool's database.
func NewSpendReserver(pool *pgxpool.Pool) *SpendReserver {
	return &SpendReserver{g: newCapacityGuard(sqlc.New(pool)), models: map[string]*modelHolds{}}
}

func (r *SpendReserver) bucket(modelID string) *modelHolds {
	r.mu.Lock()
	defer r.mu.Unlock()
	b := r.models[modelID]
	if b == nil {
		b = &modelHolds{held: map[uint64]hold{}}
		r.models[modelID] = b
	}
	return b
}

var _ usage.Reserver = (*SpendReserver)(nil)

// Reserve implements usage.Reserver.
func (r *SpendReserver) Reserve(ctx context.Context, call usage.Call) (func(), error) {
	nothing := func() {}
	if call.ModelID == "" {
		return nothing, nil
	}
	row, err := r.g.q.GetModelOverride(ctx, call.ModelID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nothing, nil
	}
	if err != nil {
		return nil, err
	}
	rule, capped := capacityOf(row)
	if !capped {
		return nothing, nil
	}

	// What the request is expected to cost: nothing to hold for a model with
	// no input price, whose requests carry no cost for the cap to count.
	prices, err := r.g.q.UsagePricing(ctx, sqlc.UsagePricingParams{ChannelID: call.ChannelID, ModelID: call.ModelID})
	if err != nil {
		return nil, err
	}
	micros := int64(0)
	if prices.InputPrice.Valid {
		// USD per million tokens is micro-dollars per token.
		micros = int64(math.Ceil(float64(call.InputEstimate) * numberOf(prices.InputPrice)))
	}
	// A picture's cost is almost all output and known in advance, so an image
	// request holds its pictures too: at the operator's price per picture,
	// which is what it is billed at, or else at the expected tokens each.
	if call.Kind == usage.KindImage && call.Images > 0 {
		switch {
		case prices.ImagePrice.Valid:
			micros = int64(math.Ceil(float64(call.Images) * numberOf(prices.ImagePrice) * 1_000_000))
		case prices.OutputPrice.Valid:
			micros += int64(math.Ceil(float64(call.Images*call.ImageTokens) * numberOf(prices.OutputPrice)))
		}
	}
	// A recording is held at the operator's price per minute, which is what it
	// is billed at; without one there is nothing to hold but the tokens.
	if call.Kind == usage.KindTranscription && call.AudioSeconds > 0 && prices.AudioPrice.Valid {
		micros = int64(math.Ceil(call.AudioSeconds / 60 * numberOf(prices.AudioPrice) * 1_000_000))
	}
	if micros <= 0 {
		return nothing, nil
	}

	admin, err := r.g.isAdmin(ctx, call.UserID)
	if err != nil {
		return nil, err
	}

	b := r.bucket(call.ModelID)
	b.mu.Lock()
	defer b.mu.Unlock()
	now := r.g.now()
	others := b.sum(now)
	// The cap holds for this requester unless it exempts them; their request is
	// held either way, because their spend counts against everyone else's.
	if rule.appliesTo(admin) {
		reached, err := r.g.q.ModelWouldReach(ctx, sqlc.ModelWouldReachParams{
			ModelID:  call.ModelID,
			Since:    pgtype.Timestamptz{Time: derefTime(rule.windowStart(now)), Valid: rule.windowStart(now) != nil},
			Held:     microsNumeric(others + micros),
			Capacity: rule.limit,
		})
		if err != nil {
			return nil, err
		}
		if reached {
			return nil, usage.ErrCapacity
		}
	}

	b.next++
	id := b.next
	b.held[id] = hold{micros: micros, at: now}
	var once sync.Once
	return func() {
		once.Do(func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			delete(b.held, id)
		})
	}, nil
}

// sum is what is held for this model, dropping holds past their time.
// Caller holds b.mu.
func (b *modelHolds) sum(now time.Time) int64 {
	var total int64
	for id, h := range b.held {
		if now.Sub(h.at) > holdTTL {
			delete(b.held, id)
			continue
		}
		total += h.micros
	}
	return total
}

// Held is what is held for a model in micro-dollars, for tests and the log.
func (r *SpendReserver) Held(modelID string) int64 {
	r.mu.Lock()
	b := r.models[modelID]
	r.mu.Unlock()
	if b == nil {
		return 0
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.sum(r.g.now())
}

// microsNumeric is a whole number of millionths of a dollar as a numeric.
func microsNumeric(micros int64) pgtype.Numeric {
	return pgtype.Numeric{Int: big.NewInt(micros), Exp: -capacityMicros, Valid: true}
}

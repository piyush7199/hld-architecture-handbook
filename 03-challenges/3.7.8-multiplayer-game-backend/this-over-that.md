# Design decisions — Multiplayer Game Backend

## Table of Contents

1. [Authority](#authority)
2. [Transport](#transport)
3. [Tick and send rates](#tick-and-send-rates)
4. [Regional ownership](#regional-ownership)
5. [Ranking](#ranking)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Authority

Keep movement and outcomes on the server. Validate input against the current state and assigned connection.

**Alternative.** A peer host can reduce hosting cost for casual play but changes trust and recovery assumptions.

**Decision test.** Replay contradictory client positions. Only accepted inputs should influence the authoritative timeline.

---

## Transport

Use a managed real-time transport or paced datagrams for replaceable state. Carry critical commands over a reliable ordered path.

**Alternative.** A single reliable stream is simpler when updates are infrequent and the cost of waiting for old data is low.

**Decision test.** Inject loss and compare stale-state age with reliable command completion.

---

## Tick and send rates

Simulate at 60 Hz and send snapshots at 10 Hz in this example. Keep control acknowledgments independent when their deadline is shorter.

**Alternative.** Higher send rates reduce sampling delay but increase bandwidth and encoding cost.

**Decision test.** Measure client input to authoritative confirmation separately from network round-trip time.

---

## Regional ownership

Assign one match to one owner with an epoch. Move only through an explicit state handoff or restart policy.

**Alternative.** Replicating every tick across distant regions can exceed the simulation budget.

**Decision test.** Disconnect the owner and verify an old result cannot overwrite a newer generation.

---

## Ranking

Derive leaderboard updates from immutable match results with per-player deduplication.

**Alternative.** Writing ratings directly from clients trusts an unverified outcome and complicates correction.

**Decision test.** Replay an entire season into a fresh ranking and compare final ratings under the same match order.

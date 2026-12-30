# Quick Overview: Multiplayer Game Backend

## Interview drill

**How much work fits in a 60 Hz simulation tick?**

About 16.67 ms including scheduling and state updates. A 10 Hz snapshot stream emits once per six ticks and has a separate delivery budget.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

One regional server owns a match. Clients send sequenced inputs and predict local movement. The server validates actions, simulates the world and sends authoritative corrections.

## Architecture Flow

1. Match parties by regional latency and skill, widening the skill range as the queue ages.
2. Advance the simulation at 60 Hz. Every six ticks, send each player a filtered snapshot with the input acknowledgment and baseline.
3. Reconcile by applying server state and replaying newer inputs. Request a full snapshot if a delta references a missing baseline.
4. Persist results once per match. Apply rating updates idempotently and read leaderboards in descending score order.

## Critical Design Decisions

Use replaceable datagrams for movement and reliable delivery for results. Measure correction distance, packet loss and tick overruns. Server validation reduces opportunities for invalid moves, but cannot prevent all cheating.

## Numbers to Remember

- 1M full matches × 100 players = 100M concurrent players in this scenario.
- 10 snapshots/s × 100M recipients × 100 bytes per filtered snapshot = 100 GB/s before overhead.
- A regional RTT below 100 ms still leaves snapshot waiting and rendering delay. Measure end-to-end latency separately.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Live Chat System](../3.3.1-live-chat-system/)** — WebSocket patterns for real-time
- **[Redis Deep Dive](../../02-components/2.1-databases/2.1.11-redis-deep-dive.md)** — Sorted sets for leaderboards
- **[Real-Time Communication](../../02-components/2.0-communication/2.0.3-real-time-communication.md)** — WebSocket, UDP comparison

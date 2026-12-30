# Design decisions — Distributed Task Queue

## Table of Contents

1. [State authority](#state-authority)
2. [Lease duration](#lease-duration)
3. [Priority policy](#priority-policy)
4. [Retry or quarantine](#retry-or-quarantine)
5. [Effect ownership](#effect-ownership)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## State authority

A sharded transactional store can commit task state and ready, due and lease indexes atomically within one shard.

**Alternative.** An external fast index can reduce read cost if a durable outbox and repair process cover missed updates.

**Decision test.** Crash between each state and index operation. Look for accepted work that becomes unreachable.

---

## Lease duration

Use renewable leases for tasks with variable duration and reliable progress signals.

**Alternative.** Fixed leases simplify short bounded work but delay recovery if set too high.

**Decision test.** Compare premature expirations with time to recover a dead worker.

---

## Priority policy

Weighted turns bound starvation for eligible lanes on each active shard.

**Alternative.** Strict priority may be required for critical work but offers no lower-lane wait guarantee.

**Decision test.** Keep the highest lane saturated and measure the oldest low-priority task.

---

## Retry or quarantine

Retry transient failures with a capped randomized delay and an attempt budget.

**Alternative.** Send permanent input errors to dead letters immediately for inspection.

**Decision test.** Track retry traffic, failure reasons and repeated dead-letter submissions.

---

## Effect ownership

Prefer an endpoint that durably remembers the result of a business operation.

**Alternative.** For local writes, use a unique effect record in the same transaction as the mutation. For an ambiguous remote outcome, reconcile before retrying.

**Decision test.** Stop the worker immediately after a successful effect and check the downstream record count.

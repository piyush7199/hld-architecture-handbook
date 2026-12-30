# Architecture — Distributed Task Queue

## Table of Contents

1. [Task lifecycle](#task-lifecycle)
2. [Lease recovery](#lease-recovery)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Task lifecycle

Each shard commits state and its queue indexes together. A worker receives a claim only after that transition is durable.

```mermaid
flowchart TD
    N0["Producer"] --> N1["Shard leader"] --> N2["Replicated task state"] --> N3["Ready lanes"] --> N4["Lease transaction"] --> N5["Worker"] --> N6["Effect service"]
    N2 --> N7["Due index"] --> N8["Promoter"] --> N3
    N5 --> N1
```

---

## Lease recovery

Expiration makes an attempt eligible for recovery. Retain the task until it reaches a terminal state.

```mermaid
flowchart LR
    N0["Lease transaction"] --> N1["Expiry index"] --> N2["Reaper"] --> N3["Retry policy"] --> N4["Due time index"]
    N3 --> N5["Dead letter queue"]
    N6["Heartbeat"] --> N1
```

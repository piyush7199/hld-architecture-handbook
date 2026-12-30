# Request and recovery sequences — Distributed Task Queue

## Table of Contents

1. [Lost enqueue response](#lost-enqueue-response)
2. [Crash after effect](#crash-after-effect)
3. [Late completion](#late-completion)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Lost enqueue response

Reject a reused key with a different payload. Retain the mapping through the producer retry horizon.

```mermaid
sequenceDiagram
    autonumber
    Producer->>Queue: Submit K and payload
    Queue->>Shard: Commit task and key K
    Producer->>Queue: Retry K
    Queue->>Shard: Look up K
    Queue->>Producer: Return original task ID
```

---

## Crash after effect

A queue transaction cannot atomically cover a remote HTTP call. The endpoint must recognize the stable business key.

```mermaid
sequenceDiagram
    autonumber
    WorkerA->>Endpoint: Apply effect K
    Endpoint->>WorkerA: Success
    Reaper->>Queue: Recover expired lease
    WorkerB->>Queue: Claim next attempt
    WorkerB->>Endpoint: Apply effect K
    Endpoint->>WorkerB: Return stored result
    WorkerB->>Queue: Acknowledge current epoch
```

---

## Late completion

An old acknowledgment must leave the current lease and its expiry entry untouched.

```mermaid
sequenceDiagram
    autonumber
    WorkerA->>Queue: Claim epoch 7
    Reaper->>Queue: Recover expired epoch 7
    WorkerB->>Queue: Claim epoch 8
    WorkerA->>Queue: Acknowledge epoch 7
    Queue->>WorkerA: Stale claim
```

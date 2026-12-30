# Request and recovery sequences — Multiplayer Game Backend

## Table of Contents

1. [Client prediction](#client-prediction)
2. [Reordered input](#reordered-input)
3. [Missing base](#missing-base)
4. [Reconnect race](#reconnect-race)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Client prediction

Client prediction reduces perceived delay. The authoritative snapshot resolves disagreement.

```mermaid
sequenceDiagram
    autonumber
    Player->>Client: Request movement
    Client->>Client: Apply predicted input 52
    Client->>Server: Submit input 52
    Server->>Server: Validate and simulate
    Server->>Client: Snapshot acknowledging 52
    Client->>Client: Restore baseline and replay later inputs
```

---

## Reordered input

Bound waiting for gaps. Late actions beyond the allowed simulation window are dropped under a documented policy.

```mermaid
sequenceDiagram
    autonumber
    Client->>Server: Input 44 arrives early
    Server->>Server: Buffer within the reorder window
    Client->>Server: Input 43 arrives
    Server->>Server: Apply 43 and 44 once
    Client->>Server: Repeat input 43
    Server->>Client: Acknowledge through 44
```

---

## Missing base

Discard the unusable delta. Limit concurrent baseline refreshes after widespread loss.

```mermaid
sequenceDiagram
    autonumber
    Server->>Client: Delta relative to baseline 90
    Client->>Client: Baseline missing
    Client->>Server: Request full state
    Server->>Client: Complete snapshot 97
    Client->>Server: Acknowledge 97
```

---

## Reconnect race

An old connection must never regain control merely because its final packet arrived late.

```mermaid
sequenceDiagram
    autonumber
    Device->>Directory: Resolve match
    Device->>Owner: Reconnect with new ticket
    Owner->>Owner: Advance session generation
    Owner->>Device: Full snapshot
    OldSocket->>Owner: Late movement from old generation
    Owner->>Owner: Reject stale input
```

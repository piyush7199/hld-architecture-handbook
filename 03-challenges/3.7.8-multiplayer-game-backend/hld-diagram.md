# Architecture — Multiplayer Game Backend

## Table of Contents

1. [Regional placement](#regional-placement)
2. [Interest management](#interest-management)
3. [Result processing](#result-processing)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Regional placement

Keep a party together and select a region all members can reach. Reserve capacity before issuing connection tickets.

```mermaid
flowchart LR
    N0["Party"] --> N1["Regional lobby"] --> N2["Matchmaker"] --> N3["Capacity allocator"] --> N4["Match server"]
    N2 --> N5["Skill buckets"]
```

---

## Interest management

Avoid sending the entire world to every player. Include relevant global events even when their origin is far away.

```mermaid
flowchart LR
    N0["World state"] --> N1["Spatial cells"] --> N2["Nearby entities"] --> N3["Per player delta"] --> N4["Packet budget"]
    N0 --> N5["Global events"] --> N4
```

---

## Result processing

Persist one result per match. Derive rankings asynchronously and track the last applied season revision.

```mermaid
flowchart LR
    N0["Final state"] --> N1["Result ledger"] --> N2["Outbox"] --> N3["Rating projection"]
    N2 --> N4["Leaderboard"]
    N2 --> N5["Analytics"]
```

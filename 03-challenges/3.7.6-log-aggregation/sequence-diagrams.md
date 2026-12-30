# Request and recovery sequences — Log Aggregation System

## Table of Contents

1. [Partial bulk rejection](#partial-bulk-rejection)
2. [Index outage](#index-outage)
3. [Archive replay](#archive-replay)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Partial bulk rejection

Use deterministic document IDs. A successful later item cannot hide a gap in the committed prefix.

```mermaid
sequenceDiagram
    autonumber
    Consumer->>Search: Write events 41 through 43
    Search->>Consumer: 41 and 43 accepted, 42 busy
    Consumer->>Broker: Commit next offset 42
    Consumer->>Search: Retry 42 and replay 43
    Search->>Consumer: Both IDs present
    Consumer->>Broker: Commit next offset 44
```

---

## Index outage

Watch oldest unindexed age against broker retention. Reserve recovery throughput in advance.

```mermaid
sequenceDiagram
    autonumber
    Indexer->>Search: Submit batch
    Search->>Indexer: Temporarily unavailable
    Indexer->>Indexer: Back off and retain checkpoint
    Archive->>Broker: Read independent partition
    Archive->>Objects: Commit archive batch
```

---

## Archive replay

Isolate replay from live alerting so old errors never trigger new production incidents.

```mermaid
sequenceDiagram
    autonumber
    Operator->>Replay: Choose tenant and time range
    Replay->>Objects: Verify manifest and checksums
    Replay->>Policy: Reapply current field rules
    Replay->>TemporaryIndex: Bulk upsert by event ID
    Replay->>Operator: Coverage and expiry time
```

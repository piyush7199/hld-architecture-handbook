# Request and recovery sequences — IoT Data Ingestion System

## Table of Contents

1. [Two acknowledgments](#two-acknowledgments)
2. [Lost receipt](#lost-receipt)
3. [Reboot during outage](#reboot-during-outage)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Two acknowledgments

A protocol acknowledgment alone leaves a gap if the broker fails before forwarding. The application receipt closes this gap for devices with durable journals.

```mermaid
sequenceDiagram
    autonumber
    Device->>Broker: Publish reading 42
    Broker->>Device: MQTT PUBACK
    Broker->>Log: Append with stable ID
    Log->>Broker: Replicated offset
    Broker->>Device: Application receipt 42
```

---

## Lost receipt

The same reading can have two log offsets. Use its sampling identity for deduplication.

```mermaid
sequenceDiagram
    autonumber
    Device->>Broker: Replay reading 42
    Broker->>Log: Append replay
    Log->>Writer: Deliver both copies
    Writer->>Store: Insert by unique reading ID
    Store->>Writer: One row persisted
    Writer->>Log: Commit contiguous offset
```

---

## Reboot during outage

Preserve the original epoch when flushing old records. The current boot epoch only applies to new samples.

```mermaid
sequenceDiagram
    autonumber
    Device->>Journal: Save epoch A sequence 12
    Device->>Journal: Start epoch B sequence 1
    Journal->>Broker: Replay A12 then B1
    Broker->>Log: Append both
```

# Architecture — IoT Data Ingestion System

## Table of Contents

1. [Telemetry path](#telemetry-path)
2. [Late events](#late-events)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Telemetry path

A broker manages live sessions. A replicated log lets each consumer recover at its own pace.

```mermaid
flowchart LR
    N0["Device"] --> N1["Regional broker"] --> N2["Durable log"] --> N3["Window processor"] --> N4["Alert outbox"]
    N2 --> N5["Time series writer"] --> N6["Hot store"]
    N2 --> N7["Archive"]
```

---

## Late events

A bad clock can move a watermark too far forward. Quarantine outliers and give legitimate late data a correction path.

```mermaid
flowchart LR
    N0["Reading"] --> N1["Clock check"] --> N2["Event time window"] --> N3["Aggregate"] --> N4["Alert outbox"]
    N1 --> N5["Quarantine"]
    N2 --> N6["Corrections"]
```

# Quick Overview: IoT Data Ingestion System

## Core Concept

IoT systems have unique challenges: 100M devices with unreliable connectivity, sparse but continuous data streams, and the need for real-time alerting. MQTT (persistent connections, lightweight protocol) + Kafka (buffer for reconnect storms) + TimescaleDB (time-series storage) = the standard stack.

**Key insight:** Device reconnect storms (all devices reconnecting simultaneously after an outage) require Kafka as a shock absorber between the protocol layer and storage.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Total devices | 100 million |
| Active concurrently | 10 million |
| Messages/second (avg) | 33,000 |
| Peak burst | 500,000/second |
| Storage/day | 285GB raw (~30GB compressed) |
| Alert latency | < 10 seconds |

---

## Pipeline

```
Devices → MQTT Broker Cluster (10M persistent connections)
              ↓
         Kafka (buffer + backpressure)
              ↓
         Flink stream processor:
           validate → deduplicate → enrich → aggregate
           ↓                   ↓                ↓
       TimescaleDB         ClickHouse        Alert Service
       (raw, 7d hot)       (analytics, 30d)  (threshold + anomaly)
              ↓
         S3 Parquet (1-year cold archive)
```

---

## Key Component Choices

**MQTT over HTTP:**
- HTTP: new TCP+TLS connection per message = 100ms+ overhead each
- MQTT: persistent TCP connection, ~20-50 bytes per message
- 10M devices × persistent connection = MQTT cluster (HiveMQ/EMQ X)

**TimescaleDB over InfluxDB:**
- TimescaleDB = PostgreSQL extension → SQL, JOINs, familiar tooling
- InfluxDB = custom query language (Flux) → learning curve
- Same time-series performance, but SQL ecosystem wins for most teams

**Kafka for buffering:**
- Device reconnect storm: 1M devices reconnect simultaneously → 1M msgs/sec spike
- TimescaleDB write limit: ~100K rows/sec per node
- Without Kafka: overflow, dropped messages
- With Kafka: absorbs spike, consumers process at sustainable rate

---

## MQTT QoS Levels (Know for Interviews)

| QoS | Guarantee | Overhead | Use When |
|---|---|---|---|
| 0 (at most once) | May lose messages | Minimal | Temperature, non-critical |
| 1 (at least once) | May duplicate | Low | Most telemetry |
| 2 (exactly once) | Exactly once | 4-way handshake | Financial, medical |

**Recommendation:** QoS 1 for most IoT with deduplication at Kafka layer.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ HTTP per message | 100ms+ per connection overhead at 33K msg/sec | MQTT persistent connection |
| ❌ Direct device → database | No buffer, reconnect storms destroy DB | Kafka between MQTT and storage |
| ❌ Store raw at high frequency long-term | Storage cost explodes | Aggregate: raw 7d, 1-min rollup 30d, 1h rollup 1yr |
| ❌ One MQTT topic for all devices | No partitioning, single consumer | Topic-per-device or partition-per-region |
| ❌ No offline buffering on device | Messages lost when disconnected | Device stores locally, sends on reconnect |
| ❌ Alert on every threshold breach | Alert storm after outage | Alert cooldown (5-minute default) |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Memory per MQTT connection | 1-10KB |
| Total MQTT connection memory | 10M × 5KB = 50GB |
| MQTT heartbeat interval | 60 seconds |
| TimescaleDB compression ratio | 10-20× on time-series |
| ClickHouse aggregation speedup | 100-1000× vs row-based |
| Alert cooldown default | 5 minutes |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Time Series Databases](../../02-components/2.1-databases/2.1.17-time-series-databases-deep-dive.md)** — InfluxDB, TimescaleDB deep dive
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Buffer architecture
- **[Distributed Monitoring System](../3.4.3-monitoring-system/)** — Related monitoring challenge

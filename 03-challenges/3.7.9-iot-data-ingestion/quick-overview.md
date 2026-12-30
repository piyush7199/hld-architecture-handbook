# Quick Overview: IoT Data Ingestion System

## Interview drill

**How much raw payload do ten million devices send at 100 bytes every five minutes?**

Each device sends 288 readings/day. Across the fleet that is 2.88 billion readings or 288 GB/day before headers, indexes and replicas.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

Assign each reading a tenant, device, boot epoch and sequence number at sampling time. Preserve that identity when replaying after a disconnect.

## Pipeline

1. Authenticate the device and check topic permissions. Keep critical readings in the device journal until a replicated log append is confirmed.
2. Consume independently for recent telemetry, archive files and event-time alerts. Deduplicate each sink across replays.
3. Correct history for late readings and check freshness before paging. Track gaps and the oldest buffered reading.

## MQTT Delivery Levels

| QoS | Scope |
|---|---|
| 0 | At most once |
| 1 | At least once, so expect duplicates |
| 2 | Exactly once on the MQTT hop. Downstream writes still need idempotency. |

## Numbers to Remember

100M enrolled devices include 10M active senders. One reading per 300 seconds gives about 33,333 readings/s on average. Budget 288 GB/day or 2.016 TB/week at 100 bytes each before overhead. Test a separate 500,000/s reconnect burst and measure sustained drain capacity.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Time Series Databases](../../02-components/2.1-databases/2.1.17-time-series-databases-deep-dive.md)** — InfluxDB, TimescaleDB deep dive
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Buffer architecture
- **[Distributed Monitoring System](../3.4.3-monitoring-system/)** — Related monitoring challenge

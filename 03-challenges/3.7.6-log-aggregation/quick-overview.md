# Quick Overview: Log Aggregation System

## Interview drill

**What happens during a ten-minute indexing pause at one million 1 kB events/s?**

The buffer grows by 600 GB of raw payload. At 1.5 million events/s of recovery capacity with arrivals continuing, catch-up takes another 20 minutes.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

Sanitize events before disk or broker writes. Give each event a stable ID and use a replicated log for replay. Normalize and validate the stream, then run search, archive and alerts as independent consumers.

## Pipeline Summary

Acknowledge the agent after durable append. Each consumer advances its own checkpoint only through successful writes. Expose freshness alongside query results so an indexing backlog is visible.

## Storage Tier Strategy

| Tier | Storage | Age | Query Method | Cost |
|---|---|---|---|---|
| Hot | Elasticsearch SSD | 0-7 days | Full-text, field filter | High |
| Warm | ClickHouse or S3+Parquet | 7-30 days | SQL aggregations | Medium |
| Cold | S3 Glacier | 30d-1yr | Restore on demand | Low |

The archive receives a copy from day one. Verify coverage before expiring online data and budget separate time for restores.

## Critical Design Decisions

- Search messages using an inverted index. Benchmark columnar storage for wide time ranges and a small set of fields.
- Reuse event IDs across retries and check partial bulk errors before checkpointing.
- Report stale alert inputs as missing data. A silent stream cannot establish recovery.

## Numbers to Remember

At a sustained 1M events/s and 1 kB/event, raw input is 86.4 TB/day. With assumed 5:1 compression, budget 17.28 TB/day, 120.96 TB for seven days before indexing, and 6.31 PB for a full archive year before replication.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Elasticsearch Deep Dive](../../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md)** — Storage internals
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Buffer architecture
- **[Distributed Monitoring System Challenge](../3.4.3-monitoring-system/)** — Related challenge

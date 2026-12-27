# Quick Overview: Log Aggregation System

## Core Concept

Collect logs from thousands of services → buffer in Kafka → normalize in stream processor → store in tiered storage (hot Elasticsearch, warm ClickHouse, cold S3). Engineers search hot logs instantly, aggregate warm logs via SQL.

**Key insight:** Kafka as a buffer is non-negotiable at this scale. Direct agent → Elasticsearch would overwhelm the index on traffic spikes.

---

## Pipeline Summary

```
Services → Filebeat agent → Kafka (1M events/sec buffer)
                                ↓
                     Flink/Logstash (parse + enrich + redact PII)
                     ┌──────────┬────────────┬──────────────┐
                     ▼          ▼            ▼              ▼
              Elasticsearch  ClickHouse   S3 Parquet     Prometheus
              (hot, 7d)      (warm, 30d)  (cold, 1yr)    (metrics)
              Full-text      SQL aggreg   Compliance     Dashboards
```

---

## Storage Tier Strategy

| Tier | Storage | Age | Query Method | Cost |
|---|---|---|---|---|
| Hot | Elasticsearch SSD | 0-7 days | Full-text, field filter | High |
| Warm | ClickHouse or S3+Parquet | 7-30 days | SQL aggregations | Medium |
| Cold | S3 Glacier | 30d-1yr | Restore on demand | Low |

**Index Lifecycle Management (ILM):** Automatically moves indices between tiers based on age. No manual intervention.

---

## Critical Design Decisions

**Kafka buffer (not direct to Elasticsearch):**
Elasticsearch can sustain ~100K writes/sec continuously but can't absorb 1M burst. Kafka absorbs spikes, provides replay, decouples producers from storage.

**Elasticsearch for hot, ClickHouse for warm:**
Engineers search `message` field containing "NullPointerException" → needs inverted index → Elasticsearch. Analytics ("error rate by service last 30 days") → ClickHouse columnar aggregation is 10-50× faster than Elasticsearch aggregations on large time ranges.

**PII redaction before storage:**
Legal requirement. Redact in stream processor (not at source, not at query time). Store the redacted version. Irreversible by design.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Direct agent → Elasticsearch | Traffic spikes overwhelm index | Kafka buffer between agents and storage |
| ❌ Store raw PII in logs | GDPR/compliance violation | Redact in stream processor before storage |
| ❌ One index per service | 10K indices × overhead = resource exhaustion | Index per time period (daily/hourly), route by tag |
| ❌ No log level filtering | INFO logs cost as much as ERROR logs to store | Store only WARN+ in Elasticsearch, all levels in S3 |
| ❌ Unlimited retention in hot tier | Elasticsearch storage costs explode | ILM: auto-move old data to cheaper tiers |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Ingestion rate | 1M events/sec |
| Compression ratio | 5:1 (text compresses well) |
| Hot tier retention | 7 days |
| Elasticsearch index refresh | 1 second |
| Kafka consumer lag acceptable | < 60 seconds |
| Alert evaluation interval | 1 minute |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Elasticsearch Deep Dive](../../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md)** — Storage internals
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Buffer architecture
- **[Distributed Monitoring System Challenge](../3.4.3-monitoring-system/)** — Related challenge

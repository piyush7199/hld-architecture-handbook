# 3.7.6 Design a Log Aggregation System (ELK-Scale)

[← Previous — 3.7.5 E-commerce Checkout](../3.7.5-ecommerce-checkout/README.md) · [Challenges](../README.md) · [Next — 3.7.7 API Gateway →](../3.7.7-api-gateway/README.md)

> 📚 **Note on Implementation Details**
> The guide covers the architecture and trade-offs. The pseudocode shows how the design handles individual operations.

## 📊 Visual Diagrams & Resources

- [Quick overview](./quick-overview.md) for interview practice
- [High-level design diagrams](./hld-diagram.md) for component boundaries and data flow
- [Sequence diagrams](./sequence-diagrams.md) for request and failure paths
- [Design decisions](./this-over-that.md) for alternatives and trade-offs
- [Pseudocode](./pseudocode.md) for implementation details

---

## 1. Problem Statement

Design a centralized log aggregation system for a microservices architecture with 10,000 services generating 100TB of logs per day. Engineers should be able to search logs, create dashboards, and set up alerts in near real-time.

### Design review

**What must hold** — Acknowledged log batches need a recoverable position, and search lag must remain visible.

**Trace one operation.** Redact at collection, append batches to a durable buffer and checkpoint each sink only after accepted writes.

**Trade-off.** Independent consumers isolate hot search from archive latency but need separate replay positions and retention alarms.

| Failure to simulate | Evidence of recovery |
|---|---|
| Pause indexing while archive ingestion continues, then restart from the prior checkpoint. | Search catches up without duplicating event IDs. Compare source and sink counts, lag and oldest buffered event. |

Related component — [ELK Stack & Logging](../../02-components/2.4-security-observability/2.4.5-elk-stack-logging-deep-dive.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Collect logs from thousands of services and servers
- Near real-time search across structured and unstructured logs
- Dashboards and visualizations
- Alerting: notify when log patterns match alert rules
- Log retention: hot for 7 days, warm through day 30, archive for one year
- Structured logging: JSON logs indexed as fields; unstructured: full-text

### Non-Functional Requirements
- **Ingestion:** 1 million log events/second peak
- **Storage:** 86.4 TB/day raw if peak traffic is sustained
- **Query latency:** < 5 seconds for recent (< 24h), < 30 seconds for warm queries. Archived data requires a separate restore
- **Availability:** Degrade gracefully (logs should still be collected even if search is slow)

### Capacity Estimation

```
1M events/s × 1 kB × 86,400 s/day = 86.4 TB/day raw
At 5:1 compression = 17.28 TB/day
Hot, ages 0–7 days = 120.96 TB compressed, ~242 TB at 2× index expansion
Warm, ages 7–30 days = 23 × 17.28 = 397.44 TB compressed
Archive copy from ingestion through day 365 = ~6.31 PB compressed
10,000 engineers × 20 queries/day = ~2.3 queries/s on average
```

Use decimal units. Budget separately for replicas, intermediate files, replay retention and bursts of incident queries.

## 3. High-Level Architecture

```text
Service → allowlisted logger → agent spool → replicated Kafka log
                                               ↓
                                     normalize and validate
                                               ↓
                                      clean event stream
                                    ↙         ↓         ↘
                         search index     archive      alert evaluator
                                           ↓
                                  warm query tables
```

Give search, archive and alerting independent positions on the clean stream. When search falls behind, expose the newest searchable event time and keep the archive consumer moving.

---

## 4. Data Model

### Log Event Schema

```json
{
  "timestamp": "2024-12-15T10:30:00.123Z",
  "service": "payment-service",
  "version": "2.3.1",
  "environment": "production",
  "region": "us-east-1",
  "host": "prod-payment-07",
  "level": "ERROR",
  "message": "Payment authorization failed: insufficient funds",
  "trace_id": "abc123def456",
  "span_id": "987654321",
  "event_id": "prod-payment-07:boot-17:239",
  "request_id": "req-xyz789",
  "duration_ms": 234,
  "error_code": "INSUFFICIENT_FUNDS",
  "http_status": 402,
  "metadata": {
    "card_type": "VISA",
    "amount_cents": 10000,
    "currency": "USD"
  }
}
```

### Elasticsearch Index Mapping

```json
{
  "mappings": {
    "properties": {
      "timestamp": {"type": "date"},
      "event_id": {"type": "keyword"},
      "service": {"type": "keyword"},
      "level": {"type": "keyword"},
      "message": {"type": "text", "analyzer": "standard"},
      "trace_id": {"type": "keyword"},
      "duration_ms": {"type": "integer"},
      "http_status": {"type": "integer"},
      "error_code": {"type": "keyword"}
    }
  }
}
```

**keyword vs text:**
- `service`, `level`, `error_code`: exact match only → `keyword`
- `message`: full-text search needed → `text` with analyzer

---

## 5. Component Design

### Log Shipping (Edge)

Remove sensitive values before writing files or buffering on disk. Allowlist fields, sanitize free text and drop unsafe records with a reason counter. Follow the [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) when choosing fields.

Attach a stable event ID before retrying. Keep a bounded spool of sanitized batches and advance its checkpoint only after a durable broker acknowledgment. Track oldest spooled age and dropped records by class. Define which producers must block if their spool fills.

### Normalization and delivery

Validate the schema, check redaction again and enrich from service metadata. Checkpoint a partition only through its last contiguous successful write. For a partial bulk failure, retry the failed subset and use stable document IDs in the same time partition on replay. Use deterministic batch manifests for archive files.

### Tiered Storage

| Tier | Storage | Age | Access | Cost |
|---|---|---|---|---|
| Hot | Elasticsearch | 0-7 days | Real-time search | High |
| Warm | ClickHouse or Parquet on S3 | 7-30 days | SQL query (<30s) | Medium |
| Cold | S3 Glacier | 30d-1year | Restore on demand | Low |

Write archive files continuously and verify manifests before deleting hot data. Build warm tables from verified files. Split cross-tier queries at a stored time boundary to avoid double counting. Older searches become restore jobs with a separate completion estimate.

## 6. Alerting System

**Alert types:**
- **Threshold:** Error rate > 5% in last 5 minutes for `payment-service`
- **Anomaly:** Error count 3× higher than same time last week
- **Pattern:** Log matching specific pattern (e.g., "out of memory")

**Alert evaluation:**
```
Every minute:
  Evaluate deduplicated event windows per service and rule.
  For stale input, report missing data and preserve active incidents.
  Fire after consecutive breaches above the minimum sample count.
  Resolve after consecutive healthy evaluations.
  Deduplicate notifications by incident and transition.
```

## 7. Design Trade-offs

A replayable buffer buys recovery time at the cost of replicated storage. A ten-minute indexing pause at peak creates a 600 GB raw backlog. At 1.5M events/s of recovery throughput, 0.5M events/s goes toward old records, so recovery takes 20 more minutes. Size retention for outages and recovery with margin.

Benchmark representative searches. An inverted index suits message searches such as `NullPointerException`. Columnar tables can read just service, timestamp and status for long-range error summaries.

## 8. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Agent | Filebeat (lightweight) | Simplicity vs. processing capability of Fluentd |
| Buffer | Kafka | Durability vs. added latency/complexity |
| Hot storage | Elasticsearch | Full-text search vs. query cost |
| Warm storage | ClickHouse | Analytics speed vs. full-text capability |
| Indexing | Near-real-time indexing | Refresh latency vs. batch efficiency |
| Tiering | Verified exports and expiry | Cost optimization vs. complexity |

---

[← Previous — 3.7.5 E-commerce Checkout](../3.7.5-ecommerce-checkout/README.md) · [Challenges](../README.md) · [Next — 3.7.7 API Gateway →](../3.7.7-api-gateway/README.md)

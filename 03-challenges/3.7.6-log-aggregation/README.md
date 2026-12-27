# 3.7.6 Design a Log Aggregation System (ELK-Scale)

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, ingestion pipeline, storage tiers
- **[Sequence Diagrams](./sequence-diagrams.md)** - Log ingestion, query, alerting flows
- **[Design Decisions](./this-over-that.md)** - Kafka vs direct write, Elasticsearch vs ClickHouse
- **[Pseudocode](./pseudocode.md)** - Log parsing, indexing, aggregation, alerting algorithms

---

## 1. Problem Statement

Design a centralized log aggregation system for a microservices architecture with 10,000 services generating 100TB of logs per day. Engineers should be able to search logs, create dashboards, and set up alerts in near real-time.

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Collect logs from thousands of services and servers
- Near real-time search across structured and unstructured logs
- Dashboards and visualizations
- Alerting: notify when log patterns match alert rules
- Log retention: 7 days hot (fast), 30 days warm, 1 year cold
- Structured logging: JSON logs indexed as fields; unstructured: full-text

### Non-Functional Requirements
- **Ingestion:** 1 million log events/second peak
- **Storage:** 100TB/day uncompressed → ~20TB/day compressed (5:1 ratio)
- **Query latency:** < 5 seconds for recent (< 24h), < 30 seconds for older
- **Availability:** Degrade gracefully (logs should still be collected even if search is slow)

### Capacity Estimation

```
Ingestion: 1M events/sec × 1KB average = 1 GB/sec = 86 TB/day uncompressed
  Compressed (5:1): ~17 TB/day
  7-day hot storage: 119 TB
  30-day warm: 510 TB
  1-year cold: ~6.2 PB (compressed, cold storage)

Search indices (Elasticsearch):
  7-day hot: ~200 TB with index overhead (2× compressed data)
  
Query volume: 10,000 engineers × 20 queries/day = 200,000 queries/day = ~2 QPS
```

---

## 3. High-Level Architecture

```
Services/Servers (10,000+)
  ├── Filebeat/Fluentd agents (sidecar per service)
  │
  ▼
Kafka (log ingestion buffer)
  - 100 partitions
  - Provides durability and backpressure
  │
  ├── Stream processor (Flink/Logstash)
  │   - Parse, enrich, normalize logs
  │   - Detect PII and redact before storage
  │   - Route to correct storage tier
  │
  ├── Hot storage (Elasticsearch, 7 days)
  │   - Full-text search + field filtering
  │   - Near real-time indexing (<1 second lag)
  │
  ├── Warm storage (ClickHouse or S3+Parquet, 30 days)
  │   - Columnar storage for analytics
  │   - SQL aggregations (error rates by service, etc.)
  │
  └── Cold storage (S3 Glacier, 1 year)
      - Compressed, archived logs
      - Restore on demand for compliance/forensics

User Interface (Kibana / Grafana / Custom)
  ├── Log search and browse
  ├── Dashboards
  └── Alert management
```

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
  "user_id": "REDACTED",          // PII redacted before storage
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

**Agent per service (sidecar pattern):**
```
Filebeat (Elastic) or Fluentd:
  - Tail log files from disk
  - Buffer locally (up to 100MB) if Kafka is slow
  - Parse multi-line logs (stack traces)
  - Add metadata: hostname, service name, version
  - Ship to Kafka
  - Checkpoint: remember last sent position (survive restarts)
```

**Why not ship directly to Elasticsearch?**
Elasticsearch can't absorb 1M events/sec writes without Kafka as a buffer. Kafka provides:
- Backpressure: agents slow down if Kafka is slow (not overwhelm Elasticsearch)
- Durability: logs survive if Elasticsearch is down
- Replay: re-process logs if the stream processor has a bug

### Stream Processing (Normalization)

Flink/Logstash pipeline per log stream:
1. **Parse:** Grok patterns for unstructured logs, JSON parse for structured
2. **Enrich:** Add geo-ip from IP address, service ownership metadata
3. **PII detection and redaction:** Match against PII patterns (email, card, SSN), hash or redact
4. **Route:** Based on `environment` and `level`, route to correct Elasticsearch index / ClickHouse table
5. **Aggregate:** Compute metrics (error rate per service) and ship to Prometheus

### Tiered Storage

| Tier | Storage | Age | Access | Cost |
|---|---|---|---|---|
| Hot | Elasticsearch | 0-7 days | Real-time search | High |
| Warm | ClickHouse or Parquet on S3 | 7-30 days | SQL query (<30s) | Medium |
| Cold | S3 Glacier | 30d-1year | Restore on demand | Low |

**Index lifecycle management (ILM):**
```
Day 0: Index created on hot SSD nodes
Day 7: Move shards from hot nodes to warm nodes (less expensive hardware)
Day 30: Move to cold storage (compressed S3), Elasticsearch searchable via Searchable Snapshots
Day 365: Delete from all tiers (compliance: some logs kept longer)
```

---

## 6. Alerting System

**Alert types:**
- **Threshold:** Error rate > 5% in last 5 minutes for `payment-service`
- **Anomaly:** Error count 3× higher than same time last week
- **Pattern:** Log matching specific pattern (e.g., "out of memory")

**Alert evaluation:**
```
Every 1 minute:
  For each active alert rule:
    1. Run query against Elasticsearch/ClickHouse
    2. Evaluate condition (threshold, anomaly, pattern)
    3. If condition met and alert not already firing: fire alert
    4. If condition no longer met and alert firing: resolve

Avoid alert flapping:
  Require condition to be true for N consecutive evaluations before firing
  Require condition to be false for N consecutive evaluations before resolving
```

---

## 7. Why This Over That?

**Why Kafka between agents and storage?**
Elasticsearch can't absorb 1M writes/second without backpressure. Kafka provides durability buffer. If Elasticsearch is slow (indexing lag), Kafka absorbs the spike. Without Kafka: agents would have to slow down or drop logs.

**Why Elasticsearch for hot, not PostgreSQL or ClickHouse?**
Elasticsearch provides full-text search on `message` field (ClickHouse doesn't). Engineers commonly search "find logs containing 'NullPointerException'" — requires inverted index, not column scan.

**Why ClickHouse for warm tier?**
ClickHouse columnar storage is 10-50× more efficient than Elasticsearch for aggregations ("error rate per service over last 30 days"). Elasticsearch aggregations on 30 days of data are slow and expensive. ClickHouse handles this in seconds.

---

## 8. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Agent | Filebeat (lightweight) | Simplicity vs. processing capability of Fluentd |
| Buffer | Kafka | Durability vs. added latency/complexity |
| Hot storage | Elasticsearch | Full-text search vs. query cost |
| Warm storage | ClickHouse | Analytics speed vs. full-text capability |
| Indexing | Real-time Elasticsearch | 1-second lag vs. batch efficiency |
| Tiering | ILM automatic | Cost optimization vs. complexity |

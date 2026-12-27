# 3.7.9 Design an IoT Data Ingestion System

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, ingestion pipeline, device management
- **[Sequence Diagrams](./sequence-diagrams.md)** - Device registration, telemetry ingestion, alerting flows
- **[Design Decisions](./this-over-that.md)** - MQTT vs HTTP, time-series DB choices, edge processing
- **[Pseudocode](./pseudocode.md)** - Protocol handling, data aggregation, alerting algorithms

---

## 1. Problem Statement

Design a system to ingest, process, store, and analyze data from 100 million IoT devices (smart home sensors, industrial machines, vehicles, wearables). Devices send telemetry at different frequencies. The system must handle device registration, data ingestion, real-time alerting, historical analytics, and device management.

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Device management: register, authenticate, configure, firmware update
- Telemetry ingestion: receive sensor data (temperature, pressure, GPS, etc.)
- Real-time alerting: trigger alerts when values exceed thresholds
- Historical analytics: query time-series data for trends
- Downlink commands: send configuration or commands to devices
- Offline devices: handle intermittent connectivity

### Non-Functional Requirements
- **Devices:** 100 million registered, 10 million active at any time
- **Telemetry rate:** 1 message per device per 5 minutes = 33,000 messages/second average
- **Peak:** burst to 500,000 messages/second
- **Storage:** average message 100 bytes = 3.3 TB/day raw
- **Alert latency:** < 10 seconds from device event to alert

### Capacity Estimation

```
Messages/second average: 10M active × 1/300 = 33,333/sec
Peak burst: 500,000 messages/second (device reconnect storms after outage)

Storage:
  33,333 × 100 bytes = 3.3 MB/sec = 285 GB/day
  With 1-year retention: ~104 TB
  With compression (10:1 for time-series): ~10 TB

Device metadata:
  100M devices × 1KB metadata = 100GB in DB
```

---

## 3. High-Level Architecture

```
IoT Devices (100M)
  ├── MQTT protocol (most devices: lightweight, persistent connection)
  ├── HTTP/HTTPS (simpler devices: batch upload)
  └── CoAP (constrained devices: even lighter than MQTT)
       │
       ▼
[MQTT Broker Cluster] (EMQ X, HiveMQ, or custom)
  - Handles 10M persistent connections
  - Authentication via device certificates
  - Routes to Kafka
       │
       ▼
[Kafka] (Buffer + backpressure, 100 partitions)
       │
       ▼
[Stream Processors] (Flink)
  ├── Schema validation and transformation
  ├── Deduplication (devices may retry)
  ├── Enrichment: device metadata lookup
  ├── Aggregation: 1-min, 5-min, 1-hour rollups
  ├── Alerting: check thresholds, trigger alerts
  └── Route to storage tiers
       │
  ┌────┴─────────────────────────────────┐
  ▼            ▼              ▼           ▼
[TimescaleDB]  [ClickHouse]  [Redis]    [DynamoDB]
  Raw telemetry Analytics    Real-time  Device state
  7-day hot    historical    latest val and config
  
  ▼
[Alert Service] → SMS, email, push, webhook
```

---

## 4. Data Model

```sql
-- TimescaleDB (PostgreSQL extension for time-series)
CREATE TABLE telemetry (
  device_id   UUID NOT NULL,
  metric      VARCHAR(64) NOT NULL,   -- "temperature", "humidity", "GPS.lat", etc.
  value       DOUBLE PRECISION NOT NULL,
  unit        VARCHAR(32),
  timestamp   TIMESTAMPTZ NOT NULL,
  quality     INT DEFAULT 100         -- data quality score (0-100)
);

-- Hypertable: TimescaleDB automatically partitions by time (hourly/daily chunks)
SELECT create_hypertable('telemetry', 'timestamp', chunk_time_interval => INTERVAL '1 hour');

-- Index for device queries
CREATE INDEX ON telemetry (device_id, metric, timestamp DESC);

CREATE TABLE devices (
  device_id       UUID PRIMARY KEY,
  serial_number   VARCHAR(256) UNIQUE NOT NULL,
  model           VARCHAR(128),
  firmware_version VARCHAR(64),
  owner_id        UUID NOT NULL,
  registered_at   TIMESTAMP NOT NULL,
  last_seen_at    TIMESTAMP,
  status          VARCHAR(32) DEFAULT 'ACTIVE'  -- ACTIVE, OFFLINE, DECOMMISSIONED
);

CREATE TABLE alert_rules (
  rule_id     UUID PRIMARY KEY,
  owner_id    UUID NOT NULL,
  device_id   UUID,     -- null = applies to all owner's devices
  metric      VARCHAR(64) NOT NULL,
  condition   VARCHAR(32),  -- GT, LT, EQ, NE
  threshold   DOUBLE PRECISION NOT NULL,
  channels    JSONB,     -- notification channels: [{type: email, address: ...}]
  cooldown_sec INT DEFAULT 300  -- don't re-alert within 5 minutes
);
```

---

## 5. Component Design

### Device Authentication

**X.509 certificates (best for high-security):**
Each device has a unique certificate issued at manufacturing time. Gateway validates certificate against Certificate Authority (CA). No shared secret → compromise of one device doesn't affect others.

**Token-based (simpler):**
Device registers with username/password → receives JWT or long-lived API key. Simpler but requires secure token storage on device.

**JWT for MQTT:**
```
CONNECT packet:
  username: device_id
  password: JWT token (signed by auth service)
  
Broker validates JWT → allow connection
JWT expires every 24 hours → device must refresh
```

### MQTT Protocol Deep Dive

MQTT is designed for IoT — low-overhead, persistent connections, QoS levels:

**QoS 0 (at most once):** Fire and forget. UDP-equivalent over TCP. Message may be lost.
**QoS 1 (at least once):** Acknowledged delivery. May be delivered multiple times.
**QoS 2 (exactly once):** Four-way handshake. Guaranteed once. Highest overhead.

**Topic structure:**
```
devices/{device_id}/telemetry          ← device publishes sensor data
devices/{device_id}/commands           ← server publishes commands to device
devices/{device_id}/status             ← device publishes status (online/offline)
alerts/{owner_id}/+                   ← owner subscribes to all device alerts
```

### Handling 10 Million Persistent Connections

A single MQTT broker can handle 100K-1M connections depending on hardware.

```
10M devices:
  With 10K connections per broker: 1,000 broker nodes
  
Better: horizontal MQTT cluster (HiveMQ, EMQ X):
  Clustered brokers share connection state
  Devices connect to nearest broker (GeoDNS)
  Device → Broker → Kafka → Stream processor
  
Memory per connection: ~1-10KB
  10M × 5KB = 50GB across cluster
  
Heartbeat: devices send PINGREQ every 60s to keep alive
  10M devices × 60s⁻¹ = 167K pings/sec
```

### Time-Series Storage

**TimescaleDB (PostgreSQL extension):**
- Automatic time-based partitioning (hypertables)
- SQL interface (easy for engineers)
- Compression: 20-100× on time-series data
- Continuous aggregates: pre-compute 1-min, 1-hour rollups

**ClickHouse (for analytics):**
- Columnar storage
- 100-1000× faster than row-based DB for aggregations
- "What's the average temperature across all devices in California last month?"

**Hot/warm/cold tiering:**
```
Hot (TimescaleDB, 7 days): raw telemetry, fast access
Warm (ClickHouse, 30 days): aggregated data, analytics
Cold (S3 Parquet, 1 year): compressed archives
```

### Alerting

**Two-stage alerting:**
```
Stage 1: Stream processor checks thresholds (Flink, real-time)
  If temperature > 100°C → trigger alert immediately
  
Stage 2: Anomaly detection (periodic batch job)
  "Temperature 2 standard deviations above device's historical average"
  Runs every 5 minutes on aggregated data
```

**Alert deduplication:**
```
Alert triggered at t=0
Alert rule has cooldown = 5 minutes
Next alert for same rule/device: blocked until t=300
Stored in Redis with TTL = cooldown_sec
```

---

## 6. Why This Over That?

**Why MQTT over HTTP for most devices?**
HTTP: each message is a new connection (TCP overhead: 3-way handshake + TLS handshake = 100ms minimum). MQTT: persistent connection, messages are ~20-50 bytes overhead (vs 500+ for HTTP headers). At 33K messages/second, HTTP would require billions of connections/day. MQTT handles this with 10M persistent connections.

**Why TimescaleDB over InfluxDB?**
TimescaleDB is PostgreSQL — existing SQL knowledge, full JOIN support, familiar tooling. InfluxDB uses a custom query language (Flux/InfluxQL) and has limited JOIN support. For teams with SQL expertise, TimescaleDB is easier to maintain.

**Why Kafka between MQTT and storage?**
Device reconnect storms: 1M devices simultaneously reconnect after a network outage → spike to 1M messages/second. Kafka absorbs this spike. TimescaleDB can't handle 1M writes/second directly.

---

## 7. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Protocol | MQTT | Persistent connection overhead vs. HTTP connection overhead |
| Auth | X.509 certificates | Complexity vs. per-device security isolation |
| Hot storage | TimescaleDB | SQL familiarity vs. InfluxDB purpose-built for time-series |
| Buffering | Kafka | Absorbs device reconnect storms vs. complexity |
| Alert latency | < 10 seconds | Stream processing cost vs. batch processing simplicity |

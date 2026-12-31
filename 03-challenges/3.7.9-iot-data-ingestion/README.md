# 3.7.9 Design an IoT Data Ingestion System

[← Previous — 3.7.8 Multiplayer Game Backend](../3.7.8-multiplayer-game-backend/README.md) · [Challenges](../README.md) · [Next — 3.7.10 Distributed Task Queue →](../3.7.10-distributed-task-queue/README.md)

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

Design a system to ingest, process, store, and analyze data from 100 million IoT devices (smart home sensors, industrial machines, vehicles, wearables). Devices send telemetry at different frequencies. The system must handle device registration, data ingestion, real-time alerting, historical analytics, and device management.

### Design review

**What must hold** — A device reading must remain identifiable across offline buffering, reboot and redelivery.

**Trace one operation.** Authenticate the device, retain its event ID through the broker and log, deduplicate at the sink and evaluate alerts using event time.

**Trade-off.** Stronger delivery settings add protocol work. They do not replace idempotent processing at a downstream database.

| Failure to simulate | Evidence of recovery |
|---|---|
| Reconnect a device with a reset sequence counter and replay part of its offline buffer. | A boot epoch distinguishes new readings. Old messages keep their original IDs. Check gaps and duplicate alert counts. |

Related component — [Apache Flink](../../02-components/2.3-messaging-streaming/2.3.8-apache-flink-deep-dive.md)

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
- **Storage:** average message 100 bytes = 288 GB/day raw at the average rate
- **Alert latency:** < 10 seconds from ingestion to alert for fresh readings. Measure device-to-ingest lag separately

### Capacity Estimation

```
Messages/second average: 10M active × 1/300 = 33,333/sec
Peak burst: 500,000 messages/second (device reconnect storms after outage)

Storage:
  10M × 288 samples/day × 100 bytes = 288 GB/day
  Seven days of raw payload = 2.016 TB before indexes and replicas
  With 1-year retention: 105.12 TB
  With compression (10:1 for time-series): ~10.5 TB

Device metadata:
  100M devices × 1KB metadata = 100GB in DB
```

---

## 3. High-Level Architecture

```
Device journal → MQTT broker or HTTPS ingestion gateway
                        ↓
                Replicated log keyed by tenant and device
                  ├── Recent telemetry → dashboard and latest values
                  ├── Archive writer → historical analytics
                  └── Event-time processor → alert outbox → delivery
Device registry → broker policy and command service → device
```

Separate storage and alert consumers so a slow historical export cannot stall a live alarm. Each consumer needs a checkpoint, replay policy and deduplication boundary.

## 4. Data Model

```sql
-- TimescaleDB (PostgreSQL extension for time-series)
CREATE TABLE accepted_readings (
  tenant_id UUID NOT NULL,
  device_id UUID NOT NULL,
  boot_epoch UUID NOT NULL,
  sequence_no BIGINT NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, device_id, boot_epoch, sequence_no)
);

CREATE TABLE telemetry (
  tenant_id   UUID NOT NULL,
  boot_epoch  UUID NOT NULL,
  sequence_no BIGINT NOT NULL,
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
CREATE INDEX ON telemetry (tenant_id, device_id, metric, timestamp DESC);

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

For this example each reading contains one metric. In one database transaction, insert its identity into `accepted_readings` and write telemetry only if the identity is new. On conflict, compare the payload hash and flag mismatches. Retain that identity through the supported replay horizon. At 2.88 billion readings per day, size and shard this ledger separately from the 100-byte raw payload estimate.

## 5. Component Design

### Identity and commands

Give each device an individual credential and bind its authenticated session to one tenant and device. Apply topic permissions to publishing and subscribing. A command carries an ID, configuration version and expiry. The device rejects expired commands, remembers completed IDs and reports the applied version. Confirm application before marking a rollout complete.

### Delivery guarantees

The [MQTT 5.0 specification](https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html) defines delivery between a protocol sender and receiver. Choose the guarantee for each hop.

| QoS | Protocol behavior | Example |
|---|---|---|
| 0 | At most once, no acknowledgment | Replaceable live status |
| 1 | At least once, duplicates possible | Buffered measurements with stable IDs |
| 2 | Exactly once on that hop with additional handshake state | Messages that justify the extra exchange |

For critical readings, keep the device journal until an application receipt confirms replicated append. A broker acknowledgment alone cannot establish downstream persistence. A reboot generates a new epoch for new readings. Buffered readings keep their original epoch and sequence number.

### Connection and replay budgets

At 10M connected devices, an assumed 5 kB of session state takes 50 GB before socket buffers and replication. If every idle connection pings once a minute, plan for roughly 167,000 pings/s plus responses. Stagger reconnects with jitter and rate-limit backfills to protect live readings.

Suppose an outage buffers 60M readings. At **sustained** recovery capacity of 100,000/s with 33,333/s live arrivals, catch-up takes roughly 900 seconds. A short 500,000/s peak gives no sustained recovery guarantee.

### Event time and late data

Update the latest-value cache only for a newer valid measurement. Check clock skew before advancing event-time windows. Late readings can correct historical charts. For live alarms, check freshness and deduplicate notifications by device, window and rule. Monitor sequence gaps, ingest lag and time since last contact.

## 6. Design Trade-offs

MQTT offers persistent subscriptions for commands and small publishes. HTTPS with connection reuse can simplify gateways that batch infrequent uploads. Compare battery use, connection memory, bytes per reading and behavior after a long outage.

## 7. Recovery Exercise

Disconnect a sensor just after its broker acknowledgment. Reboot it, publish a fresh reading, then replay its old buffer twice. Verify the old reading appears once in history, the latest value stays fresh and the device receives a durable receipt for each distinct ID.

---

[← Previous — 3.7.8 Multiplayer Game Backend](../3.7.8-multiplayer-game-backend/README.md) · [Challenges](../README.md) · [Next — 3.7.10 Distributed Task Queue →](../3.7.10-distributed-task-queue/README.md)

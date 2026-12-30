# Design decisions — IoT Data Ingestion System

## Table of Contents

1. [MQTT or HTTP](#mqtt-or-http)
2. [Delivery level](#delivery-level)
3. [Ordering boundary](#ordering-boundary)
4. [Time semantics](#time-semantics)
5. [Retention](#retention)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## MQTT or HTTP

MQTT supports persistent sessions and small frequent publishes from constrained devices.

**Alternative.** Batched HTTP with connection reuse works well for infrequent uploads from gateways.

**Decision test.** Compare bytes per sample, battery use, session memory and reconnection time.

---

## Delivery level

Use QoS 1 plus stable event IDs for readings where duplicate delivery is acceptable.

**Alternative.** QoS 0 saves acknowledgments for replaceable readings. QoS 2 adds a handshake for exactly-once protocol delivery on one hop.

**Decision test.** Drop the connection after each handshake step and check which readings reach storage.

---

## Ordering boundary

Partition by device when each sensor has independent alert state.

**Alternative.** A site key keeps local correlations together but can concentrate traffic from an entire factory.

**Decision test.** Measure the busiest partition during a site reconnect.

---

## Time semantics

Use event time for historical readings and bound permitted lateness for live alerts.

**Alternative.** Ingestion time simplifies monitoring arrival rates but shifts buffered readings into the wrong measurement window.

**Decision test.** Replay a disconnected hour and compare live alarms with historical charts.

---

## Retention

Keep detailed recent measurements online and archive older batches in columnar files.

**Alternative.** Longer online retention gives faster incident investigation at higher index and replication cost.

**Decision test.** Replay the oldest query the support team promises to serve and measure time to first result.

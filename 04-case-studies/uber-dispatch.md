# Uber: Real-Time Ride Dispatch at Global Scale

> **Core lesson:** When your data is fundamentally spatial and temporal, the entire architecture must be built around that reality. Uber's system is a lesson in geospatial indexing, real-time event streaming, and the trade-offs between consistency and latency in a distributed system where time literally costs money.

---

## Context and Scale

| Metric | Value |
|---|---|
| Trips completed | 10M+ per day |
| Driver location updates | ~1 billion per day (~10K/sec peak) |
| Cities served | 70+ countries, 10,000+ cities |
| Peak concurrent trips | ~1M |
| Driver location update frequency | Every 4 seconds (while app open) |
| Dispatch decision latency | < 1 second from request to driver offer |

The fundamental challenge: match a passenger's location with the nearest available driver, in real-time, across a global network, while simultaneously:
- Tracking every driver's location (write-heavy)
- Computing surge pricing based on supply/demand
- Managing the booking state machine
- Handling payment
- Routing the driver

---

## Geospatial Architecture

### Why This Is Hard

Standard databases store data in rows and columns. Geographic data is 2-dimensional. Finding "the nearest driver to location X within 2km" requires:
1. Knowing the location of every driver
2. Computing distance from X to each driver
3. Returning the nearest N

Naive approach: `SELECT * FROM drivers WHERE haversine(lat, lon, driver_lat, driver_lon) < 2km`
Problem: full table scan, O(N) with millions of drivers. Too slow.

### Geohash: The Spatial Index

Geohash encodes latitude/longitude into a string where **nearby locations share a common prefix**.

```
San Francisco, CA: 9q8yy
  → 9: Western US
  → 9q: California coast
  → 9q8: San Francisco area
  → 9q8y: Specific SF neighborhood
  → 9q8yy: 1km × 0.5km cell

Nearby location: 9q8yz
  → Shares prefix 9q8y → same neighborhood
```

**Uber's driver location storage (simplified):**
```
Redis GEOADD:
  redis.geoadd("drivers:available", driver_lon, driver_lat, driver_id)

Redis GEORADIUS:
  nearby = redis.georadius("drivers:available", user_lon, user_lat, 2, "km", "ASC", "COUNT", 10)
  → returns [driver_id_1, driver_id_2, ...] sorted by distance
```

Redis GEORADIUS uses geohash internally. It's O(log N + K) where K is the number of returned results — much faster than full table scans.

**H3: Uber's Own Hexagonal Grid**

Uber eventually built H3, a hexagonal hierarchical geospatial indexing system:
- Earth divided into hexagonal cells at multiple resolutions
- Hexagons have equal area (unlike geohash rectangles which vary in size near poles)
- Adjacent hexagonal cells have 6 neighbors (all equidistant from center)
- Used for: surge pricing zones, demand forecasting, heatmaps

```
Resolution 9 hex: ~105m across (neighborhood level)
Resolution 7 hex: ~1.2km across (district level)
Resolution 5 hex: ~8.5km across (city quadrant level)
```

---

## Driver Location Pipeline

1 billion location updates per day = ~11,500 updates per second average, spikes to 50K+.

**Write path:**
```
Driver app (GPS)
       ↓ every 4 seconds
Kafka topic: driver-location-updates
       ↓
Stream processor (Flink/custom)
  - Validate GPS coordinates
  - Compute geohash
  - Detect location anomalies (GPS jump > 100km in 1 second)
       ↓
Redis GEOADD (available drivers spatial index)
Cassandra (location history for routing, audit)
       ↓
Dispatch service (can now query nearby drivers)
```

**Cassandra for location history:**
```sql
CREATE TABLE driver_location_history (
  driver_id UUID,
  timestamp TIMESTAMP,
  latitude DOUBLE,
  longitude DOUBLE,
  speed FLOAT,
  heading INT,
  PRIMARY KEY (driver_id, timestamp)
) WITH CLUSTERING ORDER BY (timestamp DESC);
```

Access pattern: "where was driver X in the last 2 hours?" — perfect for Cassandra's partition-by-driver, cluster-by-time model.

---

## Dispatch System

### DISCO (DISpatch COordinator)

Uber's core matching system:
1. Rider requests a trip
2. Dispatcher queries Redis for nearby available drivers
3. Rank drivers by: distance, driver rating, estimated pickup time, route quality
4. Send offer to best driver
5. Driver accepts or rejects within 15 seconds
6. If rejected: offer to next driver
7. If all nearby drivers decline: widen search radius

**Consistency vs. availability trade-off:**
When a driver is offered a trip, they must be "locked" to prevent being offered to multiple riders simultaneously. How do you atomically:
- Remove driver from available pool
- Assign to rider
- Handle offer expiration (driver doesn't respond in 15s)

**Redis distributed lock:**
```
SETNX driver:{id}:locked 1 EX 15
```
If SETNX succeeds: driver is locked, proceed with offer.
If SETNX fails: driver already locked, pick next driver.
Lock expires after 15 seconds (driver didn't respond) → driver returns to available pool.

### Earthmover / Trip State Machine

A trip goes through states:
```
REQUESTED → ACCEPTED → DRIVER_EN_ROUTE → ARRIVED → IN_PROGRESS → COMPLETED
         ↓          ↓                   ↓
       (timeout)  (driver canceled)  (rider canceled)
       CANCELED    CANCELED           CANCELED
```

Each state transition is an event published to Kafka. This event sourcing approach means:
- Complete audit trail of every trip (compliance, dispute resolution)
- Each service subscribes to relevant state changes (payments for COMPLETED, notifications for state changes)
- State reconstruction if data is lost (replay Kafka)

---

## Surge Pricing System

### Why Surge Pricing

Supply-demand equilibrium: more riders than drivers → prices rise → more drivers come online → equilibrium restored.

### How It's Computed

```
Every 1 minute per H3 hex cell:
  supply_score = active_available_drivers_in_cell
  demand_score = trip_requests_in_cell_last_5_min

  if demand_score / supply_score > SURGE_THRESHOLD:
    surge_multiplier = compute_surge(ratio)
  else:
    surge_multiplier = 1.0

Surge multiplier range: 1.0x (normal) to 3.0x (high demand)
```

**Why 1-minute intervals:**
Surge pricing must feel responsive but not erratic. 1-minute updates balance responsiveness with stability.

**Why H3 hexagons:**
Surge zones need clean boundaries. Geohash rectangles vary in size, creating artifacts near edges. H3 hexagons are uniform and their 6-neighbor structure means there are no isolated cells at any resolution.

---

## Multi-Region Architecture

Uber is global. A rider in Mumbai should be matched with a local Mumbai driver, not routed through a US data center.

**Design: regional cells**
```
Uber's global infrastructure is divided into geographic "cells":
  US West: San Francisco, Los Angeles, Seattle
  US East: New York, Chicago, Miami
  Europe: London, Paris, Berlin
  Asia: Mumbai, Delhi, Shanghai, Tokyo

Each cell has:
  - Independent dispatch cluster
  - Independent driver location index
  - Regional Cassandra cluster
  - Regional Kafka cluster

Cross-cell trips (airport rides crossing city boundaries):
  - Handled by cross-cell coordination protocol
  - Driver transferred from one cell's pool to another
```

**Why regional cells instead of global single system:**
- Latency: a Mumbai driver's location update shouldn't travel to US servers and back (adds 200ms+)
- Fault isolation: a US data center failure doesn't affect Mumbai riders
- Data sovereignty: some countries require data to stay within national borders
- Scale: a single global dispatch cluster doesn't scale — too much coordination overhead

---

## Payment System

Payments are outside the ride flow — the ride completes, then payment is processed asynchronously.

**Why async payment:**
- Payment takes 1-5 seconds (card network, fraud check)
- Driver and rider don't need to wait for payment to complete the trip
- If payment fails, Uber handles it separately (retry, charge to default payment, etc.)

**Payment idempotency:**
Every payment request has a UUID. If the payment service crashes and retries, the UUID prevents double-charging.

---

## Driver App: Keeping Location Fresh

The driver app is on a mobile device with unreliable connectivity.

**Challenges:**
- GPS signal lost in tunnels, urban canyons
- Poor cell coverage
- Driver closes app

**Solutions:**
- Dead reckoning: when GPS signal lost, estimate location from last known location + speed + heading
- Background location: app continues updating location even when backgrounded (using iOS/Android background modes)
- Location smoothing: GPS points are noisy — apply Kalman filter to smooth the track
- Anomaly detection: if GPS reports driver teleported 50km in 1 second, discard as GPS error

---

## Key Architectural Decisions and Rationale

| Decision | Alternative | Rationale |
|---|---|---|
| Redis GEOADD for driver locations | PostGIS, in-memory custom | Redis O(log N) GEORADIUS is fast enough; simpler than PostGIS; PostGIS not suitable for high-frequency writes |
| H3 hex grid for surge zones | Geohash rectangles | Uniform area, 6 neighbors, cleaner boundary behavior |
| Kafka for location events | Direct DB writes | Decouples location tracking from dispatch; replay capability; multiple consumers |
| Regional cells | Global single system | Latency, fault isolation, data sovereignty compliance |
| Redis distributed lock for dispatch | DB transactions | Sub-millisecond lock acquisition needed; Redis SETNX is faster than DB lock |
| Async payment | Synchronous | Payment takes 1-5s; riders shouldn't wait; async allows retries |

---

## Lessons That Generalize

1. **Model your data around your access patterns.** Uber's most common query is "find nearby X." Everything — geohash, H3, Redis GEOADD — is built to serve this query at scale. Build the index you need, don't work around a general-purpose one.

2. **Eventual consistency is acceptable for location data.** A driver's location might be 4 seconds stale. That's fine — precision isn't required, proximity is.

3. **Regional architecture before global architecture.** Most systems don't need true global distribution. Build regionally first, add global coordination only when needed.

4. **Distributed locks must have TTLs.** A lock without expiration is a ticking time bomb. If the holder crashes, everything waiting for the lock hangs forever.

5. **Event sourcing for state machines.** Trip states, payment states, driver states — all implemented as event logs. Audit, replay, and debugging all become straightforward.

---

## Related Design Challenges

- [Uber Ride Matching](../03-challenges/3.3.2-uber-ride-matching/) — Build Uber's dispatch from scratch
- [Flash Sale](../03-challenges/3.3.3-flash-sale/) — Similar lock/inventory management patterns

## Related Components

- [Redis Deep Dive](../02-components/2.1-databases/2.1.11-redis-deep-dive.md)
- [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)
- [Cassandra Deep Dive](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md)
- [Distributed Locking](../02-components/2.5-algorithms/2.5.3-distributed-locking.md)

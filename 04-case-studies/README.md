# Case Studies: Real-World Architecture Teardowns

> These case studies analyze how production systems at scale actually work — the specific decisions companies made, the constraints that drove them, and the lessons that generalize.
>
> **How to read a case study:** Don't just absorb the architecture. Ask: (1) What constraint forced this decision? (2) What was sacrificed? (3) What would I do differently?

---

## Case Studies

| Company | System | Core Architectural Challenge |
|---|---|---|
| [Netflix](./netflix-streaming.md) | Video streaming at 300M subscribers | Microservices resilience, CDN, chaos engineering |
| [Uber](./uber-dispatch.md) | Real-time ride dispatch | Geospatial matching, surge pricing, global scale |
| [Discord](./discord-messaging.md) | 100B messages/day | Message storage evolution: MongoDB → Cassandra → ScyllaDB |
| [Cloudflare](./cloudflare-cdn.md) | Global DDoS protection | Anycast routing, edge compute, 200+ PoPs |
| [Twitter/X](./twitter-timeline.md) | Timeline for 500M users | Fanout at scale, the celebrity problem |
| [Stripe](./stripe-payments.md) | Payment processing with 99.999% consistency | Idempotency, consistency, global coordination |

---

## Learning Goals

Each case study develops specific skills:

**Netflix** → How to build resilient systems at scale using chaos engineering, service isolation, and graceful degradation.

**Uber** → How to design real-time geospatial systems, handle eventual consistency in dispatch, and build multi-region architecture.

**Discord** → How database choice constraints evolve over time — when to migrate, what the migration costs, and what to optimize for.

**Cloudflare** → How to design systems where the network IS the product: BGP, anycast, edge compute, and absorbing attacks at the infrastructure level.

**Twitter** → How to handle the fundamental tension between write amplification (fanout on write) and read latency (fanout on read) at social network scale.

**Stripe** → How to achieve near-perfect consistency in a financial system without sacrificing availability — idempotency keys, the outbox pattern, and distributed coordination.

---

## How These Connect to the Handbook

| Case Study | Key Principles Used | Key Components Used |
|---|---|---|
| Netflix | [Failure Modes](../01-principles/1.1.6-failure-modes-fault-tolerance.md), [Architecture Styles](../01-principles/1.2.1-system-architecture-styles.md) | [Chaos Engineering](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md), [CDN](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md) |
| Uber | [Data Partitioning](../01-principles/1.1.8-data-partitioning-sharding.md), [CAP Theorem](../01-principles/1.1.1-cap-theorem.md) | [Redis Geo](../02-components/2.1-databases/2.1.11-redis-deep-dive.md), [Kafka](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md) |
| Discord | [Data Consistency](../01-principles/1.1.4-data-consistency-models.md) | [Cassandra](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md), [MongoDB](../02-components/2.1-databases/2.1.10-mongodb-deep-dive.md) |
| Cloudflare | [Replication](../01-principles/1.1.9-replication-strategies.md), [Multi-Region](../01-principles/1.2.6-multi-region-active-active.md) | [DNS](../02-components/2.0-communication/2.0.7-dns-deep-dive.md), [CDN](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md) |
| Twitter | [CAP Theorem](../01-principles/1.1.1-cap-theorem.md), [Partitioning](../01-principles/1.1.8-data-partitioning-sharding.md) | [Cassandra](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md), [Redis](../02-components/2.1-databases/2.1.11-redis-deep-dive.md) |
| Stripe | [Idempotency](../01-principles/1.1.7-idempotency.md), [Distributed Transactions](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md) | [PostgreSQL](../02-components/2.1-databases/2.1.7-postgresql-deep-dive.md) |

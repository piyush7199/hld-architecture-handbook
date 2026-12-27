# Core Principles

> These 18 topics are the foundation. Every design challenge in this repo uses concepts from here.
> Read them in order the first time. After that, use this index to look up specific concepts.

---

## Why This Section Exists

You can memorize every database, every algorithm, and every design pattern — and still fail a system design interview if you don't understand the underlying principles.

Principles answer the **WHY**:
- Why do we have replication? (availability, durability)
- Why can't we have both consistency and availability during a partition? (CAP theorem)
- Why does a payment system require idempotency? (retries + duplicate prevention)
- Why does a chat app use eventual consistency but a bank uses strong consistency?

The 18 topics here cover every foundational concept used in distributed systems design.

---

## Learning Order

### Group 1: Distributed Systems Fundamentals (1.1.x)

These are the theoretical laws and constraints that govern all distributed systems. Learn these first.

| File | Concept | Why It Matters |
|---|---|---|
| [1.1.1](./1.1.1-cap-theorem.md) · [Quick](./1.1.1-cap-theorem-quick.md) | CAP Theorem | Which operations can still complete during a network split? |
| [1.1.2](./1.1.2-latency-throughput-scale.md) | Latency, Throughput, Scaling | The engineering cost function — what you're optimizing for |
| [1.1.3](./1.1.3-availability-reliability.md) | Availability and Reliability | The "nines" (99.9%, 99.99%) and what they mean operationally |
| [1.1.4](./1.1.4-data-consistency-models.md) | Data Consistency Models | Strong vs eventual vs causal — when each is appropriate |
| [1.1.5](./1.1.5-back-of-envelope-calculations.md) | Back-of-Envelope Calculations | The skill that makes or breaks system design interviews |
| [1.1.6](./1.1.6-failure-modes-fault-tolerance.md) | Failure Modes and Fault Tolerance | What breaks and how to design for it |
| [1.1.7](./1.1.7-idempotency.md) | Idempotency | The pattern that makes retries safe |
| [1.1.8](./1.1.8-data-partitioning-sharding.md) | Data Partitioning and Sharding | How to split data when one machine isn't enough |
| [1.1.9](./1.1.9-replication-strategies.md) | Replication Strategies | How to copy data for durability and performance |
| [1.1.10](./1.1.10-message-delivery-guarantees.md) | Message Delivery Guarantees | At-most-once, at-least-once, exactly-once — the tradeoffs |
| [1.1.11](./1.1.11-pacelc-theorem-consensus.md) | PACELC Theorem and Consensus | The extension of CAP that describes latency trade-offs |

### Group 2: Architecture and Design Patterns (1.2.x)

These cover the structural patterns used to compose distributed systems.

| File | Concept | Why It Matters |
|---|---|---|
| [1.2.1](./1.2.1-system-architecture-styles.md) | System Architecture Styles | Monolith vs microservices vs event-driven — when to use each |
| [1.2.2](./1.2.2-networking-components.md) | Networking Components | DNS, load balancers, proxies, firewalls |
| [1.2.3](./1.2.3-api-gateway-servicemesh.md) | API Gateway and Service Mesh | The control plane for microservice traffic |
| [1.2.4](./1.2.4-domain-driven-design.md) | Domain-Driven Design (DDD) | How to draw the right service boundaries |
| [1.2.5](./1.2.5-service-discovery.md) | Service Discovery | How microservices find each other at runtime |
| [1.2.6](./1.2.6-multi-region-active-active.md) | Multi-Region Active-Active | Global availability — the hardest architecture problem |
| [1.2.7](./1.2.7-hld-interview-playbook.md) | HLD Interview Framework | A structured method for tackling any design problem |

---

## Concept Relationships

```
CAP Theorem (1.1.1)
  └─ shapes ──→ Consistency Models (1.1.4)
  └─ shapes ──→ Replication Strategies (1.1.9)
  └─ extends to ──→ PACELC Theorem (1.1.11)

Failure Modes (1.1.6)
  └─ solved by ──→ Idempotency (1.1.7)
  └─ solved by ──→ Message Delivery Guarantees (1.1.10)
  └─ enables ──→ Fault Tolerance patterns in 02-components

Data Partitioning (1.1.8)
  └─ depends on ──→ Replication (1.1.9)
  └─ enables ──→ Database Scaling (02-components/2.1.4)

Architecture Styles (1.2.1)
  └─ structures ──→ DDD and service boundaries (1.2.4)
  └─ requires ──→ Service Discovery (1.2.5)
  └─ managed by ──→ API Gateway + Service Mesh (1.2.3)
```

---

## Key Concepts to Memorize Before Any Interview

**From Group 1 (1.1.x):**
- **CAP** — During a partition, a replicated read/write service cannot guarantee both linearizability and availability.
- The "nines": 99.9% = 8.7h downtime/year, 99.99% = 52m/year, 99.999% = 5m/year
- Latency numbers: L1 cache 1ns, RAM 100ns, SSD 150µs, HDD 10ms, cross-DC 500µs
- Idempotency key pattern: client generates UUID, server deduplicates on it
- Exactly-once delivery is expensive — most systems settle for at-least-once + idempotent consumers

**From Group 2 (1.2.x):**
- Monolith first, microservices when you have clear service boundaries and team scaling need
- Service mesh (Istio/Linkerd) handles mTLS, retries, circuit breaking at infrastructure level
- Multi-region active-active requires conflict resolution — the hardest part is data, not compute

---

## File Format: Deep and Quick Versions

Each principle has two files:
- `1.x.y-topic-name.md` — **Full chapter** with explanations, diagrams, examples, and a worked design challenge
- `1.x.y-topic-name-quick.md` — **Quick reference** with a summary, decision guide, and interview questions

**For interview prep:** Read the quick file first. If a topic comes up in an interview, the quick file gives you everything you need in 5 minutes.

**For deep understanding:** Read the full file for complete context, Mermaid diagrams, and worked design challenges.

---

## Related Sections

- **[02-components](../02-components/):** How these principles apply to specific technologies
- **[03-challenges](../03-challenges/):** Problems that apply multiple principles together
- **[00-learning-paths](../00-learning-paths/):** Structured study plans using these files

# Core Principles

Each of the 18 chapters starts with a **Quick Reference**. Continue on the same page for the explanation, diagrams, examples, trade-offs, production caveats, interview questions, and a worked design challenge.

For a first pass, follow the tables in order. For interview practice, try each design challenge before reading its solution.

## Group 1: Distributed Systems Fundamentals (1.1.x)

Start with the guarantees a service makes to its users, then explore how to preserve them under load and failure.

| File | Concept | Why It Matters |
|---|---|---|
| [1.1.1](./1.1.1-cap-theorem.md) | CAP Theorem | Which operations can still complete during a network split? |
| [1.1.2](./1.1.2-latency-throughput-scale.md) | Latency, Throughput, Scaling | How much work can the system finish within its latency target? |
| [1.1.3](./1.1.3-availability-reliability.md) | Availability and Reliability | The "nines" (99.9%, 99.99%) and what they mean operationally |
| [1.1.4](./1.1.4-data-consistency-models.md) | Data Consistency Models | Strong vs eventual vs causal — when each is appropriate |
| [1.1.5](./1.1.5-back-of-envelope-calculations.md) | Back-of-Envelope Calculations | Which estimate changes the design? |
| [1.1.6](./1.1.6-failure-modes-fault-tolerance.md) | Failure Modes and Fault Tolerance | What breaks and how to design for it |
| [1.1.7](./1.1.7-idempotency.md) | Idempotency | The pattern that makes retries safe |
| [1.1.8](./1.1.8-data-partitioning-sharding.md) | Data Partitioning and Sharding | How to split data when one machine isn't enough |
| [1.1.9](./1.1.9-replication-strategies.md) | Replication Strategies | How to copy data for durability and performance |
| [1.1.10](./1.1.10-message-delivery-guarantees.md) | Message Delivery Guarantees | At-most-once, at-least-once, exactly-once — the tradeoffs |
| [1.1.11](./1.1.11-pacelc-theorem-consensus.md) | PACELC Theorem and Consensus | The extension of CAP that describes latency trade-offs |

## Group 2: Architecture and Design Patterns (1.2.x)

These cover the structural patterns used to compose distributed systems.

| File | Concept | Why It Matters |
|---|---|---|
| [1.2.1](./1.2.1-system-architecture-styles.md) | System Architecture Styles | Monolith vs microservices vs event-driven — when to use each |
| [1.2.2](./1.2.2-networking-components.md) | Networking Components | DNS, load balancers, proxies, firewalls |
| [1.2.3](./1.2.3-api-gateway-servicemesh.md) | API Gateway and Service Mesh | Which policies belong at the edge, between services or inside the application? |
| [1.2.4](./1.2.4-domain-driven-design.md) | Domain-Driven Design (DDD) | How to draw the right service boundaries |
| [1.2.5](./1.2.5-service-discovery.md) | Service Discovery | How microservices find each other at runtime |
| [1.2.6](./1.2.6-multi-region-active-active.md) | Multi-Region Active-Active | Where can a write succeed during a regional outage? |
| [1.2.7](./1.2.7-hld-interview-playbook.md) | HLD Interview Framework | A structured method for tackling any design problem |

---

## Practice Across Topics

| Scenario | Read together | Test your answer |
|---|---|---|
| The last concert seat | 1.1.1, 1.1.4, 1.1.11 | Can two buyers both see a free seat yet only one reserve it? |
| A slow photo feed | 1.1.2, 1.1.5, 1.1.8, 1.2.2 | Is the limit bandwidth, a hot key or a slow dependency? |
| A lost checkout response | 1.1.6, 1.1.7, 1.1.10 | Which durable record prevents a second charge? |
| A regional outage | 1.1.3, 1.1.9, 1.2.6 | Which acknowledged writes survive, and when can traffic return? |
| A new order service | 1.2.1, 1.2.3, 1.2.4, 1.2.5 | Who owns the rule, who routes the call and who handles retries? |

Use the **1.2.7 interview playbook** to turn any row into a timed design exercise.

## Related Sections

- **[02-components](../02-components/):** How these principles apply to specific technologies
- **[03-challenges](../03-challenges/):** Problems that apply multiple principles together
- **[00-learning-paths](../00-learning-paths/):** Structured study plans using these files

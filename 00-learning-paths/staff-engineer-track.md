# Staff Engineer Learning Track

> **Target:** Engineers growing from Senior (L5) → Staff (L6) or Staff → Principal.
> **Focus:** Depth of reasoning, cross-system trade-offs, production scale thinking, and org-level impact.
> **This is NOT interview prep.** For interview prep, see [30-Day Interview Plan](./interview-prep-30-day.md).

---

## What Changes at Staff Level

Staff engineers are not evaluated on whether they know the right answer. They are evaluated on whether they can:

1. **Define the problem correctly** — before anyone else does, and in a way that reveals hidden constraints
2. **Navigate uncertainty** — make defensible decisions with incomplete information
3. **Think in second-order effects** — what does this architecture decision force on teams two years from now?
4. **Drive organizational alignment** — the technical decision and the stakeholder communication are equally important
5. **Know what NOT to build** — identifying when a simpler existing solution beats a custom one

This track builds those muscles.

---

## Track Structure

| Phase | Focus | Estimated Time |
|---|---|---|
| Phase 1 | Deep theory: distributed systems fundamentals | 4–6 weeks |
| Phase 2 | Production patterns: how systems fail and recover | 3–4 weeks |
| Phase 3 | Cross-cutting concerns: data, security, cost, AI | 4–5 weeks |
| Phase 4 | Real-world case studies and architectural teardowns | 2–3 weeks |
| Phase 5 | Synthesis: build a full architecture from scratch | 2 weeks |

---

## Phase 1: Deep Distributed Systems Theory

### 1.1 Consensus and Coordination (Week 1)

**Study in depth:**
- [PACELC Theorem and Consensus](../01-principles/1.1.11-pacelc-theorem-consensus.md)
- [Consensus Algorithms — Raft and Paxos](../02-components/2.5-algorithms/2.5.2-consensus-algorithms.md)
- [Distributed Database Design Challenge](../03-challenges/3.3.4-distributed-database/)

**Go beyond the material — read these papers:**
- Raft paper: "In Search of an Understandable Consensus Algorithm" (Ongaro, 2014)
- Zookeeper paper: "ZooKeeper: Wait-free coordination for Internet-scale systems" (2010)
- Google Chubby paper: "The Chubby lock service for loosely-coupled distributed systems" (2006)

**Questions a Staff engineer must answer without hesitation:**
- When does Paxos fail to make progress, and why?
- What is the leader lease mechanism in Raft, and when can it still produce stale reads?
- How does CockroachDB use Raft across geographic regions? What is the latency implication?
- Why does Kafka use ZooKeeper (old) or KRaft (new) for leader election, not Raft directly?

**Architecture exercise:**
Design a distributed configuration service (like etcd) that must:
- Survive the loss of any single data center
- Provide linearizable reads
- Handle network partitions without split-brain

Write out the consensus protocol step-by-step. Where does it stall? What are your quorum sizes?

---

### 1.2 Consistency Models in Production (Week 1-2)

**Study:**
- [Data Consistency Models](../01-principles/1.1.4-data-consistency-models.md)
- [CAP Theorem](../01-principles/1.1.1-cap-theorem.md)
- [RDBMS Deep Dive — Isolation Levels](../02-components/2.1-databases/2.1.1-rdbms-deep-dive.md)
- [Distributed SQL Databases](../02-components/2.1-databases/2.1.19-distributed-sql-databases-deep-dive.md)

**The consistency spectrum (know all of these):**

| Model | Guarantee | Example System |
|---|---|---|
| Linearizability | Reads always see latest write, global order | etcd, Zookeeper, single-node PostgreSQL |
| Sequential consistency | All ops in some sequential order, same order per process | (theoretical, rarely implemented) |
| Causal consistency | Causally related ops maintain order | MongoDB sessions, DynamoDB global tables |
| Read-your-own-writes | You see your own writes | PostgreSQL read replicas (with routing) |
| Eventual consistency | All replicas converge eventually | DynamoDB default, Cassandra default |
| Monotonic reads | Never read an older version after a newer one | Cassandra with LOCAL_QUORUM |

**Staff-level question:** A financial system uses PostgreSQL with read replicas. Product wants to add a "balance check" API that reads from a replica. Under what conditions is this safe? What is the maximum staleness a customer can observe? How would you instrument and alert on replication lag?

---

### 1.3 Replication Strategies at Depth (Week 2)

**Study:**
- [Replication Strategies](../01-principles/1.1.9-replication-strategies.md)
- [Multi-Region Active-Active Systems](../01-principles/1.2.6-multi-region-active-active.md)

**The replication decision matrix:**

| Strategy | Write Availability | Read Availability | Consistency | Complexity |
|---|---|---|---|---|
| Single-leader synchronous | Low (leader bottleneck) | High | Strong | Low |
| Single-leader async | High | High | Eventual | Low |
| Multi-leader (active-active) | High | High | Conflict-prone | Very high |
| Leaderless (Dynamo-style) | High | High | Tunable | High |

**Deep questions:**
- How does Cassandra handle write conflicts in a leaderless architecture? (Last-Write-Wins, vector clocks, CRDTs)
- How does Google Spanner achieve external consistency globally? What is TrueTime and why is GPS used?
- How does DynamoDB Global Tables handle conflicts? What is the application's responsibility?
- When would you choose multi-leader over single-leader? What conflict resolution strategy would you pick?

---

### 1.4 Data Partitioning at Scale (Week 2-3)

**Study:**
- [Data Partitioning and Sharding](../01-principles/1.1.8-data-partitioning-sharding.md)
- [Consistent Hashing](../02-components/2.2-caching/2.2.2-consistent-hashing.md)
- [Database Scaling](../02-components/2.1-databases/2.1.4-database-scaling.md)

**Staff-level sharding problems:**

**Problem 1: The Celebrity Problem**
Twitter's fanout service shards by user_id. Katy Perry has 150M followers. When she tweets, the fanout takes 30 seconds and blocks other writes. How do you fix this?

Design options to evaluate:
- Separate hot-shard detection + routing
- Pre-computed fan-out for celebrity accounts
- Pull-on-read hybrid for high-follower accounts
- Dedicated celebrity cluster

**Problem 2: Cross-Shard Transactions**
A payment system shards account balances by account_id. A transfer from account A (shard 1) to account B (shard 7) must be atomic. How?

Design options:
- Two-phase commit (2PC) with coordinator
- Saga pattern with compensating transactions
- Move both accounts to same shard (counter: but that creates hot shards)
- Outbox pattern with event sourcing

**Problem 3: Re-Sharding**
You have 8 database shards. Write load grew 4x. You need to go to 32 shards. How do you migrate without downtime?

---

### 1.5 Storage Engines and Indexing Internals (Week 3)

**Study:**
- [Indexing and Query Optimization](../02-components/2.1-databases/2.1.5-indexing-and-query-optimization.md)
- [Cassandra Deep Dive — LSM Trees](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md)
- [ClickHouse — Columnar Storage](../02-components/2.1-databases/2.1.15-clickhouse-deep-dive.md)

**B-Tree vs LSM-Tree — the fundamental storage choice:**

| | B-Tree | LSM-Tree |
|---|---|---|
| Write amplification | Low for small writes | High (compaction) |
| Read amplification | Low (direct lookup) | Higher (merge SSTs) |
| Space amplification | Medium | High (before compaction) |
| Write throughput | Medium | Very high |
| Read throughput | High | Medium |
| Used by | PostgreSQL, MySQL InnoDB | Cassandra, RocksDB, LevelDB |

**When to choose columnar storage:**
- OLAP queries on billions of rows → ClickHouse, Redshift, BigQuery
- Mixed OLTP + OLAP → PostgreSQL with columnar extensions
- Real-time analytics → ClickHouse with materialized views

---

### 1.6 Distributed Message Systems at Depth (Week 3-4)

**Study:**
- [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)
- [Batch vs Stream Processing](../02-components/2.3-messaging-streaming/2.3.5-batch-vs-stream-processing.md)
- [Apache Flink Deep Dive](../02-components/2.3-messaging-streaming/2.3.8-apache-flink-deep-dive.md)
- [Event Sourcing](../02-components/2.3-messaging-streaming/2.3.9-event-sourcing-deep-dive.md)

**Staff-level Kafka questions:**
- Kafka guarantees at-least-once by default. How do you achieve exactly-once semantics?
- What is the relationship between partitions, consumer groups, and parallelism?
- A Kafka topic has 100 partitions. A consumer group has 150 consumers. What happens?
- How does Kafka handle leader election when a broker goes down? What is the in-sync replica (ISR) set?

**Stream processing decision:**
- Need stateful processing with exactly-once? → Flink (better for complex stateful ops)
- Need SQL-on-streams? → Kafka Streams with KSQL
- Need ML inference on streams? → Flink with TensorFlow Serving integration
- Need simple aggregations? → Spark Structured Streaming

---

## Phase 2: How Systems Fail and Recover

### 2.1 Failure Taxonomy (Week 1)

**Study:**
- [Failure Modes and Fault Tolerance](../01-principles/1.1.6-failure-modes-fault-tolerance.md)
- [Chaos Engineering & Resilience](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md)

**Types of failures — know them all:**

| Category | Example | Detection | Recovery |
|---|---|---|---|
| Crash failure | Process dies | Health check timeout | Restart + replay |
| Omission failure | Network packet lost | Timeout + retry | Retry with backoff |
| Timing failure | Response too slow (not dead) | Timeout | Circuit breaker |
| Byzantine failure | Corrupted data, wrong answer | Checksums, consensus | Quorum voting |
| Fail-slow | Node works but at 10% speed | Tail latency monitoring | Hedged requests |

**Fail-slow** is the hardest: the system appears healthy but performance degrades. Single slow node can degrade entire request if it's in the critical path. Solution: hedged requests (send same request to 2 replicas, use whichever responds first).

---

### 2.2 Resilience Patterns (Week 1-2)

**Study:**
- [Circuit Breaker Patterns](../02-components/2.8-resilience-engineering/2.8.2-circuit-breaker-patterns.md) *(new file)*
- [Bulkhead and Isolation Patterns](../02-components/2.8-resilience-engineering/2.8.3-bulkhead-and-isolation-patterns.md) *(new file)*
- [Load Shedding and Backpressure](../02-components/2.8-resilience-engineering/2.8.6-load-shedding-and-backpressure.md) *(new file)*

**Netflix's resilience stack:**
- Hystrix (now deprecated): circuit breaker library
- Hystrix dashboard: real-time circuit breaker monitoring
- Chaos Monkey: randomly kills production instances
- Chaos Kong: kills entire AWS availability zones

**Production-grade circuit breaker configuration:**
```
Closed → Open: 50% error rate over 10-second rolling window
Open → Half-Open: after 5 seconds
Half-Open → Closed: 5 consecutive successful requests
Timeout: 1000ms (not the downstream SLA, your SLA for the dependency)
```

---

### 2.3 Disaster Recovery and Business Continuity (Week 2)

**Study:**
- [Disaster Recovery](../02-components/2.8-resilience-engineering/2.8.5-disaster-recovery-and-business-continuity.md) *(new file)*
- [Multi-Region Active-Active](../01-principles/1.2.6-multi-region-active-active.md)

**RTO vs RPO — know the difference:**
- **RTO (Recovery Time Objective):** How long can the system be down?
- **RPO (Recovery Point Objective):** How much data loss is acceptable?

| Tier | RTO | RPO | Architecture |
|---|---|---|---|
| Tier 0 (critical) | <1 min | Zero | Active-active multi-region |
| Tier 1 (high) | <15 min | <1 min | Active-passive + synchronous replication |
| Tier 2 (medium) | <4 hours | <1 hour | Warm standby + async replication |
| Tier 3 (low) | <24 hours | <24 hours | Cold standby + daily backups |

**Staff exercise:** An e-commerce company has RTO=5 minutes and RPO=30 seconds for the order service. Design the multi-region architecture. What is the data replication strategy? How do you handle in-flight orders during failover?

---

### 2.4 Cascading Failures (Week 2-3)

**Study:**
- [Distributed System Failure Modes](../02-components/2.8-resilience-engineering/2.8.4-distributed-system-failure-modes.md) *(new file)*

**Classic cascading failure scenarios:**
1. **Thundering herd:** Cache expires → 10K requests hit DB simultaneously → DB overwhelmed → more timeouts → more retries → death spiral
   - Fix: Cache stampede protection (probabilistic early expiry, mutex on cache miss)

2. **Retry storm:** Service A retries on failure → service B gets 10x traffic → B fails → A retries more
   - Fix: Exponential backoff with jitter + circuit breaker

3. **Slow consumer cascade:** Kafka consumer slows down → partition lag grows → consumer restarts → reprocesses old messages → more load
   - Fix: Dead letter queue + max retry limit + consumer lag alerting

4. **Connection pool exhaustion:** DB connection pool full → app threads block → HTTP threads block → load balancer health checks fail → LB removes node → remaining nodes take more load → more connection pool exhaustion
   - Fix: Timeout on connection acquisition + circuit breaker + async DB clients

---

## Phase 3: Cross-Cutting Concerns

### 3.1 Data Platform Architecture (Week 1)

**Study:**
- [CQRS Deep Dive](../02-components/2.1-databases/2.1.20-cqrs-deep-dive.md)
- [Event Sourcing](../02-components/2.3-messaging-streaming/2.3.9-event-sourcing-deep-dive.md)
- [Data Modeling for Scale](../02-components/2.1-databases/2.1.6-data-modeling-for-scale.md)

**Data platform evolution at scale:**
```
Stage 1: Single DB (all reads/writes same DB)
Stage 2: Read replicas (separate read path)
Stage 3: CQRS (separate read and write models)
Stage 4: Event sourcing (immutable event log as source of truth)
Stage 5: Data warehouse (Snowflake/BigQuery for analytics)
Stage 6: Data lakehouse (Delta Lake/Iceberg: ACID on object storage)
```

**When to introduce each stage** — most teams jump to stage 4-5 too early. Know the thresholds.

---

### 3.2 Security Architecture (Week 2)

**Study:**
- [Security Fundamentals](../02-components/2.4-security-observability/2.4.1-security-fundamentals.md)
- [OAuth 2.0 & JWT](../02-components/2.4-security-observability/2.4.4-oauth-jwt-deep-dive.md)
- [Service Mesh — mTLS](../02-components/2.0-communication/2.0.6-service-mesh-deep-dive.md)

**Zero-trust architecture principles:**
- Never trust, always verify (even internal services)
- mTLS between every service (service mesh: Istio, Linkerd)
- Least privilege: service A can only call specific endpoints of service B
- Short-lived credentials: tokens expire in minutes, not hours

**Staff question:** You have 300 microservices communicating with each other. How do you implement zero-trust? What is the operational overhead? How do you handle certificate rotation?

---

### 3.3 Cost Optimization at Scale (Week 3)

**Topics to understand (not all covered in-depth in this repo):**

| Cost Driver | Optimization |
|---|---|
| Compute | Spot instances for batch, reserved for baseline, auto-scaling |
| Storage | S3 Intelligent Tiering, delete old logs, compress before storing |
| Data transfer | CDN for static, keep processing close to data |
| Database | Right-size instances, Aurora Serverless for variable load |
| Kafka | Tiered storage (offload old segments to S3) |
| LLM inference | Speculative decoding, quantization (INT8, INT4), caching identical prompts |

**The 80/20 rule of cloud cost:** Usually 2-3 services account for 80% of the bill. Identify them first.

---

### 3.4 AI/ML System Design (Week 4-5)

**Study:**
- [LLM Inference & RAG Architecture](../02-components/2.7-ai-ml-systems/2.7.1-llm-inference-rag-architecture.md)
- [Feature Store](../02-components/2.7-ai-ml-systems/2.7.2-machine-learning-feature-store.md)
- All new 2.7 files (see [AI/ML Systems directory](../02-components/2.7-ai-ml-systems/))
- [Enterprise LLM Copilot Challenge](../03-challenges/3.6.1-llm-rag-copilot-system/)

**ML system design is different from API design:**
- Training pipelines need reproducibility (experiment tracking: MLflow, Weights & Biases)
- Model serving has different SLAs than web serving (batch vs real-time vs streaming)
- Data drift degrades models silently — monitoring is different from API monitoring
- Feature engineering has a feedback loop problem (training vs serving skew)

**Staff-level AI architecture questions:**
- How do you serve a 70B parameter LLM with <100ms p99 latency?
- How do you detect and handle model degradation in production?
- How do you implement A/B testing between two model versions?
- How do you prevent training/serving skew in a feature store?

---

## Phase 4: Real-World Case Studies

### How to Read a Case Study

Don't read passively. For each case study:

1. **State the constraint** — what specific limit forced the architecture change?
2. **Identify the trade-off** — what did they sacrifice to achieve the main goal?
3. **Find the moment of change** — what event triggered the architectural evolution?
4. **Extract the generalizable lesson** — where else does this pattern apply?

Use the [paired case studies](../04-case-studies/README.md) to compare how different systems handle the same constraint.

- [Netflix — Open Connect placement, steering and startup delays](../04-case-studies/netflix-streaming.md)
- [Uber — Spatial search, batched matching and assignment races](../04-case-studies/uber-dispatch.md)
- [Discord — Hot partitions, shared reads and a live database migration](../04-case-studies/discord-messaging.md)
- [Cloudflare — Anycast, tiered caching and a global rule rollout](../04-case-studies/cloudflare-cdn.md)
- [Twitter — Fanout cost, feed freshness and visibility checks](../04-case-studies/twitter-timeline.md)
- [Stripe — PaymentIntent recovery, webhook delivery and fulfillment](../04-case-studies/stripe-payments.md)

---

## Phase 5: Synthesis — Design a Full System From Scratch

### The Staff Engineer Architecture Exercise

Pick a system you've never designed before. Design it without looking at any reference.

**Rules:**
- Spend 30 minutes understanding requirements (write them out, make assumptions explicit)
- Estimate QPS, storage, bandwidth
- Write a one-page architecture narrative (prose, not bullets)
- Then draw the component diagram
- Then identify the top 3 failure modes
- Then describe your monitoring strategy

**After you're done, review:**
- What did you get right?
- What did you get wrong?
- What would you change if you had 10x the scale?
- What if one of your core dependencies disappeared (e.g., Kafka goes down)?

**Suggested systems to try:**
1. A multi-tenant data warehouse (like Snowflake)
2. A global configuration management system (like AWS AppConfig)
3. A distributed tracing system (like Jaeger)
4. A multi-region active-active e-commerce checkout
5. An enterprise RAG system for internal knowledge

---

## Staff Engineer Decision Heuristics

These are judgment calls that separate staff from senior. No formula, just hard-won patterns:

### When to build vs buy

**Build when:**
- The problem is core to your competitive advantage
- Existing solutions have critical gaps for your use case
- You have the team depth to maintain it long-term

**Buy when:**
- Commodity problem (auth, logging, monitoring)
- Build cost > 2 years of licensing cost
- Off-the-shelf solution is 80% of what you need

### When to introduce complexity

**Add a Kafka queue when:**
- You need decoupling between producer and consumer
- Consumer is slower than producer
- You need fan-out to multiple consumers
- You need replay for debugging or backfill

**Don't add Kafka when:**
- Simple synchronous call with <10ms expected latency
- Scale is <1K requests/second
- You'd be the only team maintaining it

### When to shard a database

**Shard when:**
- Write QPS exceeds single-master capacity (>50K writes/sec with indexes)
- Data size exceeds single-node storage with headroom
- Read replicas are maxed out

**Don't shard when:**
- You haven't tuned indexes and query patterns first
- You haven't tried connection pooling (PgBouncer, ProxySQL)
- You haven't tried a caching layer first

---

## Recommended Reading for Staff Engineers

| Book | Key Takeaway |
|---|---|
| "Designing Data-Intensive Applications" (Kleppmann) | The bible of distributed systems — read cover to cover |
| "Site Reliability Engineering" (Google) | Error budgets, SLOs, toil — the operational mindset |
| "The Staff Engineer's Path" (Reilly) | The organizational and influence skills, not just technical |
| "An Elegant Puzzle" (Larson) | Engineering management, but every staff engineer needs this mental model |
| "Release It!" (Nygard) | Stability patterns: circuit breakers, bulkheads, timeouts |

| Paper | Why It Matters |
|---|---|
| Dynamo (Amazon, 2007) | The original eventually consistent key-value store |
| Spanner (Google, 2012) | Globally distributed SQL with external consistency |
| Raft (Ongaro, 2014) | The readable consensus algorithm |
| MapReduce (Google, 2004) | The original batch processing model |
| Kafka (LinkedIn, 2011) | Distributed commit log — still the reference design |

---

*See also: [30-Day Interview Prep](./interview-prep-30-day.md) | [Quick Reference Index](./quick-reference-index.md)*

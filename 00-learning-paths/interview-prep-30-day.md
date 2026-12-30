# 30-Day System Design Interview Prep Plan

> **Target:** SWE / Staff / Principal interviews at FAANG, Big Tech, and high-growth startups.
> **Daily commitment:** 2–3 hours. Adjust pace if you have more or less time.

---

## How to Use This Plan

1. **Study the concept** using the linked files from this repo
2. **Attempt the practice problem** yourself — write your own design before reading the solution
3. **Review the official solution** in the challenge folder and compare your trade-offs
4. **Estimate everything** — no design is complete without QPS, storage, and bandwidth numbers

### What Interviewers Actually Evaluate

| Dimension | What They Look For |
|---|---|
| Requirements gathering | Do you ask the right questions before designing? |
| Estimation | Can you do back-of-envelope math quickly and confidently? |
| Component selection | Do you know what tool fits which job and WHY? |
| Trade-off reasoning | Can you articulate what you're sacrificing in each decision? |
| Bottleneck identification | Do you know where your system will break at scale? |
| Failure handling | Do you think about what happens when things go wrong? |

---

## Week 1: Core Foundations

**Goal:** Build the vocabulary and mental models. Every senior interview question builds on these.

### Day 1 — CAP, Consistency, and Trade-offs

**Study:**
- [CAP Theorem](../01-principles/1.1.1-cap-theorem.md)
- [Data Consistency Models](../01-principles/1.1.4-data-consistency-models.md)
- [PACELC Theorem](../01-principles/1.1.11-pacelc-theorem-consensus.md)

**Key questions to answer before moving on:**
- What does CP vs AP mean in a real database choice?
- When do you pick eventual consistency over strong consistency?
- What is the PACELC extension of CAP and why does it matter more in practice?

**Practice (sketch only, 20 min):** A bank transaction system — which consistency model and why?

---

### Day 2 — Latency, Throughput, and Estimation

**Study:**
- [Latency, Throughput, and Scaling](../01-principles/1.1.2-latency-throughput-scale.md)
- [Back-of-the-Envelope Calculations](../01-principles/1.1.5-back-of-envelope-calculations.md)
- [System Design Reference — Latency Numbers and Formulas](../system-design-reference.md)

**Memorize these numbers (they come up in every interview):**

| Operation | Latency |
|---|---|
| L1 cache reference | 1 ns |
| RAM access | 100 ns |
| SSD random read | 150 µs |
| HDD random read | 10 ms |
| Network round-trip (same DC) | 500 µs |
| Network round-trip (cross-continent) | 150 ms |

**Estimation drills (do all 3):**
1. A system with 100M DAU, each user sends 2 messages/day. What's the write QPS?
2. If each message is 1KB, what's the daily storage needed? Monthly?
3. At 50K QPS read with 100ms cache TTL, how many cache nodes do you need (assuming 10K QPS/node)?

---

### Day 3 — Databases: SQL vs NoSQL

**Study:**
- [RDBMS Deep Dive](../02-components/2.1-databases/2.1.1-rdbms-deep-dive.md)
- [NoSQL Deep Dive](../02-components/2.1-databases/2.1.2-no-sql-deep-dive.md)
- [Database Scaling](../02-components/2.1-databases/2.1.4-database-scaling.md)

**Decision framework to memorize:**

```
Need ACID + complex joins + strong consistency?  → SQL (PostgreSQL, MySQL)
Need massive write scale + schema flexibility?    → NoSQL (Cassandra, DynamoDB)
Need sub-ms reads with simple key access?         → Redis / DynamoDB
Need full-text search?                            → Elasticsearch
Need graph traversals?                            → Neo4j
Need time-series data?                            → InfluxDB / TimescaleDB
Need vector similarity search?                    → Pinecone / Weaviate
```

**Practice:** Design the data model for a Twitter-like system. What tables/collections? What's the write path? What's the read path?

---

### Day 4 — Caching

**Study:**
- [Caching Deep Dive](../02-components/2.2-caching/2.2.1-caching-deep-dive.md)
- [Consistent Hashing](../02-components/2.2-caching/2.2.2-consistent-hashing.md)
- [CDN Deep Dive](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md)

**Caching strategies cheat sheet:**

| Strategy | When to Use | Risk |
|---|---|---|
| Cache-aside (lazy load) | Read-heavy, tolerate stale data | Cache miss on cold start |
| Write-through | Write-heavy, need consistency | Higher write latency |
| Write-behind (async) | Highest write throughput | Risk of data loss |
| Read-through | Simple apps, want transparency | Cache invalidation complexity |

**Key interview insight:** Always explain cache invalidation strategy. This is where most candidates fail.

**Practice:** How would you cache Twitter's home timeline for 500M users? What's the cache key? What's the TTL? How do you invalidate when someone tweets?

---

### Day 5 — Messaging and Async Processing

**Study:**
- [Asynchronous Communication](../02-components/2.3-messaging-streaming/2.3.1-asynchronous-communication.md)
- [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)
- [Advanced Message Queues](../02-components/2.3-messaging-streaming/2.3.3-advanced-message-queues.md)

**Queue vs Stream decision:**

```
Need message delivery to ONE consumer (task queue)?   → RabbitMQ / SQS
Need message replay / multiple consumers?             → Kafka
Need exactly-once processing?                         → Kafka with transactions
Need fan-out pub/sub?                                 → SNS + SQS / Kafka topics
```

**Practice:** Design the notification system for a food delivery app. 5M orders/day. Users get push notifications, SMS, and email. How do you decouple the order service from notification delivery?

---

### Day 6 — Replication and Sharding

**Study:**
- [Replication Strategies](../01-principles/1.1.9-replication-strategies.md)
- [Data Partitioning and Sharding](../01-principles/1.1.8-data-partitioning-sharding.md)

**Sharding decision tree:**

```
Data is small (<500GB)?           → Don't shard, just replicate
Data grows predictably by time?   → Range sharding by timestamp
Data is user-centric?             → Hash sharding by user_id
Need geo-local data?              → Geographic sharding
Data has complex queries?         → Consider directory-based sharding
```

**Common sharding pitfalls to know:**
- Hot partitions (celebrity problem)
- Cross-shard joins (avoid by denormalization)
- Re-sharding complexity (use consistent hashing)

---

### Day 7 — Practice: URL Shortener (Full Design)

**Do this yourself first (45 min), then review:**
- [URL Shortener Solution](../03-challenges/3.1.1-url-shortener/)

**What to cover in your design:**
1. Requirements (read/write ratio, scale, analytics?)
2. Capacity estimation (QPS, storage, bandwidth)
3. Core data model
4. Short URL generation algorithm
5. Read path with caching
6. Write path
7. Failure scenarios

**Success criteria:** Your design handles 100M URL creations/day and 10B redirects/day with <10ms p99 on redirect.

---

## Week 2: Core System Patterns

**Goal:** Master the repeating patterns that appear in 80% of interview problems.

### Day 8 — Load Balancing, API Gateway, DNS

**Study:**
- [Load Balancers Deep Dive](../02-components/2.0-communication/2.0.4-load-balancers-deep-dive.md)
- [API Gateway Deep Dive](../02-components/2.0-communication/2.0.5-api-gateway-deep-dive.md)
- [DNS Deep Dive](../02-components/2.0-communication/2.0.7-dns-deep-dive.md)

**Layer 4 vs Layer 7 LB — know this cold:**

| | L4 (Transport) | L7 (Application) |
|---|---|---|
| Sees | IP + TCP/UDP | HTTP headers, cookies, URL |
| Speed | Faster | Slower |
| Routing | IP + port only | URL-based, A/B testing, auth |
| Use case | Raw TCP, gaming, VoIP | Web APIs, microservices |

---

### Day 9 — Rate Limiting

**Study:**
- [Rate Limiting Algorithms](../02-components/2.5-algorithms/2.5.1-rate-limiting-algorithms.md)
- [Global Rate Limiter Challenge](../03-challenges/3.2.4-global-rate-limiter/)

**Algorithm comparison:**

| Algorithm | Burst Handling | Memory | Accuracy |
|---|---|---|---|
| Token Bucket | Allows bursts | Low | High |
| Leaky Bucket | No bursts | Low | High |
| Fixed Window | Boundary spike | Very low | Medium |
| Sliding Window Log | No spike | High | Exact |
| Sliding Window Counter | Minimal spike | Low | ~99% |

**Interview trap:** "How do you rate limit across multiple API servers?" → Centralized Redis with INCR + TTL.

---

### Day 10 — Auth: OAuth, JWT, SSO

**Study:**
- [OAuth 2.0 & JWT Deep Dive](../02-components/2.4-security-observability/2.4.4-oauth-jwt-deep-dive.md)
- [Authenticator App Challenge](../03-challenges/3.5.7-authenticator-app/)
- [SSO Challenge](../03-challenges/3.5.8-single-sign-on-sso/)

**OAuth 2.0 flows to know:**
- Authorization Code (web apps) — most common
- Client Credentials (service-to-service)
- PKCE (mobile/SPA)

**JWT structure:** `header.payload.signature` — stateless, can't be revoked without a blocklist.

---

### Day 11 — Search and Indexing

**Study:**
- [Elasticsearch Deep Dive](../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md)
- [Indexing and Query Optimization](../02-components/2.1-databases/2.1.5-indexing-and-query-optimization.md)

**When Elasticsearch vs when database full-text search:**
- <1M records, simple search → database full-text (PostgreSQL tsvector)
- >1M records, complex queries, facets, relevance ranking → Elasticsearch
- Need real-time indexing? → Elasticsearch with sync from primary DB

---

### Day 12 — Distributed Transactions and Idempotency

**Study:**
- [Distributed Transactions](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md)
- [Idempotency](../01-principles/1.1.7-idempotency.md)

**Saga pattern — know both variants:**
- Choreography: each service listens for events and reacts (simpler, but harder to track)
- Orchestration: central coordinator tells each service what to do (complex, but visible)

**Idempotency key pattern:**
```
Client generates UUID before first attempt.
Sends UUID with every retry.
Server checks if UUID seen before: return cached result.
If not seen: process + store result with UUID.
```

---

### Day 13 — Observability

**Study:**
- [Observability](../02-components/2.4-security-observability/2.4.2-observability.md)
- [Distributed Tracing Deep Dive](../02-components/2.4-security-observability/2.4.6-distributed-tracing-deep-dive.md)
- [Prometheus & Grafana](../02-components/2.4-security-observability/2.4.3-prometheus-grafana-deep-dive.md)

**The three pillars — always mention in designs:**
- **Logs** → what happened (ELK Stack, CloudWatch Logs)
- **Metrics** → how healthy is the system (Prometheus + Grafana, Datadog)
- **Traces** → where did a specific request spend time (Jaeger, Zipkin, OpenTelemetry)

---

### Day 14 — Practice: Twitter/X Timeline (Full Design)

**Do yourself first (45 min), then review:**
- [Twitter Timeline Solution](../03-challenges/3.2.1-twitter-timeline/)

**Key design decision:** Fanout on write vs fanout on read.
- Fanout-on-write: pre-compute feeds on tweet creation → fast reads, expensive for celebrity accounts
- Fanout-on-read: compute feed at read time → slow reads, works for large follower graphs
- Hybrid: fanout-on-write for regular users, fanout-on-read for celebrities (Twitter's actual approach)

---

## Week 3: Advanced and Enterprise Systems

**Goal:** Handle the hard problems. These separate senior from staff-level candidates.

### Day 15 — Real-Time and WebSockets

**Study:**
- [Real-Time Communication](../02-components/2.0-communication/2.0.3-real-time-communication.md)
- [Live Chat System Challenge](../03-challenges/3.3.1-live-chat-system/)

**WebSocket vs SSE vs Long Polling:**

| | WebSocket | SSE | Long Polling |
|---|---|---|---|
| Direction | Bidirectional | Server→Client only | Server→Client |
| Protocol | WS / WSS | HTTP | HTTP |
| Reconnect | Manual | Auto | Auto |
| Use case | Chat, gaming, trading | Live feeds, notifications | Simple push |

**Stateful connection problem:** WebSocket connections are sticky to one server. Use Redis pub/sub or Kafka to route messages between servers.

---

### Day 16 — Recommendation Systems

**Study:**
- [Recommendation System Challenge](../03-challenges/3.4.4-recommendation-system/)

**Core ML approaches to know at HLD level:**
- Collaborative filtering: users with similar behavior → similar recommendations
- Content-based: item features → similar items
- Two-tower model: embed users and items, find nearest neighbors in embedding space
- Matrix factorization: ALS algorithm (Netflix Prize winner)

**Key engineering challenge:** Pre-computing recommendations vs online serving. What TTL for pre-computed recs?

---

### Day 17 — Payment and Financial Systems

**Study:**
- [Payment Gateway Challenge](../03-challenges/3.5.1-payment-gateway/)

**Non-negotiables in payment design:**
- Idempotency keys on every payment API call
- Double-spend prevention (optimistic locking or Redis atomic decrement)
- Exactly-once delivery through the payment processor
- Audit log for every state change (append-only)
- PCI-DSS scope isolation (never store raw card numbers)

---

### Day 18 — Video Streaming

**Study:**
- [Video Streaming System Challenge](../03-challenges/3.4.8-video-streaming-system/)

**Key components every interviewer expects:**
- Encoding pipeline (FFmpeg, multiple resolutions, adaptive bitrate)
- CDN with edge caching for segments
- HLS/DASH for adaptive streaming
- Manifests for playlist management
- DRM for content protection

---

### Day 19 — Geospatial Systems

**Study:**
- [Uber Ride Matching Challenge](../03-challenges/3.3.2-uber-ride-matching/)
- [Yelp/Google Maps Challenge](../03-challenges/3.5.6-yelp-google-maps/)

**Geospatial indexing options:**
- **Geohash:** Encode lat/lon into a string prefix. Nearby = shared prefix. Used in Uber.
- **QuadTree:** Recursive spatial subdivision. Good for point queries.
- **H3 (Uber's hex grid):** Uniform cells, great for density analysis.
- **R-Tree:** Database-level spatial index (PostGIS).

**Rule:** For "find nearby X" problems, always reach for geohash + Redis GEORADIUS first.

---

### Day 20 — AI/ML System Design

**Study:**
- [LLM Inference & RAG Architecture](../02-components/2.7-ai-ml-systems/2.7.1-llm-inference-rag-architecture.md)
- [Feature Store](../02-components/2.7-ai-ml-systems/2.7.2-machine-learning-feature-store.md)
- [LLM RAG Copilot Challenge](../03-challenges/3.6.1-llm-rag-copilot-system/)

**RAG system components (know this for 2024/2025 interviews):**
```
User query
  → Embedding model (convert to vector)
  → Vector DB search (ANN search: HNSW)
  → Retrieve top-K chunks
  → Prompt: [System context] + [retrieved chunks] + [user query]
  → LLM inference
  → Streamed response
```

**LLM serving numbers:**
- GPT-4 scale: ~175B params, needs ~350GB VRAM (FP16)
- Llama-3-70B: needs ~140GB VRAM (FP16)
- KV cache: grows linearly with context length — this is the memory bottleneck

---

### Day 21 — Practice: Design Uber / Ride Sharing (Full Design)

**Do yourself first (45 min), then review:**
- [Uber Ride Matching Solution](../03-challenges/3.3.2-uber-ride-matching/)

**Coverage checklist:**
- Driver location updates (high-frequency writes)
- Matching algorithm (geospatial search)
- Fare calculation
- Real-time tracking during ride
- Surge pricing system
- Reliability: what if matching server crashes mid-ride?

---

## Week 4: Mock Interviews and Weak Area Repair

**Goal:** Simulate real conditions. Time pressure and oral explanation expose gaps that studying alone doesn't.

### Day 22 — Mock Interview #1 (Medium difficulty)

**Pick one at random from this list:**
- Design a Notification Service
- Design a Distributed Rate Limiter
- Design a Distributed Cache

**Rules:**
- Set a 45-minute timer
- Speak out loud or write in a doc as if explaining to an interviewer
- No looking at solutions until the timer ends
- After: compare your trade-off decisions with the solution files

---

### Day 23 — Mock Interview #2 (Hard)

**Pick one:**
- Design a Video Streaming System
- Design a Payment Gateway
- Design a Live Chat System

---

### Day 24 — Mock Interview #3 (Expert)

**Pick one:**
- Design a Stock Exchange
- Design an Enterprise LLM Copilot
- Design a Distributed Monitoring System

---

### Day 25 — Estimation Blitz

**Run through these fast (5–7 min each):**

1. YouTube: 500 hours of video uploaded/minute. How much storage per day at 1 Gbps encoding?
2. Twitter: 500M tweets/day at 280 chars. What's the daily write throughput?
3. Uber: 10M rides/day, driver location update every 5 seconds. What's the write QPS for location service?
4. WhatsApp: 100B messages/day, average 1KB/message. What's the storage growth per year?
5. Netflix: 200M subscribers, 2 hours average streaming/day at 5 Mbps. What's the total bandwidth served?

**Answers (verify yours):**
1. 500hr × 60min × 60sec × 1Gbps ÷ 8 = ~225 TB/day
2. 500M × 280 bytes ÷ 86,400 = ~1.6 GB/sec = 1.6 Gbps
3. 10M rides × 1 driver per ride ÷ 86,400 sec × 12 updates/min = ~1,400 QPS
4. 100B × 1KB = 100 TB/day × 365 = ~36.5 PB/year
5. 200M × 2hr × 5 Mbps ÷ 8 ÷ 86,400 ≈ 290 GB/sec ≈ 2.3 Tbps

---

### Day 26 — Anti-Patterns Review

**Common mistakes that fail candidates:**

| Anti-Pattern | Why It Fails | Fix |
|---|---|---|
| Jump to solution before requirements | Interviewer doesn't know if you can listen | Always spend 3-5 min on requirements |
| Monolithic "single database" design | Shows no scale thinking | Always explain read/write split at minimum |
| Ignore cache invalidation | Shows shallow caching knowledge | Always state TTL + invalidation strategy |
| No failure handling | Production systems fail constantly | Add retry, circuit breaker, fallback for every external call |
| Miss the back-of-envelope | Interviewer can't evaluate if design is right-sized | Estimate QPS, storage, bandwidth before architecture |
| Over-engineer a simple problem | Shows poor judgment | Match complexity to stated scale |
| Use buzzwords without depth | "We'll use Kafka" without explaining why | Always say why over alternatives |

---

### Day 27 — Consensus, Locking, Coordination

**Study (if not covered earlier):**
- [Consensus Algorithms (Raft/Paxos)](../02-components/2.5-algorithms/2.5.2-consensus-algorithms.md)
- [Distributed Locking](../02-components/2.5-algorithms/2.5.3-distributed-locking.md)
- [Distributed ID Generator Challenge](../03-challenges/3.1.3-distributed-id-generator/)

**When distributed locks come up:**
- Flash sale inventory decrement → Redis SETNX + TTL + Lua script
- Leader election → ZooKeeper / etcd / Raft
- Preventing double payment → Idempotency key in DB (simpler than locks)

---

### Day 28 — Real-World Case Studies

Pick two cases from the [case study index](../04-case-studies/README.md). Try each interview drill before reading the worked answer.

| Case | Practice task |
|---|---|
| [Netflix](../04-case-studies/netflix-streaming.md) | Separate playback setup from media delivery. Estimate the cost of losing local capacity. |
| [Uber](../04-case-studies/uber-dispatch.md) | Compare two rider assignments. Explain how to reject a late acceptance. |
| [Discord](../04-case-studies/discord-messaging.md) | Distinguish repeated reads of one message from many reads of different messages. |
| [Cloudflare](../04-case-studies/cloudflare-cdn.md) | Estimate cold-cache traffic and explain when rerouting cannot help. |
| [Twitter](../04-case-studies/twitter-timeline.md) | Compare preparing a feed on publish with merging posts when a reader arrives. |
| [Stripe](../04-case-studies/stripe-payments.md) | Trace an unknown payment outcome and prevent a duplicate shipment. |

---

### Day 29 — Failure Modes and Resilience

**Study:**
- [Failure Modes and Fault Tolerance](../01-principles/1.1.6-failure-modes-fault-tolerance.md)
- [Chaos Engineering & Resilience](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md)

**Resilience patterns every design should include:**

| Pattern | What It Solves |
|---|---|
| Circuit Breaker | Stops cascading failures when downstream is slow |
| Retry with Exponential Backoff | Handles transient failures without hammering a struggling service |
| Bulkhead | Isolates failures to one part of the system (thread pools, connection pools) |
| Timeout | Prevents one slow dependency from blocking everything |
| Health Check + Auto-Restart | Kubernetes liveness/readiness probes |
| Dead Letter Queue | Preserves messages that failed to process |

---

### Day 30 — Final Mock + Confidence Review

**Final mock interview (pick the problem you avoided most).**

**Before the interview, review:**

1. **Estimation formulas** (from [System Design Reference](../system-design-reference.md))
2. **Decision tables** (SQL vs NoSQL, Queue vs Stream, Cache strategy)
3. **Your standard opening** — practice saying:
   > "Let me start by clarifying requirements. What's the expected scale? Who are the users? What's the read/write ratio? What's the latency requirement?"

4. **Your standard closing** — always mention:
   - Monitoring and alerting
   - Future scaling plan
   - What you would do differently if you had more time

---

## Quick Decision Reference Card

Print this or keep it visible during prep:

```
DATABASES
├── Need ACID + joins        → PostgreSQL
├── Need write scale         → Cassandra / DynamoDB
├── Need sub-ms reads        → Redis
├── Need full-text search    → Elasticsearch
├── Need vectors (AI)        → Pinecone / Weaviate
└── Need time-series         → InfluxDB / TimescaleDB

MESSAGING
├── Task queue (1 consumer)  → SQS / RabbitMQ
├── Event stream (replay)    → Kafka
└── Fan-out pub/sub          → SNS / Kafka topics

CACHING
├── Object cache             → Redis / Memcached
├── Static assets            → CDN (CloudFront)
└── Database query cache     → Redis (application-level)

LOAD BALANCING
├── L4 (TCP/UDP)             → HAProxy / NLB
└── L7 (HTTP)                → Nginx / ALB

GEOSPATIAL
├── Radius search            → Geohash + Redis GEORADIUS
├── Region density           → H3 hex grid
└── Complex polygons         → PostGIS R-Tree
```

---

## Study Time Allocation (If You Have Less Than 30 Days)

| Time Available | Focus On |
|---|---|
| 1 week | Days 1-7 (foundations) + 3 practice problems |
| 2 weeks | Days 1-14 + 5 practice problems |
| 3 weeks | Days 1-21 + 8 practice problems + 2 mocks |
| 4 weeks | Full 30-day plan |

---

*See also: [Staff Engineer Track](./staff-engineer-track.md) | [Quick Reference Index](./quick-reference-index.md)*

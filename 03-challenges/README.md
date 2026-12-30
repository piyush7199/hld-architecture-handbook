# System design challenges

Choose one of the 38 challenges below. Start with its quick overview and answer the interview question before reading the solution. In the full design, trace one request and predict what happens if a dependency fails halfway through.

## How to use a challenge

| Question | Guide |
|---|---|
| What must the system guarantee? | `README.md` covers requirements, scale, architecture and a failure exercise. |
| Can I explain it in an interview? | `quick-overview.md` opens with a question and a worked answer. |
| Which component owns each piece of state? | `hld-diagram.md` maps components and data flow. |
| What happens when messages arrive late or twice? | `sequence-diagrams.md` shows operation order and recovery. |
| When would another approach work better? | `this-over-that.md` compares design options. |
| How does the critical operation work? | `pseudocode.md` walks through the algorithm. |

## Challenge roadmap

### 🟢 Easy Challenges (Core Scale, Caching, & ID Generation)

| ID | Challenge | Domain | Core Architectural Trade-offs |
| :--- | :--- | :--- | :--- |
| **3.1.1** | **[Design a URL Shortener](./3.1.1-url-shortener/)** · [Quick overview](./3.1.1-url-shortener/quick-overview.md) | Web Scale | Base62 Encoding vs. MD5 Hashing; 301 Permanent vs. 302 Temporary Redirects; Sharding by Alias vs. User ID. |
| **3.1.2** | **[Design a Distributed Cache](./3.1.2-distributed-cache/)** · [Quick overview](./3.1.2-distributed-cache/quick-overview.md) | Caching | Consistent Hashing with Virtual Nodes vs. Fixed Slots; LRU vs. LFU Eviction; Cache Stampede XFetch Algorithm. |
| **3.1.3** | **[Design a Distributed ID Generator](./3.1.3-distributed-id-generator/)** · [Quick overview](./3.1.3-distributed-id-generator/quick-overview.md) | Core Infra | Snowflake 64-bit ID Layout vs. UUIDv4 vs. DB Auto-Increment; Clock drift handling via etcd leases. |

---

### 🟡 Medium Challenges (Asynchrony, Feeds, Microservices, & Geo-Spatial)

| ID | Challenge | Domain | Core Architectural Trade-offs |
| :--- | :--- | :--- | :--- |
| **3.2.1** | **[Design a Twitter/X Timeline](./3.2.1-twitter-timeline/)** · [Quick overview](./3.2.1-twitter-timeline/quick-overview.md) | Social Feed | Fanout-on-Write for normal users vs. Fanout-on-Read for celebrity users; Redis timeline caching hierarchy. |
| **3.2.2** | **[Design a Notification Service](./3.2.2-notification-service/)** · [Quick overview](./3.2.2-notification-service/quick-overview.md) | Messaging | Multi-channel provider fallback; WebSockets vs. Push Notifications; DLQ retry exponential backoff. |
| **3.2.3** | **[Design a Distributed Web Crawler](./3.2.3-web-crawler/)** · [Quick overview](./3.2.3-web-crawler/quick-overview.md) | Web Scale | URL Frontier host-based politeness delay queues; Bloom Filters vs. Cuckoo Filters for URL deduplication. |
| **3.2.4** | **[Design a Global Rate Limiter](./3.2.4-global-rate-limiter/)** · [Quick overview](./3.2.4-global-rate-limiter/quick-overview.md) | Security | Local L1 Memory Cache + Remote Redis L2 Lua script; Token Bucket vs. Sliding Window Counter under bursty load. |

---

### 🔴 Hard & Enterprise Challenges (Consistency, Low Latency, Consensus, AI & Real-Time)

| ID | Challenge | Domain | Core Architectural Trade-offs |
| :--- | :--- | :--- | :--- |
| **3.3.1** | **[Design a Live Chat System](./3.3.1-live-chat-system/)** · [Quick overview](./3.3.1-live-chat-system/quick-overview.md) | Real-Time | WebSockets vs. Long Polling; Cassandra Wide-Column (`chat_id, message_id DESC`) vs. RDBMS; Monotonic sequence ordering. |
| **3.3.2** | **[Design Uber/Lyft Ride Matching](./3.3.2-uber-ride-matching/)** · [Quick overview](./3.3.2-uber-ride-matching/quick-overview.md) | Real-Time Geo | S2 Geometry / Geohash spatial index partitioning vs. R-Tree; Driver location stream processing via Kafka & Redis Geo. |
| **3.3.3** | **[Design an E-Commerce Flash Sale](./3.3.3-flash-sale/)** · [Quick overview](./3.3.3-flash-sale/quick-overview.md) | E-Commerce | Atomic Redis DECR with Inventory Sub-Counter Sharding (10 sub-buckets); Saga pattern orchestration vs. 2PC. |
| **3.3.4** | **[Design a Distributed Database](./3.3.4-distributed-database/)** · [Quick overview](./3.3.4-distributed-database/quick-overview.md) | Storage Engine | Raft Consensus leader election; Multi-Version Concurrency Control (MVCC) snapshot isolation; Range vs. Hash Sharding. |
| **3.4.1** | **[Design a Stock Exchange Matching Engine](./3.4.1-stock-exchange/)** · [Quick overview](./3.4.1-stock-exchange/quick-overview.md) | Low Latency | LMAX Disruptor RingBuffer lock-free processing (<100µs p99); Red-Black tree price-time priority; DPDK Kernel Bypass. |
| **3.4.2** | **[Design a Global News Feed](./3.4.2-news-feed/)** · [Quick overview](./3.4.2-news-feed/quick-overview.md) | Big Data | Real-Time Feature Store + LSH (Locality Sensitive Hashing) deduplication; Kappa stream vs. Lambda batch architecture. |
| **3.4.3** | **[Design a Distributed Monitoring System](./3.4.3-monitoring-system/)** · [Quick overview](./3.4.3-monitoring-system/quick-overview.md) | Observability | Delta-of-Delta encoding (Gorilla compression) for time-series; M3DB TSDB high-cardinality label indexing. |
| **3.4.4** | **[Design a Recommendation System](./3.4.4-recommendation-system/)** · [Quick overview](./3.4.4-recommendation-system/quick-overview.md) | ML & AI | Candidate Generation (FAISS Approximate Nearest Neighbors) + Candidate Scoring (Deep & Cross Network) 2-stage pipeline. |
| **3.4.5** | **[Design a Stock Brokerage Platform](./3.4.5-stock-brokerage/)** · [Quick overview](./3.4.5-stock-brokerage/quick-overview.md) | Fintech | FIX Protocol gateway integration; Event Sourcing for audit ledgers; Redis quotes push engine. |
| **3.4.6** | **[Design a Collaborative Editor](./3.4.6-collaborative-editor/)** · [Quick overview](./3.4.6-collaborative-editor/quick-overview.md) | Real-Time | Conflict-free Replicated Data Types (CRDT) vs. Operational Transformation (OT) for decentralized vs. centralized sync. |
| **3.4.7** | **[Design an Online Code Editor / Judge](./3.4.7-online-code-judge/)** · [Quick overview](./3.4.7-online-code-judge/quick-overview.md) | Compute | Linux Cgroups v2 & Docker Seccomp container isolation; CPU/RAM/pids limit enforcement; Priority execution queues. |
| **3.4.8** | **[Design a Video Streaming System](./3.4.8-video-streaming-system/)** · [Quick overview](./3.4.8-video-streaming-system/quick-overview.md) | Media | Adaptive Bitrate Streaming (DASH / HLS); CDN edge caching hierarchy; Parallel video chunk encoding pipeline. |
| **3.5.1** | **[Design a Payment Gateway](./3.5.1-payment-gateway/)** · [Quick overview](./3.5.1-payment-gateway/quick-overview.md) | Fintech | Two-Phase Commit vs. Saga orchestrator; Idempotency key state machine (`PENDING` $\rightarrow$ `COMPLETED`); HMAC webhook signatures. |
| **3.5.2** | **[Design Ad Click Aggregator](./3.5.2-ad-click-aggregator/)** · [Quick overview](./3.5.2-ad-click-aggregator/quick-overview.md) | AdTech | Sliding window aggregation in Apache Flink; Exactly-once processing via two-phase commit sinks; Bot click filtering. |
| **3.5.3** | **[Design YouTube Top K Algorithm](./3.5.3-youtube-top-k/)** · [Quick overview](./3.5.3-youtube-top-k/quick-overview.md) | Algorithms | Heavy-Hitters Count-Min Sketch + Min-Heap algorithm vs. Redis Sorted Sets with time-decay functions ($S = V / (T+2)^G$). |
| **3.5.4** | **[Design Instagram/Pinterest Feed](./3.5.4-instagram-pinterest-feed/)** · [Quick overview](./3.5.4-instagram-pinterest-feed/quick-overview.md) | Social Media | Media transcoding & CDN push; Graph-based recommendation merge for heterogeneous media types. |
| **3.5.5** | **[Design Live Commenting](./3.5.5-live-commenting/)** · [Quick overview](./3.5.5-live-commenting/quick-overview.md) | Streaming | Mass fanout WebSockets with adaptive rate throttling (sampling comments under 100K/sec burst). |
| **3.5.6** | **[Design Yelp / Google Maps](./3.5.6-yelp-google-maps/)** · [Quick overview](./3.5.6-yelp-google-maps/quick-overview.md) | Geo-Spatial | Hierarchical Geohash spatial indexing vs. H3 Hexagonal; 8-neighbor cell querying for boundary resolution. |
| **3.5.7** | **[Design Authenticator App](./3.5.7-authenticator-app/)** · [Quick overview](./3.5.7-authenticator-app/quick-overview.md) | Security | Time-based One-Time Password (TOTP, RFC 6238) algorithm; HMAC-SHA1 counter calculation; Clock skew tolerance. |
| **3.5.8** | **[Design Single Sign-On (SSO) System](./3.5.8-single-sign-on-sso/)** · [Quick overview](./3.5.8-single-sign-on-sso/quick-overview.md) | Identity | OAuth 2.0 Authorization Code Grant with PKCE vs. SAML 2.0; OIDC JWT token validation; Silent refresh rotation. |
| **3.6.1** | **[Design Enterprise LLM & RAG Copilot](./3.6.1-llm-rag-copilot-system/)** · [Quick overview](./3.6.1-llm-rag-copilot-system/quick-overview.md) | GenAI | vLLM Continuous Batching; PagedAttention KV Cache block allocation; Hybrid HNSW+BM25 Search; RBAC ACL Vector Filtering. |

---

### 🟣 Applied systems and infrastructure

| ID | Challenge | Domain | Core Architectural Trade-offs |
| :--- | :--- | :--- | :--- |
| **3.7.1** | **[Design a File Storage System](./3.7.1-file-storage-system/)** · [Quick overview](./3.7.1-file-storage-system/quick-overview.md) | Storage | Content-addressed chunk deduplication (SHA-256); Block-level delta sync; WebSocket push vs. polling; Conflict copy resolution. |
| **3.7.2** | **[Design a Distributed Job Scheduler](./3.7.2-job-scheduler/)** · [Quick overview](./3.7.2-job-scheduler/quick-overview.md) | Infrastructure | etcd leader election; DB optimistic lock claiming; At-least-once + idempotent handlers; Kafka replay vs. SQS; 1-second polling. |
| **3.7.3** | **[Design a Fraud Detection System](./3.7.3-fraud-detection/)** · [Quick overview](./3.7.3-fraud-detection/quick-overview.md) | ML / Fintech | Rules engine (blocklist, velocity) + ML ensemble (GBT + NN); Redis INCR for velocity features; Allow REVIEW vs. block; Weekly retraining. |
| **3.7.4** | **[Design a Search Engine](./3.7.4-search-engine/)** · [Quick overview](./3.7.4-search-engine/quick-overview.md) | Search | Inverted index vs. vector index; BM25 relevance scoring; Scatter-gather distributed query; Lucene segments and merging. |
| **3.7.5** | **[Design an E-Commerce Checkout](./3.7.5-ecommerce-checkout/)** · [Quick overview](./3.7.5-ecommerce-checkout/quick-overview.md) | Commerce | Conditional stock reservations, payment reconciliation and idempotent fulfillment |
| **3.7.6** | **[Design a Log Aggregation System](./3.7.6-log-aggregation/)** · [Quick overview](./3.7.6-log-aggregation/quick-overview.md) | Observability | Redaction before buffering, independent checkpoints and tiered search |
| **3.7.7** | **[Design an API Gateway](./3.7.7-api-gateway/)** · [Quick overview](./3.7.7-api-gateway/quick-overview.md) | Infrastructure | Route snapshots, authorization, quota algorithms and bounded retries |
| **3.7.8** | **[Design a Multiplayer Game Backend](./3.7.8-multiplayer-game-backend/)** · [Quick overview](./3.7.8-multiplayer-game-backend/quick-overview.md) | Gaming | Authoritative simulation, prediction and snapshot recovery |
| **3.7.9** | **[Design an IoT Data Ingestion System](./3.7.9-iot-data-ingestion/)** · [Quick overview](./3.7.9-iot-data-ingestion/quick-overview.md) | IoT | MQTT delivery, offline replay and event-time alerts |
| **3.7.10** | **[Design a Distributed Task Queue](./3.7.10-distributed-task-queue/)** · [Quick overview](./3.7.10-distributed-task-queue/quick-overview.md) | Infrastructure | Fair scheduling, renewable leases and idempotent effects |

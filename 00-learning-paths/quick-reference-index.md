# Quick Reference Index

> Fast lookup: find any topic in this repo in under 10 seconds.
> Grouped by the question you're trying to answer.

---

## "Which database should I use?"

| Situation | Go To |
|---|---|
| Need ACID transactions + complex joins | [RDBMS Deep Dive](../02-components/2.1-databases/2.1.1-rdbms-deep-dive.md) |
| Need massive write scale + schema flexibility | [NoSQL Deep Dive](../02-components/2.1-databases/2.1.2-no-sql-deep-dive.md) |
| Need sub-millisecond reads | [Redis Deep Dive](../02-components/2.1-databases/2.1.11-redis-deep-dive.md) |
| Need full-text search | [Elasticsearch Deep Dive](../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md) |
| Need graph traversals | [Neo4j Deep Dive](../02-components/2.1-databases/2.1.14-neo4j-deep-dive.md) |
| Need columnar analytics (OLAP) | [ClickHouse Deep Dive](../02-components/2.1-databases/2.1.15-clickhouse-deep-dive.md) |
| Need object/blob storage | [Object Storage Deep Dive](../02-components/2.1-databases/2.1.16-object-storage-deep-dive.md) |
| Need time-series data | [Time Series Databases](../02-components/2.1-databases/2.1.17-time-series-databases-deep-dive.md) |
| Need vector/semantic search (AI) | [Vector Databases Deep Dive](../02-components/2.1-databases/2.1.18-vector-databases-deep-dive.md) |
| Need global SQL with consistency | [Distributed SQL Databases](../02-components/2.1-databases/2.1.19-distributed-sql-databases-deep-dive.md) |
| Need document storage + aggregations | [MongoDB Deep Dive](../02-components/2.1-databases/2.1.10-mongodb-deep-dive.md) |
| Need wide-column, write-heavy, global | [Cassandra Deep Dive](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md) |
| Need serverless NoSQL on AWS | [DynamoDB Deep Dive](../02-components/2.1-databases/2.1.12-dynamodb-deep-dive.md) |

---

## "How do I handle X at scale?"

| Problem | Go To |
|---|---|
| Handle 100M+ users with one database | [Database Scaling](../02-components/2.1-databases/2.1.4-database-scaling.md) |
| Shard data across nodes | [Data Partitioning and Sharding](../01-principles/1.1.8-data-partitioning-sharding.md) |
| Replicate data across regions | [Replication Strategies](../01-principles/1.1.9-replication-strategies.md) |
| Cache reads to reduce DB load | [Caching Deep Dive](../02-components/2.2-caching/2.2.1-caching-deep-dive.md) |
| Distribute cache across nodes | [Consistent Hashing](../02-components/2.2-caching/2.2.2-consistent-hashing.md) |
| Serve static assets globally | [CDN Deep Dive](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md) |
| Distribute traffic across servers | [Load Balancers Deep Dive](../02-components/2.0-communication/2.0.4-load-balancers-deep-dive.md) |
| Rate-limit API traffic | [Rate Limiting Algorithms](../02-components/2.5-algorithms/2.5.1-rate-limiting-algorithms.md) |
| Generate IDs across distributed nodes | [Distributed ID Generator Challenge](../03-challenges/3.1.3-distributed-id-generator/) |
| Handle multi-region active-active | [Multi-Region Active-Active](../01-principles/1.2.6-multi-region-active-active.md) |

---

## "How do I handle failures?"

| Problem | Go To |
|---|---|
| Prevent cascading failures | [Chaos Engineering & Resilience](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md) |
| Understand failure modes | [Failure Modes and Fault Tolerance](../01-principles/1.1.6-failure-modes-fault-tolerance.md) |
| Implement circuit breakers | [Circuit Breaker Patterns](../02-components/2.8-resilience-engineering/2.8.2-circuit-breaker-patterns.md) |
| Isolate failures between components | [Bulkhead and Isolation Patterns](../02-components/2.8-resilience-engineering/2.8.3-bulkhead-and-isolation-patterns.md) |
| Handle overload gracefully | [Load Shedding and Backpressure](../02-components/2.8-resilience-engineering/2.8.6-load-shedding-and-backpressure.md) |
| Design for disaster recovery | [Disaster Recovery](../02-components/2.8-resilience-engineering/2.8.5-disaster-recovery-and-business-continuity.md) |
| Understand distributed failure patterns | [Distributed Failure Modes](../02-components/2.8-resilience-engineering/2.8.4-distributed-system-failure-modes.md) |
| Handle message loss / duplicate delivery | [Message Delivery Guarantees](../01-principles/1.1.10-message-delivery-guarantees.md) |
| Handle retried API calls safely | [Idempotency](../01-principles/1.1.7-idempotency.md) |

---

## "How do I design messaging/async systems?"

| Problem | Go To |
|---|---|
| Understand queues vs streams | [Asynchronous Communication](../02-components/2.3-messaging-streaming/2.3.1-asynchronous-communication.md) |
| Use Kafka correctly | [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md) |
| Choose between RabbitMQ, SQS, SNS | [Advanced Message Queues](../02-components/2.3-messaging-streaming/2.3.3-advanced-message-queues.md) |
| Handle distributed transactions | [Distributed Transactions](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md) |
| Choose batch vs streaming | [Batch vs Stream Processing](../02-components/2.3-messaging-streaming/2.3.5-batch-vs-stream-processing.md) |
| Understand push vs pull patterns | [Push vs Pull Data Flow](../02-components/2.3-messaging-streaming/2.3.6-push-vs-pull-data-flow.md) |
| Process streams with Flink | [Apache Flink Deep Dive](../02-components/2.3-messaging-streaming/2.3.8-apache-flink-deep-dive.md) |
| Process batch data with Spark | [Apache Spark Deep Dive](../02-components/2.3-messaging-streaming/2.3.7-apache-spark-deep-dive.md) |
| Use event sourcing | [Event Sourcing Deep Dive](../02-components/2.3-messaging-streaming/2.3.9-event-sourcing-deep-dive.md) |

---

## "How do I design APIs?"

| Problem | Go To |
|---|---|
| Choose REST vs gRPC vs GraphQL | [API Communication Styles](../02-components/2.0-communication/2.0.2-api-communication-styles.md) |
| Design REST APIs correctly | [REST API Design Best Practices](../02-components/2.9-api-schema-design/2.9.2-rest-api-design-best-practices.md) |
| Use gRPC and Protobuf | [gRPC and Protobuf Deep Dive](../02-components/2.9-api-schema-design/2.9.4-grpc-and-protobuf-deep-dive.md) |
| Design GraphQL schemas | [GraphQL Schema Design](../02-components/2.9-api-schema-design/2.9.3-graphql-schema-design.md) |
| Handle schema evolution / versioning | [API Design & Schema Evolution](../02-components/2.9-api-schema-design/2.9.1-api-design-schema-evolution.md) |
| Build real-time connections | [Real-Time Communication](../02-components/2.0-communication/2.0.3-real-time-communication.md) |
| Understand TCP, UDP, WebSocket, HTTP/2 | [Foundational Communication Protocols](../02-components/2.0-communication/2.0.1-foundational-communication-protocols.md) |
| Design an API gateway | [API Gateway Deep Dive](../02-components/2.0-communication/2.0.5-api-gateway-deep-dive.md) |

---

## "How do I handle auth/security?"

| Problem | Go To |
|---|---|
| Understand authn vs authz, TLS basics | [Security Fundamentals](../02-components/2.4-security-observability/2.4.1-security-fundamentals.md) |
| Implement OAuth 2.0 / JWT / OIDC | [OAuth 2.0 & JWT Deep Dive](../02-components/2.4-security-observability/2.4.4-oauth-jwt-deep-dive.md) |
| Design a full auth system | [Authenticator App Challenge](../03-challenges/3.5.7-authenticator-app/) |
| Design SSO across multiple apps | [SSO Challenge](../03-challenges/3.5.8-single-sign-on-sso/) |
| Secure service-to-service calls | [Service Mesh — mTLS](../02-components/2.0-communication/2.0.6-service-mesh-deep-dive.md) |

---

## "How do I monitor and debug production systems?"

| Problem | Go To |
|---|---|
| Understand logs, metrics, traces | [Observability](../02-components/2.4-security-observability/2.4.2-observability.md) |
| Set up metrics and dashboards | [Prometheus & Grafana Deep Dive](../02-components/2.4-security-observability/2.4.3-prometheus-grafana-deep-dive.md) |
| Centralize logs | [ELK Stack & Logging](../02-components/2.4-security-observability/2.4.5-elk-stack-logging-deep-dive.md) |
| Trace requests across microservices | [Distributed Tracing Deep Dive](../02-components/2.4-security-observability/2.4.6-distributed-tracing-deep-dive.md) |
| Design a monitoring system | [Monitoring System Challenge](../03-challenges/3.4.3-monitoring-system/) |

---

## "How do I design AI/ML systems?"

| Problem | Go To |
|---|---|
| Serve LLMs with low latency | [LLM Inference & RAG Architecture](../02-components/2.7-ai-ml-systems/2.7.1-llm-inference-rag-architecture.md) |
| Build a RAG system | [RAG System Design](../02-components/2.7-ai-ml-systems/2.7.3-rag-system-design.md) |
| Manage ML features consistently | [Feature Store](../02-components/2.7-ai-ml-systems/2.7.2-machine-learning-feature-store.md) |
| Fine-tune and deploy LLMs | [LLM Fine-Tuning Systems](../02-components/2.7-ai-ml-systems/2.7.4-llm-fine-tuning-systems.md) |
| Build ML serving infrastructure | [AI Inference Serving Systems](../02-components/2.7-ai-ml-systems/2.7.5-ai-inference-serving-systems.md) |
| Build MLOps pipelines | [MLOps Pipeline Architecture](../02-components/2.7-ai-ml-systems/2.7.6-mlops-pipeline-architecture.md) |
| Implement semantic search | [Embedding & Semantic Search](../02-components/2.7-ai-ml-systems/2.7.7-embedding-and-semantic-search.md) |
| Build AI safety / guardrails | [AI Safety & Guardrails](../02-components/2.7-ai-ml-systems/2.7.8-ai-safety-guardrails-systems.md) |
| Design multimodal AI systems | [Multimodal AI Systems](../02-components/2.7-ai-ml-systems/2.7.9-multimodal-ai-systems.md) |
| Design agentic AI systems | [Agentic AI System Design](../02-components/2.7-ai-ml-systems/2.7.10-agentic-ai-system-design.md) |
| Full enterprise LLM design challenge | [Enterprise LLM Copilot](../03-challenges/3.6.1-llm-rag-copilot-system/) |
| Recommendation system design | [Recommendation System Challenge](../03-challenges/3.4.4-recommendation-system/) |

---

## "What's the right consistency model?"

| Situation | Model | Go To |
|---|---|---|
| Transfer funds across accounts | Atomic transaction with suitable isolation to protect both balances | [Distributed transactions](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md) |
| Reserve the last item | Linearizable conditional update | [CAP Theorem](../01-principles/1.1.1-cap-theorem.md) · [Quick](../01-principles/1.1.1-cap-theorem.md#quick-reference) |
| Shopping cart, user profile | Read-your-own-writes | [Consistency Models](../01-principles/1.1.4-data-consistency-models.md) |
| Display like counts | Eventual with reconciliation | [CAP Theorem](../01-principles/1.1.1-cap-theorem.md) · [Quick](../01-principles/1.1.1-cap-theorem.md#quick-reference) |
| DNS, CDN edge | Eventual | [PACELC Theorem](../01-principles/1.1.11-pacelc-theorem-consensus.md) |
| Collaborative editing | CRDT (conflict-free) | [Collaborative Editor Challenge](../03-challenges/3.4.6-collaborative-editor/) |

---

## "How do I estimate at an interview?"

| What to estimate | Reference |
|---|---|
| Latency numbers, storage, QPS formulas | [System Design Reference](../system-design-reference.md) |
| Powers of two, data size table | [System Design Reference — Estimation](../system-design-reference.md) |
| Back-of-envelope methodology | [Back-of-Envelope Calculations](../01-principles/1.1.5-back-of-envelope-calculations.md) |

---

## All Design Challenges (by domain)

### Storage and Data
| Challenge | Link |
|---|---|
| URL Shortener | [3.1.1](../03-challenges/3.1.1-url-shortener/) |
| Distributed Cache | [3.1.2](../03-challenges/3.1.2-distributed-cache/) |
| Distributed Database | [3.3.4](../03-challenges/3.3.4-distributed-database/) |

### Identity and IDs
| Challenge | Link |
|---|---|
| Distributed ID Generator | [3.1.3](../03-challenges/3.1.3-distributed-id-generator/) |
| Authenticator App | [3.5.7](../03-challenges/3.5.7-authenticator-app/) |
| Single Sign-On | [3.5.8](../03-challenges/3.5.8-single-sign-on-sso/) |

### Social and Communication
| Challenge | Link |
|---|---|
| Twitter/X Timeline | [3.2.1](../03-challenges/3.2.1-twitter-timeline/) |
| Notification Service | [3.2.2](../03-challenges/3.2.2-notification-service/) |
| Live Chat (WhatsApp/Slack) | [3.3.1](../03-challenges/3.3.1-live-chat-system/) |
| News Feed (Google News) | [3.4.2](../03-challenges/3.4.2-news-feed/) |
| Instagram/Pinterest Feed | [3.5.4](../03-challenges/3.5.4-instagram-pinterest-feed/) |
| Live Commenting (Twitch) | [3.5.5](../03-challenges/3.5.5-live-commenting/) |
| Collaborative Editor | [3.4.6](../03-challenges/3.4.6-collaborative-editor/) |

### Infrastructure and DevOps
| Challenge | Link |
|---|---|
| Global Rate Limiter | [3.2.4](../03-challenges/3.2.4-global-rate-limiter/) |
| Web Crawler | [3.2.3](../03-challenges/3.2.3-web-crawler/) |
| Distributed Monitoring System | [3.4.3](../03-challenges/3.4.3-monitoring-system/) |
| Online Code Judge | [3.4.7](../03-challenges/3.4.7-online-code-judge/) |

### Commerce and Finance
| Challenge | Link |
|---|---|
| E-commerce Flash Sale | [3.3.3](../03-challenges/3.3.3-flash-sale/) |
| Payment Gateway (Stripe) | [3.5.1](../03-challenges/3.5.1-payment-gateway) |
| Stock Exchange Matching Engine | [3.4.1](../03-challenges/3.4.1-stock-exchange/) |
| Stock Brokerage Platform | [3.4.5](../03-challenges/3.4.5-stock-brokerage/) |

### Geo and Maps
| Challenge | Link |
|---|---|
| Uber/Lyft Ride Matching | [3.3.2](../03-challenges/3.3.2-uber-ride-matching/) |
| Yelp/Google Maps | [3.5.6](../03-challenges/3.5.6-yelp-google-maps/) |

### Media and Content
| Challenge | Link |
|---|---|
| Video Streaming (YouTube) | [3.4.8](../03-challenges/3.4.8-video-streaming-system/) |
| YouTube Top K / Trending | [3.5.3](../03-challenges/3.5.3-youtube-top-k/) |

### Analytics and AI
| Challenge | Link |
|---|---|
| Ad Click Aggregator | [3.5.2](../03-challenges/3.5.2-ad-click-aggregator/) |
| Recommendation System (Netflix) | [3.4.4](../03-challenges/3.4.4-recommendation-system/) |
| Enterprise LLM + RAG Copilot | [3.6.1](../03-challenges/3.6.1-llm-rag-copilot-system/) |

---

## All Principles (Concept Reference)

| Concept | File |
|---|---|
| CAP Theorem | [1.1.1](../01-principles/1.1.1-cap-theorem.md) · [Quick](../01-principles/1.1.1-cap-theorem.md#quick-reference) |
| Latency, Throughput, Scaling | [1.1.2](../01-principles/1.1.2-latency-throughput-scale.md) · [Quick](../01-principles/1.1.2-latency-throughput-scale.md#quick-reference) |
| Availability and Reliability | [1.1.3](../01-principles/1.1.3-availability-reliability.md) |
| Data Consistency Models | [1.1.4](../01-principles/1.1.4-data-consistency-models.md) |
| Back-of-Envelope Calculations | [1.1.5](../01-principles/1.1.5-back-of-envelope-calculations.md) |
| Failure Modes and Fault Tolerance | [1.1.6](../01-principles/1.1.6-failure-modes-fault-tolerance.md) |
| Idempotency | [1.1.7](../01-principles/1.1.7-idempotency.md) |
| Data Partitioning and Sharding | [1.1.8](../01-principles/1.1.8-data-partitioning-sharding.md) |
| Replication Strategies | [1.1.9](../01-principles/1.1.9-replication-strategies.md) |
| Message Delivery Guarantees | [1.1.10](../01-principles/1.1.10-message-delivery-guarantees.md) |
| PACELC Theorem and Consensus | [1.1.11](../01-principles/1.1.11-pacelc-theorem-consensus.md) |
| System Architecture Styles | [1.2.1](../01-principles/1.2.1-system-architecture-styles.md) |
| Networking Components | [1.2.2](../01-principles/1.2.2-networking-components.md) |
| API Gateway and Service Mesh | [1.2.3](../01-principles/1.2.3-api-gateway-servicemesh.md) |
| Domain-Driven Design (DDD) | [1.2.4](../01-principles/1.2.4-domain-driven-design.md) |
| Service Discovery | [1.2.5](../01-principles/1.2.5-service-discovery.md) |
| Multi-Region Active-Active | [1.2.6](../01-principles/1.2.6-multi-region-active-active.md) |
| HLD Interview Framework | [1.2.7](../01-principles/1.2.7-hld-interview-playbook.md) |

---

*See also: [30-Day Interview Prep](./interview-prep-30-day.md) | [Staff Engineer Track](./staff-engineer-track.md)*

# Quick Overview: Enterprise LLM & RAG Copilot System

## Interview drill

**How do you debug a confident but unsupported answer?**

Inspect retrieval recall, reranked passages and the final prompt separately. Retry with known evidence to distinguish retrieval failure from generation failure.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## ⚡ Key Architecture Metrics at a Glance

| Metric | Target SLA / Capacity | Engineering Strategy |
| :--- | :--- | :--- |
| **Time-To-First-Token (TTFT)** | $< 400\text{ms}$ (p99) | vLLM Prefix Caching + Semantic Redis Cache |
| **Inter-Token Latency (ITL)** | $< 30\text{ms}$ per token | Continuous batching and measured decode capacity |
| **Concurrent Active Users** | 10,000 Users | Horizontal vLLM H100 Cluster Scaling |
| **Document Index Size** | 100 million documents, multiple chunks per document | Sharded Qdrant HNSW Vector DB + Elasticsearch BM25 |
| **Security SLA** | Zero Unauthorized Leakage | Pre-filtering Vector ACLs in Qdrant |

---

## 🎯 3 Core Architectural Takeaways

1. **Hybrid retrieval.** Compare keyword and vector search on the same labeled cases. Measure whether reranking improves evidence coverage within the latency budget.
2. **Paged attention.** Allocate cache blocks as sequences grow. Benchmark concurrent requests and GPU memory at the actual prompt lengths.
3. **Authorization.** Apply tenant and group filters to both retrieval paths, then revalidate current access before prompt assembly or cached delivery.

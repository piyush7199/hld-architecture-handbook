# 3.6.1 Design an Enterprise LLM and RAG Copilot

[← Previous — 3.5.8 Single Sign-On (SSO)](../3.5.8-single-sign-on-sso/README.md) · [Challenges](../README.md) · [Next — 3.7.1 File Storage System →](../3.7.1-file-storage-system/README.md)

> 📚 **Note on Implementation Details**
> The guide covers the architecture and trade-offs. The pseudocode shows how the design handles individual operations.

## 📊 Visual Diagrams & Resources

- [Quick overview](./quick-overview.md) for interview practice
- [High-level design diagrams](./hld-diagram.md) for component boundaries and data flow
- [Sequence diagrams](./sequence-diagrams.md) for request and failure paths
- [Design decisions](./this-over-that.md) for alternatives and trade-offs
- [Pseudocode](./pseudocode.md) for implementation details

---

## 1. Problem Statement

Designing an **Enterprise LLM & RAG Copilot System** (such as Microsoft 365 Copilot, Enterprise ChatGPT, or GitHub Copilot for Internal Knowledge) requires serving billions of queries over millions of sensitive company documents while meeting strict enterprise latency SLAs ($< 400\text{ms}$ Time-To-First-Token) and rigid Role-Based Access Control (RBAC) security boundaries.

This document provides a comprehensive, production-grade High-Level Design (HLD) covering embedding pipelines, hybrid vector-sparse search, prompt prefix caching, continuous batching GPU inference, and streaming token delivery.

### Design review

**What must hold** — Every passage, citation and cached answer must be authorized for the current tenant and requester.

**Trace one operation.** Resolve permissions, restrict both lexical and vector retrieval, fuse candidates, recheck source versions and stream an answer with citations.

**Trade-off.** More context can improve coverage but consumes prefill time. Drop redundant passages before sacrificing evidence diversity.

| Failure to simulate | Evidence of recovery |
|---|---|
| Revoke access to a source after caching an answer, then repeat the question as another user. | Neither the response nor the citations reveal the revoked source. Measure authorization denials and time to first token on cache hits and misses. |

Related component — [RAG System Design](../../02-components/2.7-ai-ml-systems/2.7.3-rag-system-design.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
1. **Multi-Source Knowledge Ingestion:** Real-time and batch ingestion of PDF, Docx, Slack, Confluence, and GitHub code repositories.
2. **Hybrid Semantic & Keyword Search:** Dense vector embeddings (HNSW index) combined with sparse BM25 keyword search re-ranked via Cross-Encoder models.
3. **Low-Latency Streaming Output:** Stream generated tokens using Server-Sent Events (SSE) or WebSockets.
4. **Enterprise RBAC & Document Security:** Strict document-level ACL filtering during vector retrieval.
5. **Prompt & Context Caching:** Cache common system prompts and frequent document context blocks to cut GPU costs.

### Non-Functional Requirements (SLAs & Constraints)
- **Time-To-First-Token (TTFT):** $< 400\text{ms}$ (p99).
- **Inter-Token Latency (ITL):** $< 30\text{ms}$ per token.
- **Scale:** 10,000 active concurrent enterprise users; 100 million source documents.
- **Availability:** $99.99\%$ Uptime.
- **Data Security:** Zero external data leakage (all embeddings and LLM inference run inside air-gapped or private cloud VPCs).

---

## 3. High-Level Architecture

```mermaid
flowchart TD
    subgraph Client Tier
        User[Enterprise Mobile / Web Client]
    end

    subgraph API Gateway & Edge Security
        User -- WSS / SSE --> Gateway[API Gateway / Rate Limiter]
        Gateway --> Auth[OAuth2 / OIDC Auth Svc]
        Gateway --> Guard[Prompt Safety Guardrails]
    end

    subgraph Semantic Cache Layer
        Guard --> Cache{Semantic Cache: Redis}
        Cache -->|Candidate hit| Check["Recheck permissions and versions"] --> Gateway
    end

    subgraph hybrid["Hybrid Retrieval Engine (RAG)"]
        Cache -- Miss --> EmbSvc[Embedding Service]
        EmbSvc --> Qdrant[(Vector DB: Qdrant Cluster)]
        Guard --> BM25[(Sparse Engine: Elasticsearch)]
        
        Qdrant -- Dense Matches --> Merge[Reciprocal Rank Fusion]
        BM25 -- Sparse Matches --> Merge
        Merge --> Reranker[Cross-Encoder Re-ranker]
    end

    subgraph Prompt Assembly & Context Construction
        Reranker --> PromptBuilder[Context Truncator & Security Filter]
    end

    subgraph GPU LLM Inference Cluster
        PromptBuilder --> vLLMRouter[vLLM Load Balancer]
        vLLMRouter --> GPU1[vLLM Worker 1: H100]
        vLLMRouter --> GPU2[vLLM Worker 2: H100]
    end

    GPU1 -- Token Streaming Stream --> Gateway
```

---

## 4. Deep-Dive Subsystem Architecture

### 1. Document Ingestion & Vector Indexing Pipeline
- **Parsing:** Documents are parsed into clean text using Apache Tika / Unstructured.io.
- **Chunking:** Semantic Chunking with sliding windows (512 tokens per chunk, 64 token overlap).
- **Embedding:** Embedding model (`bge-large-en-v1.5`, 1024 dimensions) generates dense vectors.
- **ACL Tagging:** Attach JSON metadata payload: `{"doc_id": "doc_881", "allowed_groups": ["ENG_ALL", "LEVEL_4_EXEC"]}`.

### 2. Hybrid Search & Re-ranking Algorithm
1. Query vectors are executed against Qdrant HNSW index with a payload filter constraint.
2. Sparse BM25 queries use the same tenant and group constraints in Elasticsearch to capture exact product codes or acronyms.
3. **Reciprocal Rank Fusion (RRF)** score formula:
   $$RRF(d) = \sum_{m \in M} \frac{1}{k + r_m(d)}$$
4. Top 100 merged items are passed through a Cross-Encoder Re-ranker (`bge-reranker-large`), selecting the top 5 highest-confidence chunks ($>0.82$).

---

## 5. Bottleneck Resolution & Performance Strategies

Measure first-token latency from the client. A candidate 400 ms budget allocates 35 ms to identity and policy, 90 ms to parallel retrieval, 55 ms to reranking, 180 ms to queueing and prefill, and 40 ms to transport. These are planning ceilings. Measure the joint distribution because individual stage percentiles do not add to the request percentile.

Limit context by token count. Use a shorter ranked list if prefill exceeds budget. Cache compatible prompt prefixes within an authorization boundary and record the policy, corpus and model versions. A cache hit must pass the same permission checks as a fresh response.

---

## 6. Capacity and admission

Suppose 10,000 active users each ask one question per minute. That is roughly 167 requests/s. With 300 generated tokens per answer the fleet must sustain about 50,000 output tokens/s, plus prompt processing. Profile chat and long-document questions separately. Limit queued tokens, preserve tenant quotas and offer a deferred response if capacity runs out.

At an illustrative eight chunks per document, 100 million documents produce 800 million vectors. With 768 float32 components, the raw vectors alone need about 2.46 TB before metadata, replicas and the graph index. Measure the actual chunk distribution before selecting shard counts.

## 7. Updates and recovery

Key each chunk by tenant, document, revision and position. Build both indexes from the same revision, then advance a publication marker only after both are ready. Remove old revisions asynchronously. A revocation takes priority over indexing progress. Check source permissions and revision before loading text into the model, including for a cached answer.

When one search backend fails, use the remaining authorized path only if evidence quality meets the minimum. When policy lookup fails, withhold protected content. A disconnected stream must release GPU state and stop generation. Record the last acknowledged response position separately from the user prompt.

## 8. Evaluation and rollout

Test exact identifiers, ambiguous terms, conflicting sources, unanswerable questions and recently revoked documents. Compare lexical, vector and hybrid recall on the same authorized corpus. Score citation support and abstention independently of retrieval. Treat an unauthorized passage in the prompt as a failure even if the response hides it.

Canary a new embedding model against a separate compatible index. Keep the previous model and index paired for rollback. Monitor first-token latency by context size, tokens per second, queue time, access-check failures, stale citations and cold-start behavior.

---

[← Previous — 3.5.8 Single Sign-On (SSO)](../3.5.8-single-sign-on-sso/README.md) · [Challenges](../README.md) · [Next — 3.7.1 File Storage System →](../3.7.1-file-storage-system/README.md)

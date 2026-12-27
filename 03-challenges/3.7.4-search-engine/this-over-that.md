# Design Decisions: Search Engine

## Decision 1: Inverted Index vs B-Tree vs Vector Index

### Options Considered
| Index Type | Full-Text | Range Queries | Semantic | Use Case |
|---|---|---|---|---|
| Inverted index (Lucene) | Excellent | Needs doc values | No | Full-text search |
| B-Tree (database) | Poor | Excellent | No | Structured data |
| Vector (HNSW) | Poor | No | Excellent | Semantic search |
| Hybrid (inverted + vector) | Excellent | Good | Excellent | Best of both |

### Decision Made
**Inverted index as primary + vector index for semantic search.**

- Full-text keyword search → inverted index (O(1) term lookup)
- Semantic/intent search → vector index (ANN search)
- Filter/range queries → doc values (B-tree per shard)
- Hybrid: BM25 + vector scores combined (RRF or weighted sum)

### Trade-offs Accepted
Maintaining two index structures increases storage and complexity. Worth it for use cases requiring both exact keyword and semantic retrieval.

---

## Decision 2: BM25 vs TF-IDF vs Neural Ranking

### Options Considered
| Ranking Model | Latency | Accuracy | Interpretability |
|---|---|---|---|
| TF-IDF | <1ms | Good | High |
| BM25 | <1ms | Better | High |
| Learning to Rank (LambdaMART) | 5-20ms | Best for retrieval | Medium |
| Neural reranker (cross-encoder) | 50-200ms | Highest | Low |

### Decision Made
**BM25 for retrieval + optional neural reranker for top-k.**

- BM25 is strict improvement over TF-IDF (adds document length normalization, term saturation)
- Cross-encoder reranker for high-value queries (product search, enterprise search) adds 50-200ms but significantly improves top-k precision
- Two-stage: BM25 retrieves top-100, reranker reorders to top-10

### Trade-offs Accepted
Neural reranker adds latency and infrastructure cost. Should be optional and can be bypassed for latency-sensitive paths.

---

## Decision 3: How Many Shards?

### Options Considered
| Shard Strategy | Query Latency | Write Throughput | Recovery Time |
|---|---|---|---|
| 1 shard (single node) | Fastest (no scatter) | Limited by one machine | Hours |
| 10 shards | Fast (small scatter overhead) | 10× | Minutes |
| 100 shards | Slower (large scatter overhead) | 100× | Fast (small shards) |
| Dynamic (virtual shards) | Variable | High | Fast |

### Decision Made
**50-100 shards for 100B documents, with 10-50GB per shard.**

- Scatter overhead = ~1-2ms per 10 shards (acceptable up to 100 shards)
- Shard size 10-50GB: Lucene performs best in this range
- Smaller shards = faster recovery (single node failure only loses one shard)
- Too many shards: each has file handle overhead, coordinator memory

### Trade-offs Accepted
Cannot increase shard count without reindexing (shard count is fixed at index creation). Plan for future growth. Can add replicas without reindexing.

---

## Decision 4: 1-Second Refresh vs Real-Time vs Eventual

### Options Considered
| Refresh Strategy | Indexing Lag | Write Throughput | Complexity |
|---|---|---|---|
| Immediate (refresh=0) | Near-zero | Very low (flush on every write) | Low |
| 1-second (default) | ~1 second | High | Low |
| 30-second | 30 seconds | Very high | Low |
| Eventual (manual) | Controlled | Highest | Medium |

### Decision Made
**1-second refresh interval for general use; adjust per use case.**

- 1 second: balances freshness vs write amplification
- Lower threshold (200ms) for real-time requirements (news feeds)
- Higher threshold (30s) for batch indexing (data warehouse)

### Trade-offs Accepted
1-second lag means newly indexed documents not immediately searchable. For most use cases (e-commerce, blog search), 1 second is acceptable.

---

## Decision 5: Coordinator-Based Scatter-Gather vs Peer-to-Peer

### Options Considered
| Architecture | Latency | Complexity | Failure Handling |
|---|---|---|---|
| Coordinator node (centralized) | +1 hop | Medium | Coordinator is SPOF |
| Client-side scatter-gather | 0 extra hops | High (client logic) | Complex |
| Peer-to-peer (any node forwards) | +1 hop | Low | Simple |

### Decision Made
**Coordinator node(s) for scatter-gather — multiple coordinators for HA.**

- Elasticsearch model: any node can act as coordinator
- Client connects to any node, that node handles scatter-gather
- No true SPOF: if coordinator fails, client reconnects to another node

### Trade-offs Accepted
Extra network hop. At 10ms per hop × 2 (coordinator to shard, shard to coordinator), adds 20ms. Acceptable for most search use cases.

---

## Summary Comparison

| Decision | Choice | Key Reason |
|---|---|---|
| Index type | Inverted index + optional vector | Full-text O(1) lookup; vector for semantic |
| Ranking | BM25 + optional neural reranker | BM25 fast and interpretable; reranker for quality |
| Shards | 50-100 (10-50GB each) | Parallelism without excessive scatter overhead |
| Refresh interval | 1 second | Near-real-time without excessive write amplification |
| Query routing | Coordinator (any node) | Simple HA without true SPOF |

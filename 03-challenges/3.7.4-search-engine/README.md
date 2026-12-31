# 3.7.4 Design a Search Engine (Elasticsearch-Scale)

[← Previous — 3.7.3 Fraud Detection](../3.7.3-fraud-detection/README.md) · [Challenges](../README.md) · [Next — 3.7.5 E-commerce Checkout →](../3.7.5-ecommerce-checkout/README.md)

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

Design a full-text search system that can index and search billions of documents with sub-100ms query latency. The system should:
- Index documents in near real-time (< 1 second from submission to searchable)
- Support complex queries: keyword, phrase, fuzzy, filters, facets, aggregations
- Rank results by relevance (BM25) and optionally by other signals (freshness, popularity)
- Scale horizontally to billions of documents
- Handle 100,000+ search queries per second

**Use cases:** E-commerce product search, website search, log search, news search.

### Design review

**What must hold** — Search results must respect current visibility and identify when a partial shard response affects completeness.

**Trace one operation.** Analyze the query, select shards, merge ranked candidates with a stable tie-breaker and hydrate only the top authorized results.

**Trade-off.** Larger candidate windows improve reranking recall but increase coordinator memory and network cost.

| Failure to simulate | Evidence of recovery |
|---|---|
| Delay one shard and delete a document between ranking and hydration. | The service returns an explicit partial result or a bounded error. The deleted document is omitted. Monitor completeness separately from latency. |

Related component — [Elasticsearch](../../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Full-text search across billions of documents
- Complex queries: boolean (AND/OR/NOT), phrase matching, wildcards, fuzzy
- Filters: exact match on fields (category, price range, date range)
- Facets/aggregations: "count results by category"
- Relevance ranking: BM25 with optional custom scoring
- Near real-time indexing: document searchable within 1 second of submission
- Autocomplete/suggestions

### Non-Functional Requirements
- **Index size:** 100 billion documents, 500 bytes average = 50TB total
- **Query QPS:** 100,000 queries/second peak
- **Indexing throughput:** 100,000 documents/second
- **Query latency:** < 50ms p99 for single-shard queries, < 200ms for distributed
- **Availability:** 99.99%

### Capacity Estimation

```
Storage:
  100B documents × 500 bytes average = 50TB raw
  Inverted index overhead: ~3× raw = 150TB
  With 2× replication: 300TB total storage

Memory:
  Lucene segment caches: target 50% queries from memory
  50TB × 10% hot data = 5TB RAM across cluster

Nodes:
  With 1TB SSD per node: 300 nodes just for storage
  With 32GB RAM and 10K IOPS: scale accordingly
  Practical: 500-node cluster at this scale
```

---

## 3. High-Level Architecture

```
Document Sources (web crawlers, databases, feeds)
       │
       ▼
[Indexing Pipeline]
  ├── Document Parser (HTML→text, PDF→text)
  ├── Text Analyzer (tokenize, normalize, stop words, stemming)
  ├── Inverted Index Builder
  └── Shard Router (which shard gets this document)
       │
       ▼
[Index Storage — Distributed]
  Primary shards: S0, S1, S2, ... S(n-1)
  Replica shards: R0, R1, R2, ... R(n-1)
       │
       ▼
[Query Processor]
  ├── Query Parser (parse DSL → query tree)
  ├── Query Router (which shards to hit?)
  ├── Scatter-Gather (send to all relevant shards, merge results)
  └── Ranking (BM25 + custom signals → ranked list)
       │
       ▼
[Search Results API]
```

---

## 4. Data Model

### Inverted Index Structure

The core data structure of search engines.

**Document store:**
```
doc_id: 1  → {title: "Red Running Shoes", price: 59.99, category: "footwear", ...}
doc_id: 2  → {title: "Blue Trail Shoes", price: 79.99, category: "footwear", ...}
doc_id: 3  → {title: "Running Watch", price: 199.99, category: "electronics", ...}
```

**Inverted index (term → posting list):**
```
"running" → [doc_id:1 (positions:[0]), doc_id:3 (positions:[0])]
"shoes"   → [doc_id:1 (positions:[2]), doc_id:2 (positions:[2])]
"red"     → [doc_id:1 (positions:[0])]
"blue"    → [doc_id:2 (positions:[0])]
"trail"   → [doc_id:2 (positions:[1])]
"watch"   → [doc_id:3 (positions:[1])]
```

**Posting list entry:**
```
{
  doc_id: 1,
  term_frequency: 1,       // how many times term appears in doc
  positions: [0, 15, 42],  // position offsets (for phrase queries)
  field_id: 0              // which field (title=0, body=1, tags=2)
}
```

**Term dictionary:**
Maps term → offset in posting list file. Stored in memory (trie or hash map).

**Segment files (Lucene-style):**
```
Immutable file per segment:
  .fdt — stored fields (original document content)
  .fdx — field index (lookup by doc_id)
  .tim — term dictionary (term → posting list offset)
  .tip — term index (top-level index into .tim, in memory)
  .doc — posting lists (doc_ids for each term)
  .pos — term positions (for phrase queries)
  .nvd — doc values (numeric/keyword fields for filtering and sorting)
```

---

## 5. Text Analysis Pipeline

Before indexing, text goes through the analysis chain:

**Example: input "RUNNING SHOES (Sale!)" for a "shoes" search query**

```
Step 1: Character filter
  Input:  "RUNNING SHOES (Sale!)"
  Output: "RUNNING SHOES  Sale "  (remove special chars)

Step 2: Tokenizer
  Input:  "RUNNING SHOES  Sale "
  Output: ["RUNNING", "SHOES", "Sale"]

Step 3: Token filter — Lowercase
  Input:  ["RUNNING", "SHOES", "Sale"]
  Output: ["running", "shoes", "sale"]

Step 4: Token filter — Stop words (remove "the", "a", "and", etc.)
  Input:  ["running", "shoes", "sale"]
  Output: ["running", "shoes", "sale"]  (no stop words here)

Step 5: Token filter — Stemming (reduce to root form)
  Input:  ["running", "shoes", "sale"]
  Output: ["run", "shoe", "sale"]

Final index terms: "run", "shoe", "sale"
Query "shoes" → stems to "shoe" → hits this document
```

**Different analysis for different fields:**
- `title`: full analysis (lowercase, stemming, stop words)
- `price`, `category`: no analysis (exact values only)
- `brand`: lowercase only (no stemming — "Nike" should not stem)
- `description`: full analysis
- `tags`: keyword analyzer (treat as single token, no stemming)

---

## 6. Relevance Ranking: BM25

BM25 (Best Match 25) is the industry standard relevance ranking algorithm, used by Elasticsearch, Lucene, and most search engines.

**BM25 score formula:**

```
BM25(d, Q) = Σ (for each term t in Q):
  IDF(t) × (tf(t,d) × (k₁ + 1)) / (tf(t,d) + k₁ × (1 - b + b × |d|/avgdl))

Where:
  IDF(t) = log((N - n(t) + 0.5) / (n(t) + 0.5) + 1)
    N = total number of documents
    n(t) = number of documents containing term t
  
  tf(t,d) = term frequency in document d
  |d| = document length in tokens
  avgdl = average document length in corpus
  k₁ = 1.2 (term frequency saturation — prevents long docs with many occurrences from dominating)
  b = 0.75 (document length normalization)
```

**Intuition:**
- **IDF (Inverse Document Frequency):** Rare terms are more important. "the" appears everywhere → low IDF. "BM25" appears rarely → high IDF.
- **TF (Term Frequency):** More occurrences in a document → higher score. But with diminishing returns (k₁ = 1.2 caps the benefit).
- **Length normalization (b = 0.75):** Shorter documents with same term count rank higher than long documents (term is more "about" that document if it's short).

---

## 7. Distributed Search Architecture

### Sharding

```
100B documents / 50 shards = 2B documents per shard
Each shard = one Lucene index (independent, can be searched in parallel)

Routing:
  doc_id → hash(doc_id) % num_shards → shard_id

Trade-off: more shards = more parallelism but more overhead per query
Elasticsearch recommends: 10GB-50GB per shard, up to ~1B docs
```

### Scatter-Gather Query Execution

```
Query: "running shoes" (search all shards, merge top-10)

Coordinator node:
  1. Scatter: send query to all 50 primary shards (or replicas)
  2. Wait: collect top-10 results from each shard
  3. Gather: merge 50 × 10 = 500 results
  4. Re-rank: re-score 500 merged results (global IDF needed here)
  5. Return: top-10 globally ranked results

Problem: 50 shards × 10 results = 500 results to merge
  At scale: 1000 shards × 10 results = 10,000 to merge in-memory
  Solution: return document IDs + scores, not full documents, in phase 1
```

**Two-phase query (DFS Query Then Fetch):**

Phase 1 — Query:
  - Each shard returns: [(doc_id, score), ...] top-k results
  - Coordinator merges all, keeps global top-k

Phase 2 — Fetch:
  - Coordinator fetches full document content only for final top-k
  - Much less data than fetching full docs from all shards

### Replication for Availability

```
Every primary shard has N replica shards (default: 1 replica = 2× storage)

Reads: can be served by primary OR any replica
  → Doubles/triples read throughput
  → Round-robin across replicas for load balancing

Writes: always go to primary first, then replicated to all replicas
  → If primary fails: a replica is promoted to primary (Raft/ZooKeeper)
```

---

## 8. Near Real-Time Indexing

**Lucene segments:**
```
New documents go into an in-memory buffer
Every 1 second: buffer flushed to a new segment on disk
Segment is immediately searchable
```

**Segment merging:**
```
Small segments: 1K documents each, created every second
After N seconds: N small segments → merge into one larger segment
Large segments: 1M documents each
Background merge process runs continuously
```

**Why merge?**
- Each segment adds overhead to queries (must check all segments)
- Merged segments have better compression
- Fewer segments → faster queries

**Write-Ahead Log (Translog):**
```
Before segment flush:
  Write to translog (append-only log on disk)
  
If node crashes before flush:
  Replay translog to recover in-memory buffer
  
Translog ensures documents are durable even before segment flush
```

---

## 9. Autocomplete

Prefix search with sub-10ms response:

**Edge n-gram tokenizer:**
```
Document: "iPhone 14 Pro"
Edge n-grams: ["i", "ip", "iph", "ipho", "iphon", "iphone"]

User types "iph" → matches "iph" token → returns "iPhone 14 Pro"
```

**Dedicated autocomplete index:**
Separate index for autocomplete with:
- Smaller field set (title, URL, type only)
- Edge n-gram analyzer
- Sorted by popularity/click count
- Fits in memory (~1GB for 10M unique autocomplete terms)

---

## 10. Why This Over That?

**Why inverted index vs vector search for keyword queries?**
Inverted index: O(1) lookup for exact term → posting list. Vector search: O(log N) ANN search per query. For keyword search, inverted index is 100x faster. Use vector search for semantic/embedding search alongside inverted index (hybrid search). They're complementary, not competing.

**Why BM25 vs TF-IDF vs neural ranking?**
TF-IDF is BM25's simpler predecessor — same intuition but no document length normalization. BM25 is strictly better than TF-IDF. Neural ranking (learning-to-rank, cross-encoders) is more accurate but adds 50-200ms latency. Hybrid: BM25 for retrieval (fast), neural reranker for top-100 results (optional for high-value queries).

**Why Lucene segments vs a traditional database index?**
Database B-Tree index: good for range queries and exact match, poor for full-text search (no TF-IDF, no stemming, no phrase search). Lucene's inverted index + posting lists are built specifically for text retrieval. For full-text search, there's no better structure.

---

## 11. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Index structure | Inverted index | O(1) term lookup vs. O(N) scan |
| Ranking | BM25 | Interpretable relevance vs. neural ranking accuracy |
| Sharding | 50-100 shards | Parallelism overhead vs. single shard simplicity |
| Refresh | 1-second refresh | 1-second indexing lag vs. real-time |
| Segments | Merge-on-write | Query performance vs. write amplification |
| Replication | 1 replica | 2× storage for high availability + read throughput |

---

## 12. Real-World Examples

**Elasticsearch/OpenSearch:** Apache Lucene-based, most widely used. JSON API over HTTP.

**Apache Solr:** Also Lucene-based, more schema-driven, used in many enterprise deployments.

**Typesense:** Fast, typo-tolerant, great for e-commerce. Redis-like simplicity.

**Meilisearch:** Open source, easy to use, great for small-to-medium datasets.

**Google Search:** PageRank + hundreds of signals. Inverted index but personalized and semantic at massive scale.

**Vespa (Yahoo):** Combines inverted index + vector search + ML ranking in one system.

---

[← Previous — 3.7.3 Fraud Detection](../3.7.3-fraud-detection/README.md) · [Challenges](../README.md) · [Next — 3.7.5 E-commerce Checkout →](../3.7.5-ecommerce-checkout/README.md)

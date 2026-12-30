# Quick Overview: Search Engine Design

## Interview drill

**Does an inverted index make every query constant time?**

Finding a term is only the start. Posting-list length, intersection, scoring, filters and shard fan-out determine most of the work.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

A search engine indexes text documents using an inverted index (term → list of documents containing that term). Queries locate terms in a dictionary, collect posting lists, intersect them (AND), and rank results by BM25 relevance. Distributed across shards for scale.

**Key insight:** The inverted index is why search is fast. Without it, every query would scan every document (O(N)). The index precomputes postings. The engine still intersects lists, scores candidates and merges shard results.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Index size | 100 billion documents |
| Total storage | ~300TB (with index + replication) |
| Query QPS | 100,000/second |
| Query latency | < 50 ms p99 on one shard, < 200 ms distributed |
| Indexing throughput | 100,000 docs/second |
| Indexing lag | < 1 second |

---

## Key Components

| Component | Purpose |
|---|---|
| Inverted index | Core data structure: term → posting list of doc_ids |
| Text analyzer | Tokenize, lowercase, stop words, stemming |
| BM25 scorer | Relevance ranking by term frequency + rarity |
| Shard cluster | Horizontal scaling: each shard is an independent index |
| Scatter-gather | Query coordinator: fan out to all shards, merge results |
| Segment files | Immutable index files, merged in background |
| Translog | Durability before segment flush |

---

## The Inverted Index (Most Important Concept)

**Without inverted index:** "Find docs containing 'running'" → scan all 100B docs → impossibly slow.

**With inverted index:**
```
term dictionary (in memory):
  "running" → offset 12345 in posting list file
  "shoes"   → offset 67890 in posting list file

posting list file (on disk):
  offset 12345: [doc:1 (tf:2, pos:[0,15]), doc:3 (tf:1, pos:[0]), ...]

Query "running shoes":
  1. lookup "running" → posting list A: [1, 3, 7, 12, ...]
  2. lookup "shoes" → posting list B: [1, 2, 5, 12, ...]
  3. intersect A ∩ B → [1, 12, ...]
  4. BM25 score each → rank
```

Time: O(1) lookup + O(posting_list_size) for scoring. Vastly faster than O(N) scan.

---

## Text Analysis Pipeline

**Input:** "RUNNING SHOES (Sale!)"

```
1. Character filter:    "RUNNING SHOES  Sale "
2. Tokenize:            ["RUNNING", "SHOES", "Sale"]
3. Lowercase:           ["running", "shoes", "sale"]
4. Remove stop words:   ["running", "shoes", "sale"] (none removed here)
5. Stem:                ["run", "shoe", "sale"]

Indexed as: "run", "shoe", "sale"
Query "shoes" → stems to "shoe" → matches "run"+"shoe"+"sale" document
```

**Different fields need different analyzers:**
- Full-text fields (title, body): full analysis pipeline
- Keyword fields (category, brand): no stemming (exact match)
- Numeric fields (price, rating): no text analysis (B-tree for range queries)

---

## BM25 Relevance Ranking

**Key intuition:**
- Rare terms get higher weight (IDF): "BM25" is rarer than "the" → more meaningful
- More occurrences in doc = higher score, but with diminishing returns (k₁ = 1.2)
- Short documents score higher than long ones for same term count (b = 0.75)

**When BM25 ranks "Red Running Shoes" above "The Complete Guide to Running Shoes and Athletic Footwear":**
- Both contain "running" and "shoes"
- Short doc: term is more "about" that topic
- Length normalization (b) penalizes the long doc

---

## Distributed Architecture

**Query flow:**
```
User → Coordinator node
  → scatter: send query to all 50 shards (parallel)
  ← gather: each shard returns top-10 (doc_id, score)
  → merge: 50 × 10 = 500 candidates
  → rank: global top-10
  → fetch: get full doc content for top-10 only
  → return results
```

**Two-phase query (saves bandwidth):**
Phase 1: return only (doc_id, score) from each shard (~100 bytes each)
Phase 2: fetch full documents only for final top-k (~500 bytes each)
Phase 1 returns 500 results × 100 bytes = 50KB. Phase 2 fetches 10 docs × 500 bytes = 5KB.
Alternative (fetching full docs in phase 1): 500 × 500 bytes = 250KB — 5× more bandwidth.

---

## Near Real-Time Indexing

**How documents become searchable within 1 second:**
```
Document arrives
  → Write to translog (crash durability)
  → Write to in-memory buffer
  
Every 1 second (refresh interval):
  → Flush buffer to new Lucene segment on disk
  → Segment becomes searchable immediately
  
Every hour (merge):
  → Merge many small segments into fewer large segments
  → Background process, doesn't block reads
```

**Refresh interval = indexing lag.** Set to 30s for throughput-heavy indexing, 1s for near-real-time.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Too many shards (> 50 per node) | Overhead per query, too many file handles | 10-50GB per shard, limit shard count |
| ❌ One shard for everything | No horizontal scale | Shard by ID or document type |
| ❌ No replica shards | No HA, reads can't scale | At least 1 replica per primary |
| ❌ Full document in inverted index | Index size explodes | Stored fields separate from index fields |
| ❌ No text analysis | "Shoes" and "shoe" don't match | Use analyzer with stemming |
| ❌ Refresh interval = 0 | Write amplification (flush on every write) | 1s refresh for balance |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Inverted index size vs raw data | 2-4× raw document size |
| BM25 k₁ | 1.2 (TF saturation) |
| BM25 b | 0.75 (length normalization) |
| Lucene refresh interval | 1 second (default) |
| Recommended shard size | 10-50GB |
| Recommended docs per shard | Up to 2 billion |
| Query scatter overhead | ~5ms per 10 shards |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[HLD Diagrams](./hld-diagram.md)** — Architecture and index structure
- **[Sequence Diagrams](./sequence-diagrams.md)** — Indexing and query flows
- **[Design Decisions](./this-over-that.md)** — Inverted index vs vector, BM25 vs neural
- **[Pseudocode](./pseudocode.md)** — BM25 scoring, indexing, query parsing

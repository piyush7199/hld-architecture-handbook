# Sequence Diagrams: Search Engine

## 1. Document Indexing Flow

```mermaid
sequenceDiagram
  participant SRC as Document Source
  participant Q as Kafka Queue
  participant P as Document Parser
  participant A as Text Analyzer
  participant I as Index Writer Shard N

  SRC->>Q: Publish {doc_id, raw_content, fields}

  Q-->>P: Consume document

  P->>P: Extract text from HTML/PDF/DOCX
  P->>P: Extract fields: {title, body, price, category}

  P->>A: Analyze text fields
  A->>A: Title: lowercase → tokenize → remove stop words → stem
  A->>A: Category: keyword (no analysis)
  A->>A: Price: numeric (no text analysis)
  A-->>P: {analyzed_tokens per field}

  P->>P: Compute shard = hash(doc_id) % num_shards
  P->>I: Write analyzed document to shard N

  I->>I: Append to translog (durability)
  I->>I: Add to in-memory segment buffer
  I-->>P: Acknowledged

  note over I: Every 1 second: flush buffer to new disk segment
  note over I: Document now searchable
```

---

## 2. Full-Text Query Flow

```mermaid
sequenceDiagram
  participant U as User
  participant API as Search API
  participant CO as Coordinator
  participant S0 as Shard 0
  participant S1 as Shard 1

  U->>API: GET /search?q=running+shoes&filter=category:footwear&sort=_score

  API->>CO: ParsedQuery {
    bool: {
      must: [{match: {title: "running shoes"}}],
      filter: [{term: {category: "footwear"}}]
    },
    size: 10
  }

  CO->>CO: Analyze query terms: "running" → "run", "shoes" → "shoe"
  CO->>CO: Identify shards: broadcast to all 3 shards

  par Phase 1: Query
    CO->>S0: Search {terms:[run,shoe], filter:{category:footwear}, size:10}
    CO->>S1: Search {terms:[run,shoe], filter:{category:footwear}, size:10}
  end

  S0->>S0: Lookup "run" in inverted index → posting list [doc1, doc7, ...]
  S0->>S0: Lookup "shoe" → posting list [doc1, doc2, ...]
  S0->>S0: Intersect: [doc1]
  S0->>S0: Filter by category:footwear → [doc1] passes
  S0->>S0: BM25 score doc1 → 2.3
  S0-->>CO: [(doc1, 2.3), ...]

  S1->>S1: Similar processing...
  S1-->>CO: [(doc22, 2.1), ...]

  CO->>CO: Merge results, sort by score, top 10: [(doc1,2.3), (doc22,2.1), ...]

  par Phase 2: Fetch full documents
    CO->>S0: Fetch stored fields for doc1
    CO->>S1: Fetch stored fields for doc22
  end

  S0-->>CO: {title: "Red Running Shoes", price: 59.99, ...}
  S1-->>CO: {title: "Women's Trail Runners", price: 89.99, ...}

  CO-->>API: {hits: [...], total: 1234, took_ms: 23}
  API-->>U: JSON search results
```

---

## 3. Segment Merge (Background)

```mermaid
sequenceDiagram
  participant W as Write Thread
  participant MEM as In-Memory Buffer
  participant FS as File System
  participant M as Merge Thread

  loop Every document
    W->>MEM: Write analyzed tokens
    W->>FS: Append to translog
  end

  note over MEM: Every 1 second: refresh

  W->>FS: Flush buffer → Segment S7 (1000 docs)
  note over FS: S7 is now searchable

  W->>FS: Flush buffer → Segment S8 (800 docs)
  note over FS: S8 is now searchable

  note over M: Background: detect many small segments → merge

  M->>FS: Merge S1, S2, S3 → Segment M1 (10000 docs)
  M->>M: During merge: apply pending deletes
  M->>M: Compress and optimize M1
  M->>FS: Mark S1, S2, S3 as deleted (safe to remove)
  M->>FS: S1, S2, S3 files deleted

  note over FS: Now fewer, larger segments → faster queries
```

---

## 4. Autocomplete Flow

```mermaid
sequenceDiagram
  participant U as User typing
  participant API as Search API
  participant AC as Autocomplete Index
  participant RANK as Ranker

  U->>API: GET /suggest?q=run

  API->>AC: Prefix query: "run"
  note over AC: Dedicated autocomplete index with edge n-grams
  note over AC: "running" indexed as: r, ru, run, runn, runni, runnin, running

  AC->>AC: Lookup "run" in edge n-gram index
  AC->>AC: Returns: [running shoes, running watch, running jacket, ...]

  AC-->>RANK: Candidates with metadata {text, click_count, recency}

  RANK->>RANK: Score = 0.7 × popularity + 0.3 × recency
  RANK-->>API: Top 5 sorted by score

  API-->>U: ["running shoes", "running watch", "running app", ...]
```

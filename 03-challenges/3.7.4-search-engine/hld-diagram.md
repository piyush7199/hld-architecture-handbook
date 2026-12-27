# HLD Diagrams: Search Engine

## Table of Contents
1. [System Overview](#1-system-overview)
2. [Inverted Index Structure](#2-inverted-index-structure)
3. [Indexing Pipeline](#3-indexing-pipeline)
4. [Distributed Query Architecture](#4-distributed-query-architecture)
5. [Segment Lifecycle](#5-segment-lifecycle)
6. [Index Cluster Architecture](#6-index-cluster-architecture)

---

## 1. System Overview

```mermaid
graph TB
  subgraph Sources["Document Sources"]
    WEB[Web Crawlers]
    DB[Database CDC]
    FEED[Real-time Feeds]
  end

  subgraph Indexing_Layer["Indexing Layer"]
    QUEUE[Document Queue Kafka]
    PARSER[Document Parser Extract text from HTML/PDF/DOCX]
    ANALYZER[Text Analyzer Tokenize, lowercase, stem]
    ROUTER[Shard Router hash doc_id to shard]
  end

  subgraph Index_Cluster["Distributed Index Cluster"]
    P0[Shard 0 Primary]
    P1[Shard 1 Primary]
    P2[Shard N Primary]
    R0[Shard 0 Replica]
    R1[Shard 1 Replica]
    R2[Shard N Replica]
  end

  subgraph Query_Layer["Query Layer"]
    API[Search API]
    COORD[Coordinator Node]
    MERGE[Scatter-Gather + Merge + Rank]
  end

  WEB --> QUEUE
  DB --> QUEUE
  FEED --> QUEUE

  QUEUE --> PARSER
  PARSER --> ANALYZER
  ANALYZER --> ROUTER

  ROUTER --> P0
  ROUTER --> P1
  ROUTER --> P2

  P0 --> R0
  P1 --> R1
  P2 --> R2

  API --> COORD
  COORD --> P0
  COORD --> P1
  COORD --> P2
  COORD --> MERGE
  MERGE --> API
```

---

## 2. Inverted Index Structure

```mermaid
graph LR
  subgraph Documents["Documents stored separately"]
    D1[doc_id: 1 - Red Running Shoes price: 59.99]
    D2[doc_id: 2 - Blue Trail Shoes price: 79.99]
    D3[doc_id: 3 - Running Watch price: 199.99]
  end

  subgraph Term_Dictionary["Term Dictionary in memory"]
    RUN[run → offset: 100]
    SHOE[shoe → offset: 200]
    RED[red → offset: 300]
    BLUE[blue → offset: 400]
    WATCH[watch → offset: 500]
  end

  subgraph Posting_Lists["Posting Lists on disk"]
    PL_RUN[offset 100: doc1 tf:1 pos:0, doc3 tf:1 pos:0]
    PL_SHOE[offset 200: doc1 tf:1 pos:2, doc2 tf:1 pos:2]
    PL_RED[offset 300: doc1 tf:1 pos:0]
    PL_BLUE[offset 400: doc2 tf:1 pos:0]
    PL_WATCH[offset 500: doc3 tf:1 pos:1]
  end

  RUN --> PL_RUN
  SHOE --> PL_SHOE
  RED --> PL_RED
  BLUE --> PL_BLUE
  WATCH --> PL_WATCH

  PL_RUN -.->|doc1| D1
  PL_RUN -.->|doc3| D3
  PL_SHOE -.->|doc1| D1
  PL_SHOE -.->|doc2| D2
```

**Query "run shoe" (stemmed "running shoes"):**
```
1. Lookup "run" → [doc1, doc3]
2. Lookup "shoe" → [doc1, doc2]
3. Intersect (AND) → [doc1]
4. BM25 score doc1
5. Return doc1 (Red Running Shoes)
```

---

## 3. Indexing Pipeline

```mermaid
graph LR
  subgraph Input["Input Document"]
    DOC[Document JSON
title: RUNNING SHOES Sale!
price: 59.99
category: footwear
description: Great for trails...]
  end

  subgraph Analysis["Text Analysis per field"]
    TITLE_A[Title field:
1. lowercase → running shoes sale
2. tokenize → [running, shoes, sale]
3. stop words → [running, shoes, sale]
4. stem → [run, shoe, sale]]

    PRICE_A[Price field:
no analysis - numeric only
stored as: 59.99 in doc values]

    CAT_A[Category field:
keyword analyzer
stored as: footwear exact match only]
  end

  subgraph Index["Index update"]
    TL[Translog write first for durability]
    MEM[In-memory segment buffer]
    SEG[Flush to disk segment every 1 second]
  end

  DOC --> TITLE_A
  DOC --> PRICE_A
  DOC --> CAT_A
  
  TITLE_A --> TL
  PRICE_A --> TL
  CAT_A --> TL
  TL --> MEM
  MEM --> SEG
```

---

## 4. Distributed Query Architecture

```mermaid
sequenceDiagram
  participant C as Client
  participant CO as Coordinator Node
  participant S0 as Shard 0
  participant S1 as Shard 1
  participant S2 as Shard 2

  C->>CO: GET /search?q=running+shoes&size=10

  CO->>CO: Parse query: {terms: [run, shoe], size: 10}

  par Phase 1 - Query (scatter, get doc IDs + scores)
    CO->>S0: Search {terms:[run,shoe], size:10}
    CO->>S1: Search {terms:[run,shoe], size:10}
    CO->>S2: Search {terms:[run,shoe], size:10}
  end

  S0-->>CO: [(doc1, 2.3), (doc7, 1.8), ...]
  S1-->>CO: [(doc22, 2.1), (doc45, 1.9), ...]
  S2-->>CO: [(doc55, 2.5), (doc71, 2.0), ...]

  CO->>CO: Merge all results, sort by score, keep top 10

  par Phase 2 - Fetch (get full documents for top 10)
    CO->>S0: Fetch docs [1, 7]
    CO->>S2: Fetch docs [55, 71]
  end

  S0-->>CO: Full document content for doc1, doc7
  S2-->>CO: Full document content for doc55, doc71

  CO-->>C: {hits: [doc55, doc1, doc22, ...], total: 1234567}
```

---

## 5. Segment Lifecycle

```mermaid
graph TB
  subgraph Time_1["t=0: New writes"]
    BUF1[In-memory buffer doc1 doc2 doc3]
    TL1[Translog]
  end

  subgraph Time_2["t=1s: Refresh flush"]
    SEG1[Segment 1 searchable doc1 doc2 doc3]
    BUF2[New buffer doc4 doc5]
    TL2[Translog growing]
  end

  subgraph Time_3["t=2s: Another refresh"]
    SEG1B[Segment 1 doc1-3]
    SEG2[Segment 2 searchable doc4 doc5]
    BUF3[New buffer doc6]
  end

  subgraph Time_4["t=1h: Background merge"]
    SEG_MERGED[Merged Segment 1-M doc1-5 optimized compressed]
    SEG3[Segment N doc6-...]
  end

  BUF1 -->|every 1s| SEG1
  SEG1 --> SEG1B
  BUF2 -->|every 1s| SEG2
  SEG1B -->|background merge| SEG_MERGED
  SEG2 -->|background merge| SEG_MERGED
```

**Why merge segments?**
- Query must check all segments. 100 small segments = 100× overhead vs 1 large segment.
- Compression improves as segments grow (better repetition patterns).
- Deleted documents are physically removed only during merge (tombstone is cheaper than immediate delete).

---

## 6. Index Cluster Architecture

```mermaid
graph TB
  subgraph Cluster["6-Node Cluster 2 primary shards + 2 replicas"]
    subgraph Node_1["Node 1"]
      N1_P0[Primary Shard 0]
      N1_R1[Replica Shard 1]
    end

    subgraph Node_2["Node 2"]
      N2_P1[Primary Shard 1]
      N2_R0[Replica Shard 0]
    end

    subgraph Node_3["Node 3"]
      N3_P2[Primary Shard 2 optional 3rd shard]
      N3_R2[Replica Shard 2]
    end
  end

  subgraph Coordinator_Layer["Coordinator Nodes stateless"]
    CN[Coordinator Node 1]
    CN2[Coordinator Node 2]
  end

  subgraph Meta["Cluster Metadata"]
    ZK[ZooKeeper or etcd - shard location, cluster state]
  end

  CN --> N1_P0
  CN --> N2_P1
  CN --> N3_P2
  CN2 --> N1_R1
  CN2 --> N2_R0

  ZK -->|shard map| CN
  ZK -->|shard map| CN2

  note over N1_P0,N2_R0: Writes go to primary shards
  note over N2_R0,N1_R1: Replicas serve reads too
```

**Node roles:**
- **Primary shard:** Accepts writes, replicates to replicas
- **Replica shard:** Serves reads, promoted to primary if primary fails
- **Coordinator:** Routes queries to relevant shards, merges results (stateless, can scale independently)
- **Master node:** Manages cluster state (shard allocation, node membership)

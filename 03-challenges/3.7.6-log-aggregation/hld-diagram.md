# Architecture — Log Aggregation System

## Table of Contents

1. [Ingestion boundary](#ingestion-boundary)
2. [Independent consumers](#independent-consumers)
3. [Tenant isolation](#tenant-isolation)
4. [Ingestion health](#ingestion-health)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Ingestion boundary

Apply the first field policy before disk or network buffering. Store rejection reasons without retaining rejected secrets.

```mermaid
flowchart LR
    N0["Application"] --> N1["Collector"] --> N2["Field allowlist"] --> N3["Local spool"] --> N4["Replicated log"]
    N2 --> N5["Quarantine metadata"]
```

---

## Independent consumers

Each sink owns a checkpoint. A slow search index should never hold up the archival writer.

```mermaid
flowchart LR
    N0["Replicated log"] --> N1["Normalizer"] --> N2["Clean stream"] --> N3["Hot indexer"]
    N4["Archive writer"] --> N5["Warm tables"]
    N2 --> N4
    N2 --> N6["Alert evaluator"]
```

---

## Tenant isolation

Derive tenant scope from verified identity. Enforce the same scope on exports, saved queries and cached results.

```mermaid
flowchart LR
    N0["Engineer"] --> N1["Query API"] --> N2["Tenant policy"] --> N3["Time router"] --> N4["Search cluster"]
    N3 --> N5["Analytics cluster"]
    N3 --> N6["Archive jobs"]
```

---

## Ingestion health

A known test event measures collection-to-search delay even when application traffic is quiet. Keep its alert path independent of the search stack.

```mermaid
flowchart LR
    N0["Canary emitter"] --> N1["Collector"] --> N2["Broker"] --> N3["Indexer"] --> N4["Canary search"]
    N4 --> N5["Independent monitor"] --> N6["On call"]
```

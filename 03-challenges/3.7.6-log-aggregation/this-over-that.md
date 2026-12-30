# Design decisions — Log Aggregation System

## Table of Contents

1. [Broker versus direct indexing](#broker-versus-direct-indexing)
2. [Hot and warm data](#hot-and-warm-data)
3. [Field selection](#field-selection)
4. [Delivery identity](#delivery-identity)
5. [Archive layout](#archive-layout)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Broker versus direct indexing

A replayable broker isolates producers from search outages. Provision for maximum outage duration and growth while recovering.

**Alternative.** Direct ingestion may suit a small installation where producer buffering meets the outage objective.

**Decision test.** Stop the search writer for ten minutes. Verify collection continuity and measure catch-up time under new traffic.

---

## Hot and warm data

Use an inverted index for recent text searches and a column store for longer aggregations.

**Alternative.** One engine simplifies operations when the retention volume and query mix fit it economically.

**Decision test.** Benchmark an incident text query and a month-long grouped query with concurrent ingestion.

---

## Field selection

Allowlist stable searchable fields and store a bounded redacted message. Limit labels and dynamic keys.

**Alternative.** Indexing arbitrary JSON keys simplifies initial onboarding but can exhaust mapping limits.

**Decision test.** Feed randomized field names and check that index mappings remain bounded.

---

## Delivery identity

Keep a stable event ID derived from source identity, generation and position. Idempotent upserts tolerate replay.

**Alternative.** A content digest alone can collapse two legitimate identical messages.

**Decision test.** Send the same line twice at different offsets and retry one offset. Expect exactly two visible events.

---

## Archive layout

Partition by tenant and time, then compact small objects using manifests and retention policy.

**Alternative.** Per-event objects avoid batching delay but increase request costs and listing overhead.

**Decision test.** Reconstruct a sampled hour into an isolated index and compare ID sets before expiring the hot copy.

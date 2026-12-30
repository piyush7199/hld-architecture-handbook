# Quick Overview: File Storage System (Dropbox / Google Drive)

## Interview drill

**What if notification delivery fails?**

Persist a change cursor independently of the socket. Reconnecting clients request deltas from the last committed cursor or obtain a fresh snapshot.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

A file storage and sync system that stores files in content-addressed chunks, syncs changes across devices in real-time using block-level delta sync, and supports sharing with granular permissions.

**Key insight:** Store by chunk checksum (content-addressed). Same chunk shared by multiple files = automatic deduplication. Only changed chunks need to be synced.

---

## Requirements and Scale

| Requirement | Value |
|---|---|
| Users | 500M registered, 100M DAU |
| Storage per user | 15GB free, up to 2TB premium |
| Uploads/day | 10M = ~116/sec, peak 500/sec |
| Availability | 99.99% |
| Durability | 11 nines (S3) |
| Read:Write ratio | ~10:1 (heavy read) |

**Key calculations:**
```
Total storage: 500M users × 15GB avg = 7.5 Exabytes
With 3× replication: 22.5 Exabytes

Upload bandwidth: 500 uploads/sec × 3MB = 1.5 GB/sec peak
Download bandwidth: 15 GB/sec peak → CDN essential
```

---

## Key Components

| Component | Technology | Purpose |
|---|---|---|
| Chunk store | S3 (content-addressed) | Persistent storage, 11-nines durability |
| Metadata DB | PostgreSQL (sharded by user_id) | File metadata, versions, shares |
| Upload service | Pre-signed S3 URLs | Bypass app tier, direct S3 upload |
| Sync service | Kafka + workers | Fan out change notifications |
| Notification | WebSocket | Push sync events to connected clients |
| Cache | Redis | Hot metadata, chunk dedup lookup |
| CDN | CloudFront | Cache and serve downloads at edge |
| Search | Elasticsearch | File name + content search |

---

## Architecture Flow

**Upload path:**
```
1. Client computes chunk checksums (SHA-256, 4MB chunks)
2. POST /plan → server: "which chunks do you need?"
3. Server: check chunk store → returns list of missing checksums
4. Client: upload only missing chunks (pre-signed S3 URLs, parallel)
5. POST /commit → create file version record
6. Server: publish change event to Kafka
7. Kafka consumer → WebSocket → notify other devices
```

**Download/sync path:**
```
1. Device receives WebSocket: "file X changed, here are new chunk checksums"
2. Device checks local chunk cache: which chunks do I already have?
3. Download only missing chunks from CDN/S3
4. Reconstruct file from chunks
```

---

## Critical Design Decisions

**Chunk size: 4MB**
- Optimal for deduplication + throughput balance
- Chunk = unit of resumability and deduplication

**Content-addressed storage:**
- Key = SHA-256(chunk content)
- Two identical chunks → one S3 object (automatic dedup)
- Same logic works across users globally

**Sync via WebSocket, not polling:**
- 100M devices polling every 5s = 20M req/sec of useless requests
- WebSocket push: change arrives in <100ms, zero overhead when idle

**Conflict resolution: Last-write-wins + conflict copy:**
- Two devices edit same file offline → both submit
- First committed = version N, second = "file (Conflict copy).docx"
- Simple but predictable: user always has both versions

---

## Common Interview Discussion Points

**Q: How do you handle large files (1GB+)?**
- Chunked upload: 4MB chunks, up to 5 parallel uploads
- Pre-signed S3 URLs per chunk (bypass app servers)
- Resumable: on failure, re-plan → server tells which chunks it has → upload only missing

**Q: How do you prevent data loss if upload is interrupted mid-commit?**
- Two-phase commit: upload all chunks first (idempotent), then commit file version
- If commit fails: chunks already on S3, retry commit
- Idempotency key on commit prevents duplicate versions

**Q: How do you handle deduplication at scale?**
- Content-addressed: SHA-256 of chunk = storage key
- Before upload: check if chunk_checksum exists in DB → if yes, skip upload
- Cross-user dedup: popular document templates stored once

**Q: What if the user has 1M files?**
- PostgreSQL pagination: `SELECT * FROM files WHERE owner_id=X ORDER BY updated_at DESC LIMIT 50 OFFSET 0`
- For listing large folders: cursor-based pagination, not offset
- File search: Elasticsearch, not database full scan

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Upload full file on any change | 100MB re-uploaded for 1 character change | Block-level sync: only changed chunks |
| ❌ Polling for changes | Millions of unnecessary requests | WebSocket push |
| ❌ Store files in DB | DB not designed for large blobs | Object storage (S3) |
| ❌ Store by filename | Can't dedup, no content integrity | Content-addressed by checksum |
| ❌ File-level locking | Prevents concurrent access | Conflict detection + conflict copy |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Chunk size | 4MB |
| Dedup savings (typical) | 20-30% (chunks shared across versions) |
| SHA-256 compute time | ~1 second for 1GB file on modern CPU |
| S3 durability | 99.999999999% (11 nines) |
| WebSocket connection memory | ~1-2KB per connection |
| Typical sync latency target | < 2 seconds for small files |

---

## Related

- **[Full Design](./README.md)** — Complete guide with all components
- **[HLD Diagrams](./hld-diagram.md)** — System architecture diagrams
- **[Sequence Diagrams](./sequence-diagrams.md)** — Upload, sync, conflict resolution flows
- **[Design Decisions](./this-over-that.md)** — Why S3, why chunks, why PostgreSQL
- **[Pseudocode](./pseudocode.md)** — Chunk upload, sync, conflict detection algorithms

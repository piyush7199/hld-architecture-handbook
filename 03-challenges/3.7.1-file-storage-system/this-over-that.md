# Design Decisions: File Storage System

## Decision 1: Content-Addressed Storage (Chunks by SHA-256) vs Named Storage

### The Problem
How do we store file chunks in object storage? By file name? By UUID? By content hash?

### Options Considered

| Option | Pros | Cons | Deduplication | Resumability |
|---|---|---|---|---|
| Named (filename + version) | Simple | No dedup, complex versioning | No | Poor |
| UUID (random key) | Simple | No dedup, no content integrity | No | Poor |
| SHA-256 of content | Auto-dedup, integrity verification | Hash computation overhead | Yes | Excellent |

### Decision Made
**Content-addressed storage using SHA-256 of chunk content as the storage key.**

- SHA-256 checksum serves as: unique ID, integrity check, deduplication key
- Two identical chunks (same bytes) produce identical SHA-256 → stored once
- If stored chunk has different content than expected SHA-256: corruption detected
- Resumability: "which chunks do you have?" = "which SHA-256 keys exist?"

### Rationale
Dropbox pioneered this approach. It solves multiple problems simultaneously with one mechanism. The hash computation cost (~1ms per 4MB chunk on modern CPU) is worth the benefits.

### Trade-offs Accepted
Requires computing SHA-256 on client before upload (adds ~1 second for large files). Hash must be verified after upload to detect transmission errors.

---

## Decision 2: Block-Level Sync vs Full-File Sync

### The Problem
When a user edits a 100MB file (changing a few paragraphs), what do we sync to other devices?

### Options Considered

| Option | Data Transferred | Complexity | Resume Capability |
|---|---|---|---|
| Full file re-upload | 100MB every edit | Low | Poor |
| Diff/delta (rsync-style) | Bytes changed | High | Medium |
| Block-level sync (4MB chunks) | Changed blocks (4MB increments) | Medium | Excellent |

### Decision Made
**Block-level sync with 4MB chunks.**

- For a 100MB file with a small change: 1-2 chunks re-uploaded instead of all 25
- Exact diff (rsync) is more efficient for small edits in text files but much harder to implement
- Block-level is a good practical balance: 4-50x less data transferred vs full file

### Rationale
Rsync-style exact diff requires running a delta computation algorithm on the full file (expensive for large files). Block-level diff is O(n) where n = number of blocks. For binary files (photos, videos), rsync has minimal advantage. Block-level is simpler and works well for all file types.

### Trade-offs Accepted
For a 1-byte change in the middle of a 4MB block, we re-upload the entire 4MB block. This is acceptable — worst case is one full block per change.

---

## Decision 3: S3 Object Storage vs Home-Grown Block Storage

### The Problem
Where do we store file chunks? Design and run our own storage system, or use a managed cloud service?

### Options Considered

| Option | Durability | Cost | Complexity | Control |
|---|---|---|---|---|
| AWS S3 | 11 nines (99.999999999%) | $0.023/GB/month | Low (managed) | Low |
| Google Cloud Storage | 11 nines | $0.020/GB/month | Low (managed) | Low |
| Self-hosted (Ceph, MinIO) | Depends on config | Lower at scale | Very high | Full |
| Custom storage (Dropbox Magic Pocket) | Custom | Low at extreme scale | Extreme | Full |

### Decision Made
**AWS S3 for the first several years, with potential migration to self-hosted at Dropbox scale (100+ Petabytes).**

- S3 provides 11-nines durability via automatic 3-AZ replication
- No operational overhead: no on-call rotation for storage infrastructure
- Cost is competitive until you reach Dropbox/Netflix scale (~100PB)

### Rationale
Dropbox actually did move off S3 to their own storage ("Magic Pocket") at extreme scale to save cost (~40% reduction). But this took years and a dedicated infrastructure team. For 95% of companies, S3 is the right answer permanently.

### Trade-offs Accepted
Vendor dependency on AWS. At extreme scale (>1 Exabyte), self-hosted becomes economically attractive. Data egress costs can be significant if data frequently moves out of S3.

---

## Decision 4: PostgreSQL vs NoSQL for Metadata

### The Problem
File metadata has relationships: file → versions → chunks, file → shares. Where do we store it?

### Options Considered

| Option | ACID | Joins | Write Scale | Schema Flexibility |
|---|---|---|---|---|
| PostgreSQL (SQL) | Full ACID | Yes | Moderate (shardable) | Fixed (with migrations) |
| DynamoDB (NoSQL) | Per-item only | No | Unlimited | Flexible |
| Cassandra | Eventually consistent | No | Excellent | Fixed (CQL) |
| MongoDB | Document-level ACID | No (manual) | Good | Flexible |

### Decision Made
**PostgreSQL, sharded by user_id.**

- File operations often need ACID: "move file = update path AND update parent directory atomically"
- Sharing requires joins: "find all files user X has permission to access"
- Complex queries for search and listing
- Shard by user_id: most queries are user-scoped → no cross-shard needed

### Rationale
NoSQL would work but requires denormalization that creates consistency challenges. When a file is shared with 100 users, you'd need to maintain 100 copies of the metadata (one per user) and keep them in sync. PostgreSQL's normalized model handles this cleanly.

### Trade-offs Accepted
PostgreSQL needs careful index management at scale. Cross-user queries (admin analytics) require scatter-gather across all shards. Need PgBouncer for connection pooling.

---

## Decision 5: WebSocket Push vs Polling for Sync

### The Problem
How do devices learn about changes on other devices?

### Options Considered

| Option | Latency | Server Load | Client Complexity |
|---|---|---|---|
| Polling (every 5s) | 0-5 seconds | Very high (100M × 12 req/min = 1.2B req/hr) | Low |
| Long Polling | 0-1 seconds | High | Medium |
| Server-Sent Events (SSE) | <1 second | Low | Low |
| WebSocket | <1 second | Low | Medium |

### Decision Made
**WebSocket for real-time sync notifications.**

- 100M active devices polling every 5s = 20M req/sec of useless "nothing changed"
- WebSocket: persistent connection, notifications arrive in <100ms
- One WebSocket connection per device (not per file or per folder)

### Rationale
Dropbox uses WebSocket (originally long polling, migrated to WebSocket). The server load difference is 100x+. At 100M active users, this is the difference between a manageable fleet and a fleet 100x larger.

### Trade-offs Accepted
WebSocket connections are stateful. Each device is "pinned" to one WebSocket server. Use Redis pub/sub to route notifications across WebSocket server instances. When WebSocket server goes down, clients reconnect and re-subscribe.

---

## Decision 6: Conflict Resolution — Last Write Wins + Conflict Copy vs OT

### The Problem
Two devices edit the same file offline. Both submit their versions. How do we resolve the conflict?

### Options Considered

| Option | Data Loss | User Experience | Complexity |
|---|---|---|---|
| Last write wins (silently) | Yes | Bad (silent data loss) | Low |
| Last write wins + conflict copy | No (both preserved) | Acceptable | Low |
| Manual merge prompt | No | Requires user action | Medium |
| Operational Transform (OT) | No | Best (seamless) | Extreme |

### Decision Made
**Last-write-wins with conflict copy creation.**

- First committed version = accepted
- Second committed version = saved as "{filename} (Conflict copy, Dec 15, 2024).docx"
- User has both versions and must manually merge if needed
- No data is ever lost

### Rationale
Google Docs uses OT for collaborative text editing — but this only works for text files and requires the entire architecture to be built around real-time collaboration. For a general file storage service (all file types, offline editing), OT is impractical.

Dropbox uses exactly this pattern. Users understand it. The conflict copy makes the problem visible rather than hiding it.

### Trade-offs Accepted
Users must manually resolve conflicts. For heavy collaboration on the same file, users should use a collaborative editing tool (Google Docs) instead.

---

## Summary Comparison

| Decision | Choice | Key Trade-off |
|---|---|---|
| Chunk identity | Content-addressed SHA-256 | Hash overhead vs. free dedup + integrity |
| Sync granularity | Block-level (4MB chunks) | 4MB minimum re-upload vs. full file re-upload |
| Chunk store | AWS S3 | Vendor lock vs. 11-nines durability + zero ops |
| Metadata | PostgreSQL sharded | SQL complexity vs. ACID + joins |
| Sync mechanism | WebSocket push | Persistent connection overhead vs. 100x polling overhead |
| Conflict resolution | LWW + conflict copy | Manual merge needed vs. OT complexity |

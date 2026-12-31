# 3.7.1 Design a File Storage System (Dropbox / Google Drive)

[← Previous — 3.6.1 LLM and RAG Copilot](../3.6.1-llm-rag-copilot-system/README.md) · [Challenges](../README.md) · [Next — 3.7.2 Job Scheduler →](../3.7.2-job-scheduler/README.md)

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

Design a file storage and synchronization service like Dropbox or Google Drive. Users should be able to upload files from any device, have them automatically synced across all their devices, share files and folders with other users, and access their files from a web browser.

### Design review

**What must hold** — An acknowledged file version must reference durable chunks and must not silently overwrite another device's edit.

**Trace one operation.** Upload missing chunks, verify integrity and conditionally replace the current manifest using its base revision. Notify other devices after commit.

**Trade-off.** Chunk reuse saves transfer and storage. Garbage collection must respect shared references, offline clients and retained versions.

| Failure to simulate | Evidence of recovery |
|---|---|
| Interrupt upload before manifest publication, then commit two offline edits from the same parent. | Readers see a complete version. Reconcile conflicts explicitly and collect only unreferenced chunks after the grace window. |

Related component — [Object Storage](../../02-components/2.1-databases/2.1.16-object-storage-deep-dive.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Upload files from any device (web, desktop client, mobile)
- Download files to any device
- Automatic sync across all devices when files change
- Share files and folders with other users (read-only or read-write)
- File versioning: restore to any previous version
- Offline access: view and edit files offline, sync when reconnected
- File search by name and content

### Non-Functional Requirements
- **Scale:** 500M registered users, 100M daily active users
- **Storage:** Each user gets 15GB free, premium users up to 2TB
- **Files:** Average file size 3MB, range from 1 byte to 5GB
- **QPS:** 10M file uploads/day = ~116 uploads/second, spikes to 500/sec
- **Availability:** 99.99% uptime (< 1 hour downtime/year)
- **Consistency:** Files must be consistent across devices (no silent data loss)
- **Durability:** 99.999999999% annual durability target. Track unrecoverable objects and verify restoration independently of serving uptime

### Capacity Estimation

```
Storage:
  500M users × 15GB average used = 7.5 Exabytes total
  With replication (3×): 22.5 Exabytes

Upload throughput:
  116 uploads/sec × 3MB average = 348 MB/sec average
  At peak: 500 × 3MB = 1.5 GB/sec

Download throughput:
  Downloads >> uploads (read-heavy: ~10:1 ratio)
  Peak: 15 GB/sec download
  → CDN essential
```

---

## 3. High-Level Architecture

```
Clients (Web, Desktop, Mobile)
       │
       ├──── Upload/Download ────→ [Block Service (chunked upload)]
       │                                 ↓
       │                          [Chunk Store (S3)]
       │
       ├──── Metadata queries ───→ [Metadata Service]
       │                                 ↓
       │                          [Metadata DB (PostgreSQL + sharding)]
       │
       └──── Real-time sync ─────→ [Notification Service (WebSocket)]
                                        ↓
                                   [Message Queue (Kafka)]
                                        ↓
                                   [Sync Worker → push to other clients]
```

---

## 4. Data Model

### File Metadata

```sql
CREATE TABLE files (
  file_id       UUID PRIMARY KEY,
  owner_id      UUID NOT NULL,         -- user who owns the file
  name          VARCHAR(1024) NOT NULL,
  mime_type     VARCHAR(256),
  size_bytes    BIGINT NOT NULL,
  checksum      VARCHAR(64) NOT NULL,  -- SHA-256 of full file
  is_deleted    BOOLEAN DEFAULT FALSE,
  created_at    TIMESTAMP NOT NULL,
  updated_at    TIMESTAMP NOT NULL
);

CREATE TABLE file_versions (
  version_id    UUID PRIMARY KEY,
  file_id       UUID NOT NULL REFERENCES files(file_id),
  version_num   INT NOT NULL,          -- 1, 2, 3...
  size_bytes    BIGINT NOT NULL,
  checksum      VARCHAR(64) NOT NULL,
  created_at    TIMESTAMP NOT NULL,
  created_by    UUID NOT NULL,         -- which user/device created this version
  INDEX (file_id, version_num DESC)
);

CREATE TABLE chunks (
  chunk_id      UUID PRIMARY KEY,
  checksum      VARCHAR(64) UNIQUE NOT NULL,  -- content-addressed
  size_bytes    INT NOT NULL,
  storage_path  VARCHAR(1024) NOT NULL   -- S3 key
);

CREATE TABLE version_chunks (
  version_id    UUID NOT NULL,
  chunk_index   INT NOT NULL,          -- position in file (0, 1, 2...)
  chunk_id      UUID NOT NULL,
  PRIMARY KEY (version_id, chunk_index)
);

CREATE TABLE shares (
  share_id      UUID PRIMARY KEY,
  file_id       UUID NOT NULL,
  owner_id      UUID NOT NULL,
  grantee_id    UUID,                  -- NULL = link share (anyone with link)
  permission    VARCHAR(32),           -- READ, WRITE
  token         VARCHAR(64) UNIQUE,    -- for link shares
  expires_at    TIMESTAMP,
  created_at    TIMESTAMP NOT NULL
);
```

---

## 5. Component Design

### Chunking: Why and How

Large files cannot be uploaded atomically — network interruptions would require restarting the entire upload. Chunking solves this:

```
File: 100MB
Chunk size: 4MB
Chunks: 25 chunks

Upload:
  For each chunk:
    1. Compute checksum (SHA-256)
    2. Check if chunk already exists on server (by checksum)
    3. If yes: skip upload (deduplication)
    4. If no: upload chunk
  
  After all chunks uploaded:
    5. Commit: tell server which chunks form this file version
```

**Content-addressable storage:**
Chunks are stored by their checksum. If two users upload the same 4MB chunk, it's stored once — deduplication is automatic at the chunk level.

```
Example: Popular document template
  User A uploads report.docx (contains a common header image)
  User B uploads similar report.docx (same header image)
  
  Header image chunk: same checksum → stored once, referenced by both
```

**Chunk size selection:**

| Chunk size | Resumable overhead | Parallelism | Dedup rate |
|---|---|---|---|
| 1MB | Very granular | High overhead | Best |
| 4MB | Balanced | Good | Good |
| 16MB | Less granular | Best throughput | Lower |
| 64MB | Coarse | Best for large files | Lowest |

**4-8MB is the sweet spot** for general file storage. Dropbox uses 4MB.

### Upload Flow

```
1. Client computes chunk checksums
2. Client sends PLAN request: file metadata + list of chunk checksums
3. Server responds: which chunks already exist (don't upload), which are needed
4. Client uploads only needed chunks (parallel, up to 5 concurrent)
5. Client sends COMMIT request: compose file from chunks
6. Server: saves file version record, sends sync notification to other devices
```

**Parallel chunk upload:**
Client can upload multiple chunks simultaneously to multiple upload servers. 100MB file / 4MB chunks = 25 chunks, uploading 5 at a time = 5 round trips (not 25).

### Sync Protocol

When a file is modified on Device A:
```
Device A:
  1. Detect file change (OS file watcher: inotify on Linux, FSEvents on Mac)
  2. Compute new chunk checksums
  3. Upload changed chunks (unchanged chunks are skipped — same checksum)
  4. Commit new version → server records change, notifies via WebSocket

Server → Device B (via WebSocket):
  "File X has a new version. Here are the new chunk checksums."

Device B:
  5. Receive notification
  6. Download only changed chunks (rest are in local cache)
  7. Reconstruct new version locally
```

**Block-level sync:** Only changed chunks are transferred, not the entire file. For a 100MB file with a small change in the middle, only the modified 4MB chunk is re-uploaded.

### Conflict Resolution

When two devices edit the same file simultaneously (both are offline):

```
Device A edits file → creates version 3A
Device B edits file → creates version 3B (from same version 2 base)

Both reconnect:
  First to sync wins: 3A is committed as version 3
  Second: server detects conflict (3B based on version 2, but current is version 3A)
  
Resolution options:
  a) Last-write-wins (Dropbox default): 3B saved as "file (Conflict copy, Dec 15).docx"
  b) Manual merge: show user both versions, ask them to merge
  c) Operational Transform (Google Docs): line-level merging (only for text files)
```

**Dropbox's approach:** Last-write-wins + conflict copy. No automatic merging. Simple but sometimes loses data.

**Google Docs' approach:** Operational Transform (OT) on text — concurrent edits merged automatically. Complex but no data loss for text. Doesn't work for binary files.

### Resumable Uploads

Large file upload interrupted? Resume from where it left off.

```
Client tracking:
  For each chunk:
    if chunk_checksum in server_acknowledged_chunks:
      skip (already uploaded)
    else:
      upload chunk
      
  Resume after interruption:
    Re-send PLAN → server tells you which chunks it already has
    Upload remaining chunks only
```

---

## 6. Why This Over That?

**Why S3 for chunk storage, not block storage or home-grown?**
S3 provides 11 nines durability via automatic replication across 3+ Availability Zones. Building equivalent durability from scratch would take years and cost more. S3's per-GB cost is also among the lowest available.

**Why PostgreSQL for metadata, not NoSQL?**
File metadata has complex relationships (files → versions → chunks, shares). SQL joins are cleaner than multi-table NoSQL queries. File operations often need ACID (move a file = update path + update parent directory atomically). Sharding by user_id provides sufficient scale.

**Why chunk deduplication at the chunk level, not file level?**
File-level deduplication misses partial overlaps. Chunk-level catches: different files with common sections, different versions of the same file (most chunks unchanged), popular templates used by many users.

**Why WebSocket for sync notifications, not polling?**
Polling at 5-second intervals × 100M active users = 20M requests/second of useless "nothing changed" responses. WebSocket maintains a persistent connection — notification arrives in <100ms without polling overhead.

---

## 7. Bottlenecks and Scaling

**Metadata database:**
- Shard by user_id (consistent hashing)
- Separate read replicas for file listing queries
- Cache hot metadata (recently accessed files) in Redis

**Chunk storage:**
- S3 handles horizontal scaling natively
- Multi-part upload for chunks > 5MB
- S3 Transfer Acceleration for uploads from far regions

**Upload throughput:**
- Multiple upload servers behind a load balancer
- Clients upload directly to S3 using pre-signed URLs (bypass app servers)
- S3 handles bandwidth — no bottleneck at app tier

**Download throughput:**
- CloudFront CDN in front of S3
- Edge caching for popular shared files
- P2P delivery for desktop clients (clients serve chunks to nearby clients)

**WebSocket connections:**
- Stateful — each client has a persistent connection to one WebSocket server
- Publish via Redis pub/sub: file change event → Redis → all WebSocket servers → find client

---

## 8. File Search

**Name search:**
PostgreSQL full-text search on filename column. Sufficient for basic file name search.

**Content search:**
Text extraction from documents (PDF, DOCX, etc.) → Elasticsearch index.
```
Upload pipeline:
  New file version → content extraction service → Elasticsearch
  
Search query:
  Client search → Elasticsearch → return matching file IDs → fetch metadata from PostgreSQL
```

---

## 9. Access Control and Sharing

**Permission model:**
```
Owner: full control (read, write, delete, share)
Editor: read + write
Viewer: read only

Inheritance:
  Folder permissions propagate to children
  File-level override possible
```

**Link sharing:**
```
Create share link:
  shares table: file_id, permission=READ, token=random_uuid, expires_at
  Share URL: https://drive.example.com/share/{token}

Recipient accesses:
  Validate token → find file → serve if not expired
  No auth required for public links
```

---

## 10. Monitoring and Observability

**Key metrics:**
- Upload success rate (target: > 99.5%)
- Upload throughput (bytes/sec)
- Chunk deduplication ratio (how much storage is saved)
- Sync latency (time from file save to notification on other device)
- Storage utilization per region

**Alerts:**
- Upload error rate > 1% → pager
- Sync notification delay > 10 seconds → investigate WebSocket servers
- S3 error rate > 0.1% → check AWS status

---

## 11. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Chunk size | 4MB | Smaller = more dedup + more API calls; larger = less dedup + better throughput |
| Conflict resolution | Last-write-wins + conflict copy | Simplicity over automatic merging |
| Storage | S3 object storage | Vendor dependency vs. massive durability + low cost |
| Metadata | PostgreSQL sharded | SQL joins vs. NoSQL write scale |
| Sync | WebSocket push | Persistent connection overhead vs. polling overhead |
| Upload path | Pre-signed S3 URLs | Bypass app servers = lower cost + higher throughput |

---

## 12. Real-World Examples

**Dropbox:**
- 4MB chunks, block-level sync
- S3 for block storage (later moved to their own storage)
- Python + Go backend
- Conflict copy for simultaneous edits

**Google Drive:**
- Operational Transform for collaborative text editing
- Proprietary Google storage (Colossus)
- Tight integration with Google Docs for real-time collaboration
- More complex sync protocol supporting simultaneous editing

**OneDrive:**
- Azure Blob Storage
- Delta sync (only changed bytes within a file)
- Deep Windows OS integration (placeholder files)

---

[← Previous — 3.6.1 LLM and RAG Copilot](../3.6.1-llm-rag-copilot-system/README.md) · [Challenges](../README.md) · [Next — 3.7.2 Job Scheduler →](../3.7.2-job-scheduler/README.md)

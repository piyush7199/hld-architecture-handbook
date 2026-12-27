# HLD Diagrams: File Storage System

## Table of Contents
1. [System Overview](#1-system-overview)
2. [Upload Architecture](#2-upload-architecture)
3. [Download and CDN Architecture](#3-download-and-cdn-architecture)
4. [Sync Architecture](#4-sync-architecture)
5. [Data Model Relationships](#5-data-model-relationships)
6. [Storage Layer Detail](#6-storage-layer-detail)
7. [Sharing Architecture](#7-sharing-architecture)
8. [Search Architecture](#8-search-architecture)
9. [Multi-Region Architecture](#9-multi-region-architecture)
10. [Deduplication Flow](#10-deduplication-flow)

---

## 1. System Overview

**Complete file storage system with all major components and their relationships.**

```mermaid
graph TB
  subgraph Clients
    WEB[Web Browser]
    DESK[Desktop Client]
    MOB[Mobile App]
  end

  subgraph API_Layer["API Layer"]
    GW[API Gateway / Load Balancer]
    META[Metadata Service]
    UPLOAD[Upload Service]
    NOTIF[Notification Service WebSocket]
  end

  subgraph Storage_Layer["Storage Layer"]
    S3[Chunk Store S3 / Object Storage]
    PG[Metadata DB PostgreSQL sharded]
    REDIS[Redis Cache]
    ES[Elasticsearch File Search]
  end

  subgraph Async_Layer["Async Processing"]
    KAFKA[Kafka Change Events]
    SYNC[Sync Worker]
    EXTRACT[Content Extractor PDF, DOCX]
  end

  WEB --> GW
  DESK --> GW
  MOB --> GW

  GW --> META
  GW --> UPLOAD
  GW --> NOTIF

  META --> PG
  META --> REDIS

  UPLOAD --> S3
  UPLOAD --> PG
  UPLOAD --> KAFKA

  KAFKA --> SYNC
  KAFKA --> EXTRACT

  SYNC --> NOTIF
  EXTRACT --> ES

  NOTIF --> WEB
  NOTIF --> DESK
  NOTIF --> MOB
```

**Key flows:**
1. Client uploads via Upload Service → S3 chunks + PostgreSQL metadata
2. Upload publishes to Kafka
3. Sync Worker reads Kafka → pushes notifications via WebSocket
4. Content Extractor reads Kafka → indexes in Elasticsearch for search

---

## 2. Upload Architecture

**How a file upload works — from client to committed version.**

```mermaid
sequenceDiagram
  participant C as Desktop Client
  participant US as Upload Service
  participant PG as PostgreSQL
  participant S3 as S3 Chunk Store

  C->>C: Chunk file (4MB chunks)
  C->>C: Compute SHA-256 per chunk

  C->>US: POST /upload/plan {file_meta, chunk_checksums[]}
  US->>PG: SELECT chunk_id FROM chunks WHERE checksum IN (...)
  PG-->>US: existing_chunk_checksums[]
  US-->>C: needed_chunks[] (checksums not yet on server)

  loop For each needed chunk (parallel, max 5)
    C->>US: GET /upload/presigned-url {checksum}
    US->>S3: generate_presigned_url(key=checksum)
    S3-->>US: presigned_url
    US-->>C: presigned_url

    C->>S3: PUT chunk directly (bypass app tier)
    S3-->>C: 200 OK
  end

  C->>US: POST /upload/commit {file_meta, chunk_checksums[]}
  US->>PG: BEGIN TRANSACTION
  US->>PG: INSERT/UPDATE file record
  US->>PG: INSERT file_version record
  US->>PG: INSERT version_chunks records
  US->>PG: COMMIT

  US->>Kafka: publish file_changed event
  US-->>C: 201 Created {file_id, version_id}
```

**Key design decisions in this flow:**
- Pre-signed URLs: clients upload directly to S3 (bypass app servers = no bandwidth bottleneck)
- Plan before upload: server tells client which chunks to skip (deduplication + resumability)
- Transactional commit: all version_chunks records created atomically

---

## 3. Download and CDN Architecture

**How file downloads are served efficiently at global scale.**

```mermaid
graph LR
  subgraph Clients["Clients (global)"]
    EU_CLIENT[EU Client]
    US_CLIENT[US Client]
    ASIA_CLIENT[Asia Client]
  end

  subgraph CDN["CloudFront CDN - 285 edge locations"]
    EU_EDGE[EU Edge]
    US_EDGE[US Edge]
    ASIA_EDGE[Asia Edge]
  end

  subgraph Origin["Origin - AWS us-east-1"]
    META2[Metadata Service]
    S3_2[S3 Chunk Store]
  end

  EU_CLIENT -->|1 Get file metadata| META2
  META2 -->|2 Return chunk list + CDN URLs| EU_CLIENT

  EU_CLIENT -->|3 Fetch chunk| EU_EDGE
  EU_EDGE -->|Cache HIT| EU_CLIENT
  EU_EDGE -.->|Cache MISS: fetch from S3| S3_2
  S3_2 -.->|chunk data| EU_EDGE
  EU_EDGE -.->|cached for next time| EU_EDGE

  US_CLIENT --> US_EDGE
  ASIA_CLIENT --> ASIA_EDGE
```

**Cache key:** `{chunk_checksum}` — same chunk for different users hits the same CDN cache entry.

**Cache headers for chunks:**
```
Cache-Control: public, max-age=31536000, immutable
```
Chunks are immutable (content-addressed). Once cached at CDN edge, never invalidated.

---

## 4. Sync Architecture

**How changes on one device reach other devices.**

```mermaid
graph TB
  subgraph Device_A["Device A - made the change"]
    DA[Desktop Client]
  end

  subgraph Server_Layer["Server Infrastructure"]
    US2[Upload Service]
    KAFKA2[Kafka - file_changed topic]
    SYNC2[Sync Worker]
    WS_SRV[WebSocket Server pool]
    REDIS2[Redis Pub/Sub User sessions]
  end

  subgraph Device_B["Device B - must receive change"]
    DB[Desktop Client]
  end

  subgraph Device_C["Device C - mobile"]
    DC[Mobile Client]
  end

  DA -->|Upload + commit| US2
  US2 -->|publish event| KAFKA2
  KAFKA2 -->|consume| SYNC2

  SYNC2 -->|look up which WS server for each device| REDIS2
  SYNC2 -->|push sync notification| WS_SRV

  WS_SRV -->|WebSocket push| DB
  WS_SRV -->|WebSocket push| DC

  DB -->|detect: file X changed| DB
  DB -->|download only new chunks| CDN
```

**WebSocket server sticky routing:**
When client connects, record `user_id → ws_server_id` in Redis.
Sync worker reads this map to know which WebSocket server holds each user's connection.
If user has 3 devices, each may be on a different WebSocket server.

---

## 5. Data Model Relationships

**Entity-relationship diagram for file storage metadata.**

```mermaid
erDiagram
  USERS {
    uuid user_id PK
    string email
    bigint storage_quota_bytes
    bigint storage_used_bytes
  }

  FILES {
    uuid file_id PK
    uuid owner_id FK
    uuid parent_folder_id FK
    string name
    string mime_type
    bigint size_bytes
    string checksum
    int current_version
    boolean is_deleted
    timestamp created_at
    timestamp updated_at
  }

  FILE_VERSIONS {
    uuid version_id PK
    uuid file_id FK
    int version_num
    bigint size_bytes
    string checksum
    timestamp created_at
  }

  CHUNKS {
    uuid chunk_id PK
    string checksum UK
    int size_bytes
    string storage_path
  }

  VERSION_CHUNKS {
    uuid version_id FK
    int chunk_index
    uuid chunk_id FK
  }

  SHARES {
    uuid share_id PK
    uuid file_id FK
    uuid owner_id FK
    uuid grantee_id
    string permission
    string token UK
    timestamp expires_at
  }

  USERS ||--o{ FILES : "owns"
  FILES ||--o{ FILE_VERSIONS : "has versions"
  FILE_VERSIONS ||--o{ VERSION_CHUNKS : "composed of"
  CHUNKS ||--o{ VERSION_CHUNKS : "referenced by"
  FILES ||--o{ SHARES : "has shares"
```

---

## 6. Storage Layer Detail

**How chunks flow from client to permanent storage.**

```mermaid
graph TB
  subgraph Upload_Flow["Upload flow - chunk lifecycle"]
    C2[Client]
    PLAN[Plan API - check existing]
    PRESIGN[Pre-sign API - get S3 URL]
    S3_UPLOAD[S3 Multipart Upload]
    COMMIT[Commit API - save version]
  end

  subgraph Chunk_Store["S3 Chunk Store"]
    S3_STD[S3 Standard - hot chunks < 90 days]
    S3_IA[S3 Infrequent Access - 90-365 days]
    S3_GLACIER[S3 Glacier - deleted versions > 1 year]
  end

  C2 -->|check needed| PLAN
  PLAN -->|missing chunks| C2
  C2 -->|get URL| PRESIGN
  PRESIGN -->|pre-signed URL| C2
  C2 -->|PUT chunk| S3_UPLOAD
  S3_UPLOAD --> S3_STD
  C2 -->|finalize version| COMMIT

  S3_STD -->|lifecycle rule: 90 days| S3_IA
  S3_IA -->|lifecycle rule: 365 days + deleted| S3_GLACIER
```

**Lifecycle management:**
- Active chunks (recent uploads): S3 Standard (~$0.023/GB/month)
- Old chunks, infrequently accessed: S3 Infrequent Access (~$0.0125/GB/month)
- Deleted file versions, archived: S3 Glacier (~$0.004/GB/month)

---

## 7. Sharing Architecture

**How file sharing and access control works.**

```mermaid
graph LR
  subgraph Owner_Side["File Owner"]
    OWNER[Owner User]
    SHARE_API[Share API]
  end

  subgraph Share_Store["Share Storage"]
    PG_SHARE[PostgreSQL - shares table]
    LINK[Share Link https://app/s/token123]
  end

  subgraph Recipient_Side["File Recipient"]
    EMAIL_RECIP[Specific User via Email]
    ANON[Anyone with Link]
  end

  OWNER -->|POST /share {file_id, grantee_email, permission}| SHARE_API
  SHARE_API -->|INSERT share record| PG_SHARE
  SHARE_API -->|Send email with link| EMAIL_RECIP

  OWNER -->|POST /share {file_id, permission=READ, link=true}| SHARE_API
  SHARE_API -->|INSERT share record with token| PG_SHARE
  SHARE_API -->|Return share URL| OWNER

  ANON -->|GET /s/token123| SHARE_API
  SHARE_API -->|Validate token, check expiry| PG_SHARE
  PG_SHARE -->|Valid| SHARE_API
  SHARE_API -->|Return file or redirect to download| ANON
```

---

## 8. Search Architecture

**Dual-mode search: name search (PostgreSQL) + content search (Elasticsearch).**

```mermaid
graph TB
  subgraph Index_Pipeline["Indexing Pipeline async"]
    KAFKA3[Kafka - file_committed events]
    CONTENT_EXT[Content Extractor PDF, DOCX, TXT]
    ES[Elasticsearch Index]
  end

  subgraph Query_Layer["Query Layer"]
    SEARCH_API[Search API]
    PG2[PostgreSQL - metadata]
    ES2[Elasticsearch - content]
  end

  KAFKA3 -->|new file version| CONTENT_EXT
  CONTENT_EXT -->|extracted text| ES

  USER[User searches] -->|query| SEARCH_API

  SEARCH_API -->|name contains X?| PG2
  SEARCH_API -->|content contains X?| ES2

  PG2 -->|file IDs| SEARCH_API
  ES2 -->|file IDs + snippets| SEARCH_API
  SEARCH_API -->|merged, ranked results| USER
```

---

## 9. Multi-Region Architecture

**How data is distributed across AWS regions for global users.**

```mermaid
graph TB
  subgraph US_Region["AWS us-east-1 Primary"]
    US_API[API Servers]
    US_PG[PostgreSQL Primary]
    US_S3[S3 Bucket US]
  end

  subgraph EU_Region["AWS eu-west-1 Secondary"]
    EU_API[API Servers]
    EU_PG[PostgreSQL Read Replica]
    EU_S3[S3 Bucket EU Cross-Region Replication]
  end

  subgraph ASIA_Region["AWS ap-southeast-1 Secondary"]
    ASIA_API[API Servers]
    ASIA_PG[PostgreSQL Read Replica]
  end

  US_PG -->|async replication| EU_PG
  US_PG -->|async replication| ASIA_PG
  US_S3 -->|CRR - Cross-Region Replication| EU_S3

  EU_USER[EU User] -->|reads| EU_API
  EU_API -->|read metadata| EU_PG
  EU_API -->|read chunks| EU_S3

  EU_USER -->|writes| US_API
  US_API -->|write metadata| US_PG
  US_API -->|write chunks| US_S3
```

**Write path always goes to primary (US).** Cross-region writes add ~100ms latency but ensure consistency.
**Read path is local** (~2ms within region vs 100ms cross-region).

---

## 10. Deduplication Flow

**How chunk-level deduplication saves storage.**

```mermaid
graph TB
  subgraph User_A_Upload["User A uploads Document.docx"]
    UA[User A]
    CHUNK_A1[Chunk 1 - SHA-256: abc123]
    CHUNK_A2[Chunk 2 - SHA-256: def456]
    CHUNK_A3[Chunk 3 - SHA-256: ghi789]
  end

  subgraph User_B_Upload["User B uploads similar document - same template"]
    UB[User B]
    CHUNK_B1[Chunk 1 - SHA-256: abc123 same!]
    CHUNK_B2[Chunk 2 - SHA-256: xyz999 different]
    CHUNK_B3[Chunk 3 - SHA-256: ghi789 same!]
  end

  subgraph S3_Storage["S3 - 4 objects stored not 6"]
    S3_ABC[abc123 - stored once]
    S3_DEF[def456]
    S3_GHI[ghi789 - stored once]
    S3_XYZ[xyz999]
  end

  UA --> CHUNK_A1 --> S3_ABC
  UA --> CHUNK_A2 --> S3_DEF
  UA --> CHUNK_A3 --> S3_GHI

  UB -->|check: abc123 exists?| CHUNK_B1
  CHUNK_B1 -->|YES - skip upload| S3_ABC
  UB --> CHUNK_B2 --> S3_XYZ
  UB -->|check: ghi789 exists?| CHUNK_B3
  CHUNK_B3 -->|YES - skip upload| S3_GHI
```

**Result:** 6 logical chunks, 4 physical objects in S3. User B's upload is 50% faster (only 1 of 3 chunks needed uploading). Storage cost reduced by 33%.

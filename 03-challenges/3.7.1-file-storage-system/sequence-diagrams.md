# Sequence Diagrams: File Storage System

## Table of Contents
1. [File Upload (New File)](#1-file-upload-new-file)
2. [File Upload (Updated File - Block Delta)](#2-file-upload-updated-file---block-delta)
3. [File Download](#3-file-download)
4. [Cross-Device Sync](#4-cross-device-sync)
5. [Conflict Resolution](#5-conflict-resolution)
6. [File Share Creation and Access](#6-file-share-creation-and-access)
7. [File Deletion and Recovery](#7-file-deletion-and-recovery)
8. [Resumable Upload Recovery](#8-resumable-upload-recovery)

---

## 1. File Upload (New File)

**Happy path: user uploads a new 12MB file (3 chunks of 4MB).**

```mermaid
sequenceDiagram
  participant C as Desktop Client
  participant US as Upload Service
  participant PG as PostgreSQL
  participant S3 as S3 Chunk Store
  participant K as Kafka

  C->>C: Chunk file into 4MB blocks
  C->>C: SHA-256 each chunk: [abc, def, ghi]

  C->>US: POST /files/plan {name, size, checksums:[abc,def,ghi]}
  US->>PG: SELECT chunk_id FROM chunks WHERE checksum IN (abc,def,ghi)
  PG-->>US: [] (none exist)
  US-->>C: needed: [abc, def, ghi]

  par Parallel chunk upload (3 concurrent)
    C->>US: GET /presigned-url?checksum=abc
    US->>S3: generate_presigned_put_url(key=abc)
    S3-->>US: url_abc
    US-->>C: url_abc
    C->>S3: PUT url_abc + chunk_data
    S3-->>C: 200 OK

    C->>US: GET /presigned-url?checksum=def
    US-->>C: url_def
    C->>S3: PUT url_def + chunk_data
    S3-->>C: 200 OK

    C->>US: GET /presigned-url?checksum=ghi
    US-->>C: url_ghi
    C->>S3: PUT url_ghi + chunk_data
    S3-->>C: 200 OK
  end

  C->>US: POST /files/commit {name, checksums:[abc,def,ghi], idempotency_key}
  US->>PG: BEGIN TRANSACTION
  US->>PG: INSERT INTO files (file_id, owner_id, name, ...)
  US->>PG: INSERT INTO file_versions (version_id, file_id, version_num=1)
  US->>PG: INSERT INTO chunks (chunk_id, checksum=abc, storage_path)
  US->>PG: INSERT INTO chunks (chunk_id, checksum=def, storage_path)
  US->>PG: INSERT INTO chunks (chunk_id, checksum=ghi, storage_path)
  US->>PG: INSERT INTO version_chunks (version_id, chunk_index=0, chunk_id=abc)
  US->>PG: INSERT INTO version_chunks (version_id, chunk_index=1, chunk_id=def)
  US->>PG: INSERT INTO version_chunks (version_id, chunk_index=2, chunk_id=ghi)
  US->>PG: COMMIT
  PG-->>US: success

  US->>K: publish {event: file_created, file_id, owner_id, version_id}
  US-->>C: 201 Created {file_id: xyz, version_id: v1}
```

---

## 2. File Upload (Updated File - Block Delta)

**User edits a file. Only the middle chunk changed. Only 1 of 3 chunks re-uploaded.**

```mermaid
sequenceDiagram
  participant C as Desktop Client
  participant US as Upload Service
  participant PG as PostgreSQL
  participant S3 as S3 Chunk Store

  note over C: User edits document.
  note over C: Chunk 2 changed. Chunks 1 and 3 unchanged.

  C->>C: Recompute chunks: [abc, NEW_def, ghi]
  C->>C: abc and ghi: same as before. NEW_def: new checksum.

  C->>US: POST /files/{file_id}/plan {checksums:[abc, NEW_def, ghi]}
  US->>PG: SELECT checksum FROM chunks WHERE checksum IN (abc, NEW_def, ghi)
  PG-->>US: [abc, ghi] (exist already)
  US-->>C: needed: [NEW_def]

  note over C: Only upload 1 chunk (33% of file data). Chunks 1,3 reused.

  C->>US: GET /presigned-url?checksum=NEW_def
  US-->>C: url_new_def
  C->>S3: PUT url_new_def + chunk_data
  S3-->>C: 200 OK

  C->>US: POST /files/{file_id}/commit {checksums:[abc, NEW_def, ghi]}
  US->>PG: INSERT INTO file_versions (version_num=2, ...)
  US->>PG: INSERT INTO version_chunks (index=0, chunk=abc)
  US->>PG: INSERT INTO version_chunks (index=1, chunk=NEW_def)
  US->>PG: INSERT INTO version_chunks (index=2, chunk=ghi)
  PG-->>US: success
  US-->>C: 200 OK {version_id: v2}

  note over C,S3: abc and ghi reused from v1. No redundant S3 writes.
```

---

## 3. File Download

**User downloads a file from the web browser.**

```mermaid
sequenceDiagram
  participant B as Browser
  participant META as Metadata Service
  participant PG as PostgreSQL
  participant CDN as CloudFront CDN
  participant S3 as S3 Chunk Store

  B->>META: GET /files/{file_id}
  META->>PG: SELECT file, latest_version, chunks
  PG-->>META: {file_meta, chunks:[{checksum:abc,index:0}, {checksum:def,index:1}]}
  META-->>B: {file_meta, download_urls:[cdn_url_abc, cdn_url_def]}

  note over B: Browser downloads and reassembles chunks in order.

  par Parallel chunk download
    B->>CDN: GET cdn_url_abc
    CDN-->>B: chunk_data (HIT or fetch from S3)

    B->>CDN: GET cdn_url_def
    CDN->>S3: GET s3://chunks/def (MISS)
    S3-->>CDN: chunk_data
    CDN-->>B: chunk_data (now cached at CDN)
  end

  B->>B: Reassemble chunks in order → file
  B->>B: Verify SHA-256 of reassembled file
```

---

## 4. Cross-Device Sync

**Device A uploads a change. Device B receives notification and downloads delta.**

```mermaid
sequenceDiagram
  participant DA as Device A Desktop
  participant US as Upload Service
  participant K as Kafka
  participant SW as Sync Worker
  participant WS as WebSocket Server
  participant DB as Device B Mobile

  DA->>US: Upload + commit new version (as in diagram 1 or 2)
  US->>K: publish {event: file_changed, file_id, version_id, owner_id}

  K-->>SW: consume event

  SW->>PG: SELECT device_sessions WHERE user_id = owner_id
  PG-->>SW: [{device_id: DeviceB, ws_server_id: ws_42}]

  SW->>WS: route_to_ws_server(ws_42, {user_id, file_id, version_id, new_checksums})
  WS->>DB: WebSocket push {type: file_changed, file_id, version_id, checksums:[abc,NEW_def,ghi]}

  DB->>DB: Compare received checksums vs local chunks
  DB->>DB: local has: abc, old_def, ghi. Need: NEW_def

  DB->>CDN: GET chunk NEW_def
  CDN-->>DB: chunk_data

  DB->>DB: Update local version: replace old_def with NEW_def
  DB->>DB: Verify file integrity (SHA-256 of assembled file)
  DB->>DB: Update file on disk

  note over DB: Sync complete. Device B has the updated file.
```

---

## 5. Conflict Resolution

**Two devices edit the same file offline and both try to sync.**

```mermaid
sequenceDiagram
  participant DA as Device A offline
  participant DB as Device B offline
  participant US as Upload Service
  participant PG as PostgreSQL

  note over DA,DB: Both devices offline. Base version: v2.

  DA->>DA: Edit file → creates local changes (v3-candidate-A)
  DB->>DB: Edit file → creates local changes (v3-candidate-B)

  note over DA: Device A reconnects first.

  DA->>US: POST /files/{id}/commit {base_version_id: v2, checksums: [A chunks]}
  US->>PG: SELECT current_version FROM files WHERE file_id = ?
  PG-->>US: current_version_id = v2 (matches base!)
  US->>PG: INSERT file_versions (version_num=3, ...)
  US-->>DA: 200 OK {version_id: v3}

  note over DB: Device B reconnects.

  DB->>US: POST /files/{id}/commit {base_version_id: v2, checksums: [B chunks]}
  US->>PG: SELECT current_version FROM files WHERE file_id = ?
  PG-->>US: current_version_id = v3 (MISMATCH! base was v2, current is v3)
  
  note over US: Conflict detected!

  US->>PG: INSERT INTO files (file_id=NEW_ID, name="document (Conflict copy, Dec 15).docx", ...)
  US->>PG: INSERT INTO file_versions (version_num=1, chunks=B_chunks)
  US-->>DB: 200 OK {conflict: true, conflict_file_id: NEW_ID, original_file_id: original_id}

  DB->>DB: Notify user: "Conflict detected, saved as 'document (Conflict copy, Dec 15).docx'"
```

---

## 6. File Share Creation and Access

**Owner creates a shareable link. Recipient accesses via link.**

```mermaid
sequenceDiagram
  participant O as File Owner
  participant SHARE_API as Share API
  participant PG as PostgreSQL
  participant EMAIL as Email Service
  participant R as Recipient (External)

  O->>SHARE_API: POST /files/{id}/shares {permission: READ, link: true, expires_in: 7days}
  SHARE_API->>SHARE_API: Generate random token (UUID)
  SHARE_API->>PG: INSERT INTO shares {file_id, owner_id, token, permission=READ, expires_at=now+7d}
  PG-->>SHARE_API: success
  SHARE_API-->>O: {share_url: "https://app/s/eyJhbGciOiJIUzI1NiJ9"}

  note over O: Owner sends link to recipient.

  R->>SHARE_API: GET /s/eyJhbGciOiJIUzI1NiJ9
  SHARE_API->>PG: SELECT * FROM shares WHERE token = ?
  PG-->>SHARE_API: {file_id, permission=READ, expires_at=Dec22}
  
  SHARE_API->>SHARE_API: Check: is now() < expires_at? YES
  SHARE_API->>PG: SELECT file_meta, chunks FROM files JOIN versions JOIN chunks
  PG-->>SHARE_API: file metadata and chunk list

  SHARE_API-->>R: {file_name, download_urls: [chunk_urls...]}

  R->>CDN: Download chunks
  CDN-->>R: file data
```

---

## 7. File Deletion and Recovery

**User deletes a file. Version history retained for 30 days (soft delete).**

```mermaid
sequenceDiagram
  participant U as User
  participant META as Metadata Service
  participant PG as PostgreSQL

  U->>META: DELETE /files/{file_id}
  META->>PG: UPDATE files SET is_deleted=TRUE, deleted_at=NOW() WHERE file_id=?
  PG-->>META: success
  META-->>U: 200 OK

  note over PG: File soft-deleted. Chunks NOT deleted. Versions retained.

  note over U: User realizes they need the file.

  U->>META: POST /files/{file_id}/restore
  META->>PG: SELECT is_deleted, deleted_at FROM files WHERE file_id=?
  PG-->>META: {is_deleted: true, deleted_at: Dec 10}
  META->>META: Check: is deleted_at within 30 days? YES.
  META->>PG: UPDATE files SET is_deleted=FALSE, deleted_at=NULL WHERE file_id=?
  PG-->>META: success
  META-->>U: 200 OK {file restored}

  note over PG: Background job: permanently delete files older than 30 days.
```

---

## 8. Resumable Upload Recovery

**Upload interrupted mid-way. Client resumes without re-uploading completed chunks.**

```mermaid
sequenceDiagram
  participant C as Desktop Client
  participant US as Upload Service
  participant S3 as S3 Chunk Store

  note over C: Starting upload of 25-chunk file.

  C->>US: POST /files/plan {checksums: [a0, a1, ... a24]}
  US-->>C: needed: [a0, a1, ... a24] (all new)

  C->>S3: Upload chunk a0 ✓
  C->>S3: Upload chunk a1 ✓
  C->>S3: Upload chunk a2 ✓

  note over C: Network drops. Upload interrupted at chunk a3.

  note over C: Client restarts / network recovers.

  C->>US: POST /files/plan {checksums: [a0, a1, ... a24]}
  US->>S3: Check which keys exist: a0, a1, a2 exist
  US-->>C: needed: [a3, a4, ... a24]

  note over C: Resume from a3. a0, a1, a2 already on server — skip them.

  C->>S3: Upload chunk a3 ✓
  C->>S3: Upload chunk a4 ✓
  note over C: ... continue from where we left off

  C->>US: POST /files/commit {checksums: [a0 ... a24]}
  US-->>C: 201 Created
```

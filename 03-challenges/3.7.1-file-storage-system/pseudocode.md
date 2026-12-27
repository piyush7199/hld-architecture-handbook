# Pseudocode: File Storage System

## Table of Contents
- [Section 1: Chunk Management](#section-1-chunk-management)
- [Section 2: Upload Protocol](#section-2-upload-protocol)
- [Section 3: Sync Protocol](#section-3-sync-protocol)
- [Section 4: Conflict Detection and Resolution](#section-4-conflict-detection-and-resolution)
- [Section 5: File Download](#section-5-file-download)
- [Section 6: Access Control](#section-6-access-control)
- [Section 7: Storage Lifecycle](#section-7-storage-lifecycle)

---

## Section 1: Chunk Management

### compute_file_chunks()
**Purpose:** Split a file into fixed-size chunks and compute checksums

**Parameters:**
- file_path: string — path to file on disk
- chunk_size: int — size in bytes (default 4MB = 4,194,304)

**Returns:** list of ChunkInfo objects with checksum and byte range

**Algorithm:**
```
function compute_file_chunks(file_path, chunk_size = 4_194_304):
  chunks = []
  file = open(file_path, "rb")
  chunk_index = 0
  byte_offset = 0

  while not file.eof():
    data = file.read(chunk_size)
    if len(data) == 0: break

    checksum = sha256(data)
    chunks.append({
      index: chunk_index,
      checksum: checksum,
      size: len(data),
      byte_offset: byte_offset
    })
    chunk_index += 1
    byte_offset += len(data)

  file.close()
  return chunks
```

**Time Complexity:** O(n) where n = file size

---

### verify_chunk_integrity()
**Purpose:** Verify a downloaded chunk's integrity before assembling

**Parameters:**
- chunk_data: bytes — raw chunk bytes
- expected_checksum: string — SHA-256 from server

**Returns:** bool — true if integrity verified

**Algorithm:**
```
function verify_chunk_integrity(chunk_data, expected_checksum):
  actual_checksum = sha256(chunk_data)
  if actual_checksum != expected_checksum:
    log_error("Chunk corruption detected", expected=expected_checksum, actual=actual_checksum)
    return false
  return true
```

---

## Section 2: Upload Protocol

### plan_upload()
**Purpose:** Ask server which chunks need to be uploaded (deduplication check)

**Parameters:**
- file_meta: FileMeta — name, size, path
- chunks: list[ChunkInfo] — from compute_file_chunks()

**Returns:** list of checksums that need to be uploaded

**Algorithm:**
```
function plan_upload(file_meta, chunks):
  checksums = [chunk.checksum for chunk in chunks]
  
  response = api.post("/files/plan", {
    file_name: file_meta.name,
    file_size: file_meta.size,
    chunk_checksums: checksums
  })
  
  needed_checksums = set(response.needed_checksums)
  chunks_to_upload = [chunk for chunk in chunks if chunk.checksum in needed_checksums]
  
  log("Dedup: uploading {len(chunks_to_upload)} of {len(chunks)} chunks")
  return chunks_to_upload
```

---

### upload_chunks_parallel()
**Purpose:** Upload required chunks in parallel using pre-signed S3 URLs

**Parameters:**
- file_path: string — local file path
- chunks_to_upload: list[ChunkInfo]
- max_concurrent: int — max parallel uploads (default 5)

**Returns:** int — number of successfully uploaded chunks

**Algorithm:**
```
function upload_chunks_parallel(file_path, chunks_to_upload, max_concurrent = 5):
  success_count = 0
  semaphore = Semaphore(max_concurrent)
  errors = []

  function upload_one_chunk(chunk):
    with semaphore:
      try:
        // Get pre-signed URL from server
        presigned_url = api.get("/presigned-url?checksum=" + chunk.checksum)
        
        // Read chunk from file at correct byte offset
        chunk_data = read_bytes(file_path, chunk.byte_offset, chunk.size)
        
        // Upload directly to S3
        response = http.put(presigned_url, body=chunk_data)
        
        if response.status == 200:
          success_count += 1
        else:
          errors.append({chunk: chunk, error: response.status})
      except Exception as e:
        errors.append({chunk: chunk, error: str(e)})

  // Run all uploads concurrently
  threads = [Thread(upload_one_chunk, chunk) for chunk in chunks_to_upload]
  threads.start_all()
  threads.wait_all()

  if len(errors) > 0:
    throw UploadError("Failed chunks: " + str(errors))

  return success_count
```

**Time Complexity:** O(total_bytes / bandwidth) with parallelism

---

### commit_upload()
**Purpose:** Finalize upload — create file version record on server

**Parameters:**
- file_id: string — existing file ID, or null for new file
- file_name: string
- all_chunk_checksums: list[string] — in order (index 0, 1, 2...)
- idempotency_key: string — UUID generated before first attempt

**Returns:** {file_id, version_id, version_num}

**Algorithm:**
```
function commit_upload(file_id, file_name, all_chunk_checksums, idempotency_key):
  request = {
    file_id: file_id,
    file_name: file_name,
    chunk_checksums: all_chunk_checksums,
    idempotency_key: idempotency_key
  }
  
  // Retry up to 3 times on network failure
  for attempt in range(3):
    try:
      response = api.post("/files/commit", request)
      return {
        file_id: response.file_id,
        version_id: response.version_id,
        version_num: response.version_num
      }
    except NetworkError:
      if attempt < 2:
        sleep(exponential_backoff(attempt))
      else:
        throw
```

---

### server_handle_commit()
**Purpose:** Server-side: atomically create file version from committed chunks

**Parameters:**
- owner_id: string
- file_id: string — null for new file
- file_name: string
- chunk_checksums: list[string] — in chunk order
- idempotency_key: string

**Returns:** {file_id, version_id, version_num}

**Algorithm:**
```
function server_handle_commit(owner_id, file_id, file_name, chunk_checksums, idempotency_key):
  // Idempotency check
  cached = idempotency_cache.get(idempotency_key)
  if cached != null:
    return cached  // Return same response as first time

  db.begin_transaction()
  try:
    // Create or update file record
    if file_id == null:
      file_id = generate_uuid()
      db.insert("files", {
        file_id: file_id,
        owner_id: owner_id,
        name: file_name,
        created_at: now()
      })
    
    // Create version record
    version_num = db.query_one(
      "SELECT COALESCE(MAX(version_num), 0) + 1 FROM file_versions WHERE file_id = ?",
      [file_id]
    )
    version_id = generate_uuid()
    db.insert("file_versions", {
      version_id: version_id,
      file_id: file_id,
      version_num: version_num,
      created_at: now()
    })
    
    // Record chunk associations
    total_size = 0
    for index, checksum in enumerate(chunk_checksums):
      chunk = db.query_one("SELECT chunk_id, size_bytes FROM chunks WHERE checksum = ?", [checksum])
      if chunk == null:
        throw ChunkNotFoundError("Chunk " + checksum + " not on server — upload it first")
      
      db.insert("version_chunks", {
        version_id: version_id,
        chunk_index: index,
        chunk_id: chunk.chunk_id
      })
      total_size += chunk.size_bytes
    
    // Update file size
    db.update("files", {size_bytes: total_size, updated_at: now()}, where_file_id=file_id)
    
    db.commit()
  except:
    db.rollback()
    throw

  result = {file_id: file_id, version_id: version_id, version_num: version_num}
  
  // Cache for idempotency
  idempotency_cache.set(idempotency_key, result, ttl=86400)  // 24 hours
  
  // Trigger sync to other devices
  kafka.publish("file_changed", {
    owner_id: owner_id,
    file_id: file_id,
    version_id: version_id,
    new_checksums: chunk_checksums
  })
  
  return result
```

---

## Section 3: Sync Protocol

### client_sync_handler()
**Purpose:** Handle incoming sync notification — download and apply file changes

**Parameters:**
- notification: SyncNotification — {file_id, version_id, new_checksums[]}

**Returns:** void

**Algorithm:**
```
function client_sync_handler(notification):
  local_file = local_cache.get(notification.file_id)
  
  if local_file == null:
    // New file — download everything
    download_all_chunks(notification.file_id, notification.version_id, notification.new_checksums)
    return
  
  // Compute which chunks we already have locally
  local_checksums = set(local_file.chunk_checksums)
  remote_checksums = notification.new_checksums
  
  missing_checksums = [c for c in remote_checksums if c not in local_checksums]
  
  log("Sync: need to download " + len(missing_checksums) + " of " + len(remote_checksums) + " chunks")
  
  // Download only missing chunks
  for checksum in missing_checksums:
    chunk_url = get_cdn_url(checksum)
    chunk_data = http.get(chunk_url)
    
    if not verify_chunk_integrity(chunk_data, checksum):
      throw IntegrityError("Chunk " + checksum + " corrupted in transit")
    
    local_chunk_cache.store(checksum, chunk_data)
  
  // Reassemble file from chunks in order
  output_file = create_temp_file()
  for checksum in remote_checksums:
    chunk_data = local_chunk_cache.get(checksum)
    output_file.append(chunk_data)
  
  // Atomic replace: prevent partial writes from corrupting local file
  atomic_replace(local_file.local_path, output_file)
  local_cache.update(notification.file_id, {
    version_id: notification.version_id,
    chunk_checksums: remote_checksums
  })
```

---

## Section 4: Conflict Detection and Resolution

### detect_conflict()
**Purpose:** Server-side: detect if a commit conflicts with concurrent changes

**Parameters:**
- file_id: string
- base_version_id: string — version client branched from
- new_checksums: list[string] — client's new version

**Returns:** {has_conflict: bool, current_version_id: string}

**Algorithm:**
```
function detect_conflict(file_id, base_version_id, new_checksums):
  current_version = db.query_one(
    "SELECT version_id FROM files WHERE file_id = ?",
    [file_id]
  )
  
  if current_version.version_id == base_version_id:
    // No conflict: current version matches what client branched from
    return {has_conflict: false, current_version_id: current_version.version_id}
  else:
    // Conflict: someone else committed after client's last sync
    return {has_conflict: true, current_version_id: current_version.version_id}
```

---

### create_conflict_copy()
**Purpose:** Save conflicting version as a separate file (conflict copy)

**Parameters:**
- original_file_id: string
- conflict_checksums: list[string]
- conflict_device_id: string

**Returns:** {conflict_file_id: string}

**Algorithm:**
```
function create_conflict_copy(original_file_id, conflict_checksums, conflict_device_id):
  original = db.query_one("SELECT name, owner_id FROM files WHERE file_id = ?", [original_file_id])
  
  // Generate conflict copy name
  base_name = remove_extension(original.name)
  extension = get_extension(original.name)
  date_str = format_date(now(), "MMM dd yyyy")
  conflict_name = base_name + " (Conflict copy, " + date_str + ")" + extension
  
  conflict_file_id = generate_uuid()
  db.begin_transaction()
  
  db.insert("files", {
    file_id: conflict_file_id,
    owner_id: original.owner_id,
    name: conflict_name,
    created_at: now()
  })
  
  version_id = generate_uuid()
  db.insert("file_versions", {
    version_id: version_id,
    file_id: conflict_file_id,
    version_num: 1,
    created_at: now()
  })
  
  for index, checksum in enumerate(conflict_checksums):
    chunk = db.query_one("SELECT chunk_id FROM chunks WHERE checksum = ?", [checksum])
    db.insert("version_chunks", {
      version_id: version_id,
      chunk_index: index,
      chunk_id: chunk.chunk_id
    })
  
  db.commit()
  
  return {conflict_file_id: conflict_file_id, conflict_file_name: conflict_name}
```

---

## Section 5: File Download

### download_file()
**Purpose:** Download a file by fetching and assembling chunks

**Parameters:**
- file_id: string
- version_id: string — null for latest version
- output_path: string — where to save the file

**Returns:** int — total bytes written

**Algorithm:**
```
function download_file(file_id, version_id, output_path):
  // Get file metadata and chunk list from server
  metadata = api.get("/files/" + file_id + "/metadata", {version_id: version_id})
  
  if metadata.status == 404:
    throw FileNotFoundError("File " + file_id + " not found")
  
  if metadata.permission == null:
    throw PermissionError("No access to file " + file_id)
  
  chunks = metadata.chunks  // [{checksum, index, size, cdn_url}]
  total_bytes = 0
  
  // Download all chunks (parallel, max 5 concurrent)
  semaphore = Semaphore(5)
  chunk_data_map = {}
  
  function download_one(chunk):
    with semaphore:
      retries = 0
      while retries < 3:
        try:
          data = http.get(chunk.cdn_url)
          if verify_chunk_integrity(data, chunk.checksum):
            chunk_data_map[chunk.index] = data
            return
          else:
            retries += 1
        except NetworkError:
          retries += 1
          sleep(exponential_backoff(retries))
      throw DownloadError("Failed to download chunk " + chunk.checksum + " after 3 retries")
  
  threads = [Thread(download_one, chunk) for chunk in chunks]
  threads.start_all()
  threads.wait_all()
  
  // Write to file in order
  temp_path = output_path + ".part"
  output = open(temp_path, "wb")
  
  for index in range(len(chunks)):
    data = chunk_data_map[index]
    output.write(data)
    total_bytes += len(data)
  
  output.close()
  
  // Verify complete file integrity
  actual_checksum = sha256_file(temp_path)
  if actual_checksum != metadata.file_checksum:
    delete(temp_path)
    throw IntegrityError("Downloaded file checksum mismatch")
  
  atomic_rename(temp_path, output_path)
  return total_bytes
```

---

## Section 6: Access Control

### check_file_permission()
**Purpose:** Verify user has required permission on a file

**Parameters:**
- requesting_user_id: string
- file_id: string
- required_permission: string — READ or WRITE

**Returns:** bool — true if access granted

**Algorithm:**
```
function check_file_permission(requesting_user_id, file_id, required_permission):
  file = db.query_one("SELECT owner_id FROM files WHERE file_id = ?", [file_id])
  
  if file == null:
    return false
  
  // Owner always has full access
  if file.owner_id == requesting_user_id:
    return true
  
  // Check shares
  share = db.query_one("""
    SELECT permission, expires_at FROM shares
    WHERE file_id = ? 
    AND grantee_id = ?
    AND (expires_at IS NULL OR expires_at > NOW())
    """,
    [file_id, requesting_user_id]
  )
  
  if share == null:
    return false  // No share found
  
  if required_permission == READ:
    return true  // Any valid share allows reading
  
  if required_permission == WRITE:
    return share.permission == WRITE
  
  return false
```

---

## Section 7: Storage Lifecycle

### cleanup_orphaned_chunks()
**Purpose:** Background job: delete chunks no longer referenced by any file version

**Parameters:**
- retention_days: int — keep unreferenced chunks for N days (default 30 for recovery)

**Returns:** int — number of chunks deleted

**Algorithm:**
```
function cleanup_orphaned_chunks(retention_days = 30):
  // Find chunks with no version_chunks references
  // that were created more than retention_days ago
  orphaned_chunks = db.query("""
    SELECT c.chunk_id, c.storage_path, c.checksum
    FROM chunks c
    LEFT JOIN version_chunks vc ON c.chunk_id = vc.chunk_id
    WHERE vc.chunk_id IS NULL
    AND c.created_at < NOW() - INTERVAL '? days'
    LIMIT 1000
    """,
    [retention_days]
  )
  
  deleted_count = 0
  for chunk in orphaned_chunks:
    try:
      s3.delete(chunk.storage_path)
      db.delete("chunks", where_chunk_id=chunk.chunk_id)
      deleted_count += 1
    except Exception as e:
      log_error("Failed to delete chunk " + chunk.chunk_id + ": " + str(e))
  
  return deleted_count
```

**Time Complexity:** O(orphaned_count), run as nightly batch job

---

### generate_presigned_upload_url()
**Purpose:** Generate a time-limited pre-signed S3 URL for direct chunk upload

**Parameters:**
- checksum: string — SHA-256 of chunk to upload
- expiry_seconds: int — URL validity (default 3600 = 1 hour)

**Returns:** string — pre-signed PUT URL

**Algorithm:**
```
function generate_presigned_upload_url(checksum, expiry_seconds = 3600):
  // Check chunk doesn't already exist (would be a no-op upload)
  existing = db.query_one("SELECT chunk_id FROM chunks WHERE checksum = ?", [checksum])
  if existing != null:
    // Chunk already exists — no need for upload URL
    return null
  
  // S3 key = checksum (content-addressed)
  s3_key = "chunks/" + checksum
  
  presigned_url = s3.generate_presigned_url(
    method = "PUT",
    bucket = CHUNK_BUCKET,
    key = s3_key,
    expiry_seconds = expiry_seconds,
    headers = {
      "Content-Type": "application/octet-stream",
      "x-amz-checksum-sha256": checksum  // S3 verifies integrity on receipt
    }
  )
  
  // Pre-register chunk in DB (before upload, in pending state)
  db.insert("chunks", {
    chunk_id: generate_uuid(),
    checksum: checksum,
    storage_path: s3_key,
    state: "pending",
    created_at: now()
  })
  
  return presigned_url
```

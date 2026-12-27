# Pseudocode: Distributed Job Scheduler

## Table of Contents
- [Section 1: Core Scheduler Loop](#section-1-core-scheduler-loop)
- [Section 2: Leader Election](#section-2-leader-election)
- [Section 3: Job Claiming and Execution](#section-3-job-claiming-and-execution)
- [Section 4: Retry Logic](#section-4-retry-logic)
- [Section 5: Timeout Monitor](#section-5-timeout-monitor)
- [Section 6: Dependency Resolution](#section-6-dependency-resolution)
- [Section 7: Cron Expression Parsing](#section-7-cron-expression-parsing)

---

## Section 1: Core Scheduler Loop

### scheduler_main_loop()
**Purpose:** Continuously poll for due jobs and enqueue them

**Algorithm:**
```
function scheduler_main_loop():
  while is_leader():
    start_time = current_time()
    
    due_jobs = db.query("""
      SELECT job_id, cron_expr, run_at, handler, payload, 
             depends_on, priority, next_run_at
      FROM jobs
      WHERE next_run_at <= NOW()
        AND status = 'ACTIVE'
      ORDER BY next_run_at ASC
      LIMIT 1000
    """)
    
    for job in due_jobs:
      enqueue_result = try_enqueue_job(job)
      if enqueue_result == SKIPPED_DEPENDENCIES:
        log("Job " + job.job_id + " waiting for dependencies")
      elif enqueue_result == SUCCESS:
        log("Job " + job.job_id + " enqueued, run_id=" + enqueue_result.run_id)
    
    elapsed = current_time() - start_time
    sleep(max(0, 1000 - elapsed))  // Poll every 1 second (account for processing time)
```

---

### try_enqueue_job()
**Purpose:** Attempt to enqueue a single due job, checking dependencies first

**Parameters:**
- job: JobRecord — the due job to potentially enqueue

**Returns:** SUCCESS | SKIPPED_DEPENDENCIES | ERROR

**Algorithm:**
```
function try_enqueue_job(job):
  // Check dependencies
  dep_status = check_dependencies(job)
  if dep_status != READY:
    return SKIPPED_DEPENDENCIES
  
  db.begin_transaction()
  try:
    // Create job run record
    run_id = generate_uuid()
    db.insert("job_runs", {
      run_id: run_id,
      job_id: job.job_id,
      status: "PENDING",
      queued_at: now(),
      attempt_num: 1
    })
    
    // Update next_run_at for recurring jobs
    if job.cron_expr != null:
      new_next_run_at = compute_next_run(job.cron_expr, now())
      db.update("jobs",
        {next_run_at: new_next_run_at, last_run_at: now()},
        where_job_id=job.job_id
      )
    else:  // ONE_TIME job
      db.update("jobs", {status: "COMPLETED"}, where_job_id=job.job_id)
    
    db.commit()
    
    // Publish to Kafka
    topic = priority_to_topic(job.priority)
    kafka.publish(topic, {
      run_id: run_id,
      job_id: job.job_id,
      handler: job.handler,
      payload: job.payload,
      priority: job.priority
    })
    
    return {status: SUCCESS, run_id: run_id}
  
  except Exception as e:
    db.rollback()
    log_error("Failed to enqueue job " + job.job_id + ": " + str(e))
    return ERROR
```

---

## Section 2: Leader Election

### acquire_leader_lease()
**Purpose:** Compete for leader lease via etcd

**Parameters:**
- instance_id: string — unique identifier for this scheduler instance

**Returns:** bool — true if lease acquired

**Algorithm:**
```
function acquire_leader_lease(instance_id):
  LEASE_TTL_SECONDS = 30
  LEASE_KEY = "scheduler-leader"
  
  try:
    // Atomic: set key with TTL only if it doesn't exist
    success = etcd.put_if_absent(
      key = LEASE_KEY,
      value = instance_id,
      ttl = LEASE_TTL_SECONDS
    )
    
    if success:
      log("Acquired leader lease: " + instance_id)
      start_lease_renewal_background(LEASE_KEY, LEASE_TTL_SECONDS * 0.5)
      return true
    else:
      log("Lease held by: " + etcd.get(LEASE_KEY))
      return false
  
  except EtcdConnectionError as e:
    log_error("Could not connect to etcd: " + str(e))
    return false
```

---

### start_lease_renewal_background()
**Purpose:** Renew leader lease periodically to prevent expiry

**Algorithm:**
```
function start_lease_renewal_background(lease_key, renewal_interval_sec):
  background_thread:
    while is_leader():
      sleep(renewal_interval_sec * 1000)  // Sleep half the TTL
      try:
        etcd.renew_lease(lease_key)
      except Exception:
        log_error("Failed to renew lease, stepping down as leader")
        is_leader = false
        break
```

---

## Section 3: Job Claiming and Execution

### worker_process_message()
**Purpose:** Worker main loop — claim and execute jobs from Kafka

**Algorithm:**
```
function worker_process_message(kafka_message):
  run_id = kafka_message.run_id
  job_id = kafka_message.job_id
  
  // Try to claim the job atomically
  rows_updated = db.execute("""
    UPDATE job_runs 
    SET status = 'RUNNING', 
        worker_id = ?,
        started_at = NOW()
    WHERE run_id = ? 
      AND status = 'PENDING'
  """, [worker_instance_id, run_id])
  
  if rows_updated == 0:
    // Another worker claimed it, skip
    log("Job already claimed, skipping run_id=" + run_id)
    kafka.ack(kafka_message)
    return
  
  // Load full job config
  job = db.query_one("SELECT * FROM jobs WHERE job_id = ?", [job_id])
  run = db.query_one("SELECT * FROM job_runs WHERE run_id = ?", [run_id])
  
  // Start heartbeat thread
  heartbeat_thread = start_heartbeat(run_id, interval=30)
  
  // Execute with timeout
  try:
    result = execute_with_timeout(job.handler, job.payload, job.timeout_sec)
    
    db.execute("""
      UPDATE job_runs SET status='SUCCEEDED', output=?, completed_at=NOW()
      WHERE run_id = ?
    """, [result, run_id])
    
    kafka.ack(kafka_message)
    log("Job succeeded run_id=" + run_id)
  
  except TimeoutError:
    db.execute("""
      UPDATE job_runs SET status='TIMED_OUT', completed_at=NOW(), 
                         error='Exceeded timeout of ' + job.timeout_sec + 's'
      WHERE run_id = ?
    """, [run_id])
    schedule_retry_if_applicable(run, job)
    kafka.ack(kafka_message)
  
  except Exception as e:
    db.execute("""
      UPDATE job_runs SET status='FAILED', error=?, completed_at=NOW()
      WHERE run_id = ?
    """, [str(e), run_id])
    schedule_retry_if_applicable(run, job)
    kafka.ack(kafka_message)
  
  finally:
    heartbeat_thread.stop()
```

---

### execute_with_timeout()
**Purpose:** Execute a job handler within a time limit

**Parameters:**
- handler: string — URL or function reference
- payload: dict — input data
- timeout_sec: int — maximum execution time

**Returns:** string — handler output

**Algorithm:**
```
function execute_with_timeout(handler, payload, timeout_sec):
  if handler.startswith("http"):
    // HTTP handler: POST to URL
    response = http.post(
      url = handler,
      body = payload,
      timeout = timeout_sec
    )
    if response.status != 200:
      throw HandlerError("HTTP handler returned " + response.status)
    return response.body
  
  elif handler.startswith("function:"):
    // Internal function handler
    function_name = handler.split(":")[1]
    fn = registry.lookup(function_name)
    if fn == null:
      throw HandlerError("Unknown handler function: " + function_name)
    
    // Run in separate thread with timeout
    thread = Thread(fn, payload)
    thread.start()
    result = thread.join(timeout_sec * 1000)
    
    if not thread.is_complete():
      thread.interrupt()
      throw TimeoutError("Handler exceeded " + timeout_sec + "s")
    
    return result
```

---

## Section 4: Retry Logic

### schedule_retry_if_applicable()
**Purpose:** Schedule a retry if the job has remaining retry attempts

**Parameters:**
- run: JobRun — the failed/timed-out run
- job: Job — the job configuration

**Returns:** bool — true if retry was scheduled

**Algorithm:**
```
function schedule_retry_if_applicable(run, job):
  if run.attempt_num >= job.max_retries:
    // No more retries
    db.execute("""
      UPDATE job_runs SET status='PERMANENTLY_FAILED' WHERE run_id = ?
    """, [run.run_id])
    send_alert(job.job_id, "Job permanently failed after " + job.max_retries + " attempts")
    return false
  
  // Compute retry delay with exponential backoff + jitter
  delay_sec = compute_retry_delay(job.retry_backoff, run.attempt_num)
  retry_at = now() + delay_sec
  
  // Create new run record for the retry attempt
  retry_run_id = generate_uuid()
  db.insert("job_runs", {
    run_id: retry_run_id,
    job_id: run.job_id,
    status: "PENDING",
    queued_at: now(),
    attempt_num: run.attempt_num + 1
  })
  
  // Publish to Kafka with delay
  kafka.publish(priority_to_topic(job.priority), {
    run_id: retry_run_id,
    job_id: run.job_id,
    delay_until: retry_at.iso8601()
  })
  
  log("Scheduled retry " + (run.attempt_num + 1) + " for job " + run.job_id + " at " + retry_at)
  return true
```

---

### compute_retry_delay()
**Purpose:** Compute delay for retry attempt using backoff policy

**Parameters:**
- policy: string — FIXED, EXPONENTIAL, EXPONENTIAL_JITTER
- attempt_num: int — current attempt number (1-based)

**Returns:** int — delay in seconds

**Algorithm:**
```
function compute_retry_delay(policy, attempt_num):
  BASE_DELAY_SEC = 60
  MAX_DELAY_SEC = 3600  // Cap at 1 hour
  
  if policy == "FIXED":
    return BASE_DELAY_SEC
  
  elif policy == "EXPONENTIAL":
    delay = BASE_DELAY_SEC × (2 ^ (attempt_num - 1))
    return min(delay, MAX_DELAY_SEC)
  
  elif policy == "EXPONENTIAL_JITTER":
    base = BASE_DELAY_SEC × (2 ^ (attempt_num - 1))
    jitter = random(0, base * 0.3)  // Up to 30% jitter
    delay = base + jitter
    return min(delay, MAX_DELAY_SEC)
  
  else:
    return BASE_DELAY_SEC  // Default fallback
```

**Examples:**
```
EXPONENTIAL, attempt 1: 60s
EXPONENTIAL, attempt 2: 120s
EXPONENTIAL, attempt 3: 240s

EXPONENTIAL_JITTER, attempt 1: 60s + 0-18s jitter = 60-78s
EXPONENTIAL_JITTER, attempt 2: 120s + 0-36s jitter = 120-156s
```

---

## Section 5: Timeout Monitor

### timeout_monitor_loop()
**Purpose:** Detect and handle jobs that exceeded their timeout

**Algorithm:**
```
function timeout_monitor_loop():
  while running:
    timed_out_runs = db.query("""
      SELECT jr.run_id, jr.job_id, jr.attempt_num, j.timeout_sec, j.max_retries
      FROM job_runs jr
      JOIN jobs j ON jr.job_id = j.job_id
      WHERE jr.status = 'RUNNING'
        AND jr.started_at < NOW() - (j.timeout_sec || ' seconds')::INTERVAL
        AND jr.started_at > NOW() - INTERVAL '24 hours'  -- safety: ignore very old stale records
    """)
    
    for run in timed_out_runs:
      // Try to atomically mark as timed out
      rows_updated = db.execute("""
        UPDATE job_runs SET status='TIMED_OUT', completed_at=NOW(), 
               error='Timeout: exceeded ' + run.timeout_sec + ' seconds'
        WHERE run_id = ? AND status = 'RUNNING'
      """, [run.run_id])
      
      if rows_updated > 0:
        log("Marked run " + run.run_id + " as TIMED_OUT")
        job = db.query_one("SELECT * FROM jobs WHERE job_id = ?", [run.job_id])
        schedule_retry_if_applicable(run, job)
    
    sleep(60_000)  // Check every 60 seconds
```

---

## Section 6: Dependency Resolution

### check_dependencies()
**Purpose:** Verify all dependent jobs have succeeded before allowing this job to run

**Parameters:**
- job: JobRecord

**Returns:** READY | NOT_READY | DEPENDENCY_FAILED

**Algorithm:**
```
function check_dependencies(job):
  if job.depends_on == null or len(job.depends_on) == 0:
    return READY
  
  for dep_job_id in job.depends_on:
    // Get the latest successful run of this dependency
    latest_run = db.query_one("""
      SELECT status, completed_at 
      FROM job_runs 
      WHERE job_id = ?
      ORDER BY started_at DESC 
      LIMIT 1
    """, [dep_job_id])
    
    if latest_run == null:
      log("Dependency " + dep_job_id + " has never run")
      return NOT_READY
    
    if latest_run.status == "RUNNING" or latest_run.status == "PENDING":
      log("Dependency " + dep_job_id + " still running")
      return NOT_READY
    
    if latest_run.status == "FAILED" or latest_run.status == "PERMANENTLY_FAILED":
      log("Dependency " + dep_job_id + " failed")
      return DEPENDENCY_FAILED
    
    if latest_run.status != "SUCCEEDED":
      log("Dependency " + dep_job_id + " in unexpected state: " + latest_run.status)
      return NOT_READY
  
  return READY  // All dependencies succeeded
```

---

## Section 7: Cron Expression Parsing

### compute_next_run()
**Purpose:** Compute the next execution time from a cron expression

**Parameters:**
- cron_expr: string — standard 5-field cron (min hour dom month dow)
- from_time: timestamp — base time (usually current time)

**Returns:** timestamp — next scheduled execution time

**Algorithm:**
```
function compute_next_run(cron_expr, from_time):
  // Parse cron expression fields
  fields = parse_cron(cron_expr)  // {minute, hour, dom, month, dow}
  
  // Start from next minute after from_time
  candidate = from_time + 60s  // round up to next minute
  candidate = truncate_to_minute(candidate)
  
  // Search for next matching time (up to 5 years ahead)
  max_iterations = 525600  // minutes in 5 years
  iterations = 0
  
  while iterations < max_iterations:
    if matches_cron(candidate, fields):
      return candidate
    candidate = candidate + 60s
    iterations += 1
  
  throw CronError("No valid execution time found in next 5 years for: " + cron_expr)


function matches_cron(time, fields):
  return (
    matches_field(time.minute, fields.minute) AND
    matches_field(time.hour, fields.hour) AND
    matches_field(time.day_of_month, fields.dom) AND
    matches_field(time.month, fields.month) AND
    matches_field(time.day_of_week, fields.dow)
  )


function matches_field(value, field):
  if field == "*": return true
  
  for part in field.split(","):
    if part.contains("/"):
      // Step: */5 = every 5 units
      [range_part, step] = part.split("/")
      start = (range_part == "*") ? 0 : int(range_part.split("-")[0])
      if (value - start) % int(step) == 0: return true
    
    elif part.contains("-"):
      // Range: 1-5
      [start, end] = part.split("-")
      if int(start) <= value <= int(end): return true
    
    else:
      // Exact value
      if value == int(part): return true
  
  return false
```

**Example:**
```
compute_next_run("0 9 * * 1", 2024-12-14 10:30:00 UTC)
  → Next Monday at 9:00 AM
  → 2024-12-16 09:00:00 UTC

compute_next_run("*/15 * * * *", 2024-12-14 10:30:00 UTC)
  → Next 15-minute mark
  → 2024-12-14 10:45:00 UTC
```

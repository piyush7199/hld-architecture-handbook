# Sequence Diagrams: Distributed Job Scheduler

## Table of Contents
1. [Job Creation and Scheduling](#1-job-creation-and-scheduling)
2. [Worker Claiming and Execution](#2-worker-claiming-and-execution)
3. [Failed Job Retry](#3-failed-job-retry)
4. [Leader Failover](#4-leader-failover)
5. [Dependency Job Execution](#5-dependency-job-execution)
6. [Timeout Detection and Recovery](#6-timeout-detection-and-recovery)

---

## 1. Job Creation and Scheduling

```mermaid
sequenceDiagram
  participant C as API Client
  participant API as API Server
  participant PG as PostgreSQL
  participant S as Scheduler Leader
  participant K as Kafka

  C->>API: POST /jobs {cron: "0 9 * * 1", handler: "weekly_report", payload: {...}}
  API->>API: Validate cron expression
  API->>API: Compute next_run_at = next Monday 9am

  API->>PG: INSERT INTO jobs {job_id, cron_expr, handler, payload, next_run_at, status=ACTIVE}
  PG-->>API: success
  API-->>C: 201 Created {job_id: abc-123}

  note over S: Every 1 second, scheduler polls

  S->>PG: SELECT * FROM jobs WHERE next_run_at <= NOW() AND status='ACTIVE' LIMIT 1000
  PG-->>S: [{job_id: abc-123, cron_expr: "0 9 * * 1", ...}] (after Monday 9am)

  S->>S: Check dependencies: job has none, proceed
  S->>PG: BEGIN TRANSACTION
  S->>PG: INSERT INTO job_runs {run_id: run-456, job_id: abc-123, status: PENDING, queued_at: now}
  S->>PG: UPDATE jobs SET next_run_at = compute_next("0 9 * * 1", now) WHERE job_id = abc-123
  S->>PG: COMMIT

  S->>K: Publish to jobs-standard: {run_id: run-456, job_id: abc-123, priority: 5}
```

---

## 2. Worker Claiming and Execution

```mermaid
sequenceDiagram
  participant K as Kafka
  participant W as Worker Pod
  participant PG as PostgreSQL
  participant EXT as External Handler Endpoint

  K-->>W: Message {run_id: run-456, job_id: abc-123}

  W->>PG: UPDATE job_runs SET status='RUNNING', worker_id='worker-7', started_at=NOW()
        WHERE run_id='run-456' AND status='PENDING'
  PG-->>W: rows_updated = 1 (successfully claimed)

  W->>PG: SELECT handler, payload, timeout_sec FROM jobs WHERE job_id='abc-123'
  PG-->>W: {handler: "weekly_report", payload: {...}, timeout_sec: 300}

  note over W: Start heartbeat (every 30s while running)
  
  W->>EXT: Call handler: POST https://handlers/weekly_report {payload}
  EXT-->>W: 200 OK {result: "Report generated successfully"}

  W->>PG: UPDATE job_runs SET status='SUCCEEDED', completed_at=NOW(), output='Report generated'
        WHERE run_id='run-456'
  PG-->>W: success

  W->>K: ACK message run-456
  note over W: Ready to process next job
```

---

## 3. Failed Job Retry

```mermaid
sequenceDiagram
  participant K as Kafka
  participant W as Worker Pod
  participant PG as PostgreSQL

  K-->>W: Message {run_id: run-789, attempt_num: 1}
  W->>PG: Claim job (UPDATE status=RUNNING)
  PG-->>W: claimed

  W->>W: Execute handler...
  W->>W: Handler FAILS: "Database connection timeout"

  W->>PG: UPDATE job_runs SET status='FAILED', error='Database connection timeout', 
        completed_at=NOW() WHERE run_id='run-789'

  W->>PG: SELECT max_retries, retry_backoff FROM jobs WHERE job_id=?
  PG-->>W: {max_retries: 3, retry_backoff: 'EXPONENTIAL'}

  note over W: attempt_num=1 < max_retries=3, schedule retry

  W->>W: delay = 60s × 2^(1-1) = 60s, plus jitter
  W->>PG: INSERT INTO job_runs {run_id: run-790, job_id: same, status: PENDING, attempt_num: 2}
  W->>K: Publish to same topic: {run_id: run-790, delay_until: now + 60s}
  W->>K: ACK original message run-789

  note over K: Kafka consumer waits until delay_until before delivering

  K-->>W: Message {run_id: run-790, attempt_num: 2} (after 60s delay)
  W->>PG: Claim run-790
  W->>W: Execute handler...
  W->>W: Handler SUCCEEDS
  W->>PG: UPDATE job_runs SET status='SUCCEEDED'
```

---

## 4. Leader Failover

```mermaid
sequenceDiagram
  participant S1 as Scheduler-1 current leader
  participant S2 as Scheduler-2 follower
  participant S3 as Scheduler-3 follower
  participant ETCD as etcd
  participant K as Kafka

  note over S1,ETCD: S1 holds etcd lease (TTL: 30 seconds)

  S1->>ETCD: Heartbeat (renew lease)
  ETCD-->>S1: Lease renewed
  
  S1->>K: Enqueue due jobs...

  note over S1: S1 crashes unexpectedly (network failure, OOM, etc.)

  note over ETCD: Lease TTL expires after 30 seconds with no heartbeat

  ETCD-->>S2: Lease expired notification
  ETCD-->>S3: Lease expired notification

  par S2 and S3 race to acquire lease
    S2->>ETCD: TryAcquire lease
    S3->>ETCD: TryAcquire lease
  end

  ETCD-->>S2: Lease acquired (S2 wins)
  ETCD-->>S3: Lease acquisition failed

  note over S2: S2 becomes leader
  S2->>S2: Start scheduling loop
  S2->>K: Enqueue due jobs (may overlap with last S1 batch)

  note over K,PG: Deduplication handled at claim step: 
  note over K,PG: workers use UPDATE WHERE status=PENDING to claim once
```

---

## 5. Dependency Job Execution

```mermaid
sequenceDiagram
  participant S as Scheduler Leader
  participant PG as PostgreSQL
  participant K as Kafka
  participant WA as Worker A
  participant WB as Worker B

  note over PG: Job A and Job B exist. B depends_on A.

  S->>PG: SELECT due jobs...
  PG-->>S: [{job_id: A, ...}, {job_id: B, depends_on: [A], ...}]

  S->>S: Check Job A dependencies: none → READY
  S->>PG: INSERT job_run for A, UPDATE A.next_run_at
  S->>K: Publish run_id for A

  S->>S: Check Job B dependencies: depends on A
  S->>PG: SELECT latest job_run WHERE job_id=A
  PG-->>S: {status: PENDING} (A not yet succeeded)
  S->>S: B is NOT_READY, skip for now

  K-->>WA: Run Job A
  WA->>PG: Claim, execute, SUCCEED
  WA->>PG: UPDATE job_runs SET status=SUCCEEDED

  note over S: Next scheduler poll (1 second later)

  S->>PG: SELECT due jobs... (B is overdue, was due 1 minute ago)
  PG-->>S: [{job_id: B, ...}]
  S->>S: Check B dependencies: A's latest run = SUCCEEDED → READY
  S->>PG: INSERT job_run for B
  S->>K: Publish run_id for B

  K-->>WB: Run Job B
  WB->>WB: Execute (can now assume A's output is available)
  WB->>PG: SUCCEED
```

---

## 6. Timeout Detection and Recovery

```mermaid
sequenceDiagram
  participant K as Kafka
  participant W as Worker Pod
  participant PG as PostgreSQL
  participant TM as Timeout Monitor separate process

  K-->>W: Deliver run-123 (timeout_sec = 60)
  W->>PG: Claim, set status=RUNNING, started_at=12:00:00

  W->>W: Start executing handler...
  note over W: Handler is hanging / infinite loop

  note over TM: Timeout monitor runs every 60 seconds

  TM->>PG: SELECT run_id FROM job_runs 
         WHERE status='RUNNING' 
         AND started_at < NOW() - INTERVAL '60 seconds'
         AND job.timeout_sec = 60
  PG-->>TM: [run-123]

  TM->>PG: UPDATE job_runs SET status='TIMED_OUT', completed_at=NOW()
         WHERE run_id='run-123' AND status='RUNNING'
  PG-->>TM: 1 row updated

  note over TM: Schedule retry if attempts remaining

  TM->>PG: SELECT attempt_num, max_retries FROM job_runs JOIN jobs...
  PG-->>TM: {attempt_num: 1, max_retries: 3}

  TM->>PG: INSERT job_run {run_id: run-124, attempt_num: 2, status: PENDING}
  TM->>K: Publish run-124

  note over W: Worker eventually finishes (too late)
  W->>PG: UPDATE job_runs SET status=SUCCEEDED WHERE run_id='run-123'
  PG-->>W: 0 rows updated (already TIMED_OUT, UPDATE rejected)
  note over W: Worker ignores this — run is already marked TIMED_OUT
```

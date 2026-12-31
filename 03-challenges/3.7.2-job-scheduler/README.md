# 3.7.2 Design a Distributed Job Scheduler

[← Previous — 3.7.1 File Storage System](../3.7.1-file-storage-system/README.md) · [Challenges](../README.md) · [Next — 3.7.3 Fraud Detection →](../3.7.3-fraud-detection/README.md)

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

Design a distributed job scheduler that can:
- Schedule jobs to run once at a specific time, on a recurring schedule (cron), or on-demand
- Execute jobs across a fleet of worker nodes
- Guarantee at-least-once execution (never drop a job)
- Provide exactly-once execution where possible (don't double-run a job)
- Scale to millions of scheduled jobs across thousands of worker nodes
- Support dependencies (Job B runs after Job A completes)
- Handle failures with configurable retry policies

**Example use cases:** Send weekly newsletter emails, generate daily reports, run database backups, charge subscription customers monthly, trigger data pipeline jobs.

### Design review

**What must hold** — One scheduled occurrence keeps the same logical identity through retries and changes of leader.

**Trace one operation.** Create a unique run for schedule ID and intended fire time. Lease an attempt, perform the idempotent effect and conditionally mark completion.

**Trade-off.** Short leases recover quickly but can trigger overlapping attempts when workers pause. Fence late completions.

| Failure to simulate | Evidence of recovery |
|---|---|
| Pause the current leader while a job becomes due, then resume it after a replacement has dispatched the run. | There is one occurrence record. Duplicate deliveries reuse the effect key and stale completions are rejected. Measure start lag. |

Related component — [Distributed Locking](../../02-components/2.5-algorithms/2.5.3-distributed-locking.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Schedule jobs: one-time (run at timestamp), recurring (cron expression), trigger (on event)
- Monitor jobs: track status, history, failed runs
- Retry: configurable retry count and backoff
- Dependencies: job B starts only after job A succeeds
- Priorities: some jobs more urgent than others
- Timeout: kill jobs running longer than configured time
- Pause/resume/cancel individual jobs or schedules

### Non-Functional Requirements
- **Scale:** 100M scheduled jobs, 1M executions per day, 10,000 concurrent executions
- **Latency:** Jobs triggered within 1 second of their scheduled time
- **At-least-once:** Every job must execute at least once (no silent drops)
- **Availability:** 99.99% (scheduler itself is highly available)
- **Idempotency:** Where possible, exactly-once execution

### Capacity Estimation

```
Jobs: 100M schedules stored in DB
Executions: 1M/day = ~12 executions/second average
Peak: 100x average → 1,200 executions/second (batch triggers, top-of-hour cron)

Storage:
  Job definitions: 100M × 1KB = 100GB
  Execution history (90 days): 1M/day × 90 × 1KB = 90GB
  
Worker fleet:
  At 10K concurrent executions, average execution time 10 minutes:
  10,000 concurrent runs need 10,000 execution slots.
  At six slots per process, ceil(10,000 / 6) = 1,667 processes before headroom.
  Average demand at one million runs/day and 600 seconds/run is about 6,944 slots.
  With headroom: ~3,000 workers
```

---

## 3. High-Level Architecture

```
Clients / APIs
       │
  ┌────▼────────────────────────────────────────────────────────┐
  │                    API Layer                                  │
  │  POST /jobs (create)  GET /jobs  DELETE /jobs/:id  etc.      │
  └────┬───────────────────────────────────────────────────────-─┘
       │
  ┌────▼────────────────────────────────────────────────────────┐
  │                Job Database (PostgreSQL)                      │
  │  jobs table        job_runs table      schedules table        │
  └────┬────────────────────────────────────────────────────────┘
       │
  ┌────▼────────────────────────────────────────────────────────┐
  │                Scheduler Service                              │
  │  Leader election (etcd)                                       │
  │  Polling: "which jobs are due now?"                          │
  │  Enqueue due jobs to task queue                              │
  └────┬────────────────────────────────────────────────────────┘
       │
  ┌────▼────────────────────────────────────────────────────────┐
  │                Task Queue (Kafka)                             │
  │  Topics by priority: high_priority, standard, batch          │
  └────┬────────────────────────────────────────────────────────┘
       │
  ┌────▼────────────────────────────────────────────────────────┐
  │                Worker Pool (Kubernetes pods)                  │
  │  Pull jobs from queue, execute, report results               │
  └────────────────────────────────────────────────────────────-┘
```

---

## 4. Data Model

```sql
CREATE TABLE jobs (
  job_id        UUID PRIMARY KEY,
  name          VARCHAR(256) NOT NULL,
  owner_id      UUID NOT NULL,            -- tenant/user who owns this job
  schedule_type VARCHAR(32) NOT NULL,     -- CRON, ONE_TIME, ON_DEMAND
  cron_expr     VARCHAR(100),             -- e.g., "0 9 * * 1" (Mondays 9am)
  run_at        TIMESTAMP,               -- for ONE_TIME jobs
  status        VARCHAR(32) NOT NULL,    -- ACTIVE, PAUSED, DELETED
  
  -- Execution config
  handler       VARCHAR(512) NOT NULL,   -- function/endpoint to call
  payload       JSONB,                   -- input data for handler
  timeout_sec   INT DEFAULT 300,         -- kill after N seconds
  max_retries   INT DEFAULT 3,
  retry_backoff VARCHAR(32) DEFAULT 'EXPONENTIAL',
  priority      INT DEFAULT 5,           -- 1=highest, 10=lowest
  
  -- Dependency
  depends_on    UUID[],                  -- job_ids that must succeed first
  
  next_run_at   TIMESTAMP,               -- when to run next (computed)
  last_run_at   TIMESTAMP,
  created_at    TIMESTAMP NOT NULL,
  updated_at    TIMESTAMP NOT NULL,
  
  INDEX (next_run_at, status)             -- primary query for scheduler
);

CREATE TABLE job_runs (
  run_id        UUID PRIMARY KEY,
  job_id        UUID NOT NULL REFERENCES jobs(job_id),
  status        VARCHAR(32) NOT NULL,   -- PENDING, RUNNING, SUCCEEDED, FAILED, TIMED_OUT
  worker_id     VARCHAR(256),           -- which worker claimed this run
  queued_at     TIMESTAMP NOT NULL,
  started_at    TIMESTAMP,
  completed_at  TIMESTAMP,
  output        TEXT,                   -- stdout/result from handler
  error         TEXT,                   -- error message on failure
  attempt_num   INT DEFAULT 1,          -- 1=first attempt, 2=first retry, etc.
  
  INDEX (job_id, started_at DESC)
);
```

---

## 5. Component Design

### Scheduler: Leader Election

The scheduler has one critical responsibility: scan the jobs table and enqueue due jobs. If multiple scheduler instances run simultaneously, they'll enqueue the same jobs twice.

**Solution: Leader election via etcd**
```
N scheduler instances compete for a leader lease (etcd distributed lock with TTL).
Only one instance wins the lease.
Leader runs the scheduling loop.
Followers monitor: if leader fails, acquire lease and become new leader.
```

**Leader scheduling loop:**
```
Every 1 second:
  1. Query: SELECT * FROM jobs WHERE next_run_at <= now() AND status = 'ACTIVE' LIMIT 1000
  2. For each due job:
     a. Check dependencies: are all depends_on jobs in SUCCEEDED state?
     b. If yes: INSERT into job_runs (status=PENDING), UPDATE jobs SET next_run_at = compute_next(cron_expr, now())
     c. Publish run_id to Kafka topic (based on priority)
  3. Sleep 1 second
```

### Why Polling, Not Timer-Based?

**Timer-based:** Set a timer for each job's next_run_at. Wake up exactly when each job is due.
- Pro: Sub-second precision
- Con: 100M timers in memory; timers lost on restart; complex state management

**Polling:** Scan the DB every second for due jobs.
- Pro: Simple, restartable, DB is source of truth
- Con: Maximum latency = poll interval (1 second)

**Polling wins** for most use cases. 1-second precision is sufficient for cron jobs (which are typically scheduled at minute granularity anyway).

### Claiming: Preventing Double Execution

When multiple workers pull from Kafka, do they process the same job?

**Problem:** Kafka ensures at-least-once delivery, not exactly-once processing. If a worker crashes after processing but before acknowledging, Kafka redelivers the message → job runs twice.

**Solution: Optimistic locking in DB**
```sql
UPDATE job_runs 
SET status = 'RUNNING', worker_id = ?, started_at = NOW()
WHERE run_id = ? AND status = 'PENDING'
```
Only one worker succeeds (updates 1 row). Others see 0 rows updated and skip.

This converts Kafka's at-least-once into effectively-exactly-once for the execution step.

### Timeout Enforcement

Workers report heartbeats every 30 seconds while running. A separate timeout monitor checks for stale runs:

```
Every minute:
  SELECT * FROM job_runs 
  WHERE status = 'RUNNING' 
  AND started_at < NOW() - INTERVAL '? seconds'  -- job's timeout_sec
  
  For each timed-out run:
    UPDATE job_runs SET status = 'TIMED_OUT', completed_at = NOW()
    If attempt_num <= max_retries: re-queue with attempt_num + 1
```

### Retry Policy

| Policy | Description | Use Case |
|---|---|---|
| None | No retries | Idempotent jobs where failure is ok |
| Fixed interval | Retry every N seconds | Simple retry |
| Exponential backoff | 1s, 2s, 4s, 8s... | External API calls that may rate-limit |
| Exponential with jitter | Add random delay | Prevent retry storms |

**Retry scheduling:**
```
attempt 1 fails at t=0
  → attempt 2 scheduled at t = 0 + base_delay × 2^0 + jitter
attempt 2 fails at t=1
  → attempt 3 scheduled at t = 1 + base_delay × 2^1 + jitter
...
attempt max_retries fails
  → job_run marked PERMANENTLY_FAILED, alert triggered
```

---

## 6. Why This Over That?

**Why PostgreSQL for job storage, not Redis or in-memory?**
Jobs must survive scheduler restarts. PostgreSQL provides ACID guarantees for job state transitions. The job store is the source of truth — if it's lost, jobs are lost. Redis would need AOF persistence and is more complex to operate at this criticality level.

**Why Kafka for the task queue, not SQS or RabbitMQ?**
Kafka provides replay capability: if a worker cluster fails and jobs are lost, we can replay from Kafka. SQS doesn't have replay (message deleted after consumption). Kafka's partitioning allows parallelism control per topic. For at-least-once + replay, Kafka is the best choice.

**Why at-least-once + idempotent handlers, not exactly-once?**
Exactly-once distributed execution requires 2PC (two-phase commit) across the job state DB and the worker, which adds latency and complexity. The industry standard is at-least-once + idempotent job handlers. Job developers are responsible for making their handlers idempotent (database upserts, deduplication IDs, etc.).

**Why 1-second poll interval, not 100ms?**
100ms polling on 100M jobs would hit the DB 10x per second. For cron jobs (which are minute-resolution anyway), 1-second precision is sufficient. For sub-second precision, use a priority queue approach (Quartz Scheduler, Sidekiq's scheduled set in Redis).

---

## 7. Scaling the Worker Fleet

**Worker autoscaling:**
```
Workers pull jobs from Kafka.
Scale workers based on:
  - Kafka consumer lag (queue depth > N → add workers)
  - CPU utilization of existing workers
  - Job priority (priority=1 jobs need dedicated worker capacity)

Kubernetes HPA:
  metric: kafka_consumer_lag
  min_replicas: 20
  max_replicas: 10,000
  scale_up: when lag > 100 for 2 minutes
  scale_down: when lag = 0 for 10 minutes
```

**Job isolation:**
Not all jobs should share a worker pool. A long-running report generation job shouldn't delay a 10ms webhook notification job.

```
Topic: high_priority (priority 1-3) → Small worker pool, low latency
Topic: standard      (priority 4-7) → Main worker pool
Topic: batch         (priority 8-10) → Large worker pool, optimized for throughput
```

---

## 8. Monitoring and Observability

**Key metrics:**
- Scheduler loop latency (time from job due to job queued): target < 1 second
- Job execution delay (time from queued to started on worker): target < 5 seconds
- Worker utilization (concurrent executions / capacity)
- Kafka consumer lag per topic
- Job success/failure rate per job type
- P99 job execution duration

**Alerts:**
- Scheduler loop >3s: investigate DB slowness or leader election issue
- Kafka consumer lag > 1000: workers not keeping up — scale worker fleet
- Job failure rate > 5%: investigate job handlers
- Zombie runs (RUNNING for > 2× timeout): timeout monitor may be failing

---

## 9. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Leader election | etcd lease | Added dependency vs. guaranteed single scheduler |
| Deduplication | Optimistic DB lock | Requires DB roundtrip per job vs. distributed lock |
| Retry | Exponential backoff + jitter | More delay on first retry vs. retry storms |
| Task queue | Kafka | Replay capability vs. simpler SQS |
| Polling | 1 second | 1s max latency vs. sub-second with complex timer system |
| Execution | At-least-once | Requires idempotent handlers vs. complex exactly-once |

---

## 10. Real-World Examples

**Airflow:** Python-based, DAG-based dependencies, heavyweight but feature-rich. Good for data pipelines.

**Kubernetes CronJob:** Simple, cloud-native, but no dependency tracking or retry logic beyond basic.

**Quartz Scheduler (Java):** Clustered scheduler, priority queues, database-backed. Good for Java ecosystems.

**AWS EventBridge Scheduler:** Managed service, millions of schedules, 1-minute minimum granularity.

**Celery (Python):** Task queue with scheduling. Workers are Python processes. Limited dependency support.

**Sidekiq (Ruby) / BullMQ (Node):** Redis-backed, lightweight, good for web applications.

---

[← Previous — 3.7.1 File Storage System](../3.7.1-file-storage-system/README.md) · [Challenges](../README.md) · [Next — 3.7.3 Fraud Detection →](../3.7.3-fraud-detection/README.md)

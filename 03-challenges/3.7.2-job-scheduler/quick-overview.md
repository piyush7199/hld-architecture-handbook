# Quick Overview: Distributed Job Scheduler

## Interview drill

**At one million runs/day with a mean duration of ten minutes, what concurrency is required?**

About 11.57 starts/s times 600 seconds gives about 6,944 active runs on average. Size peak slots and per-worker concurrency separately.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

A distributed job scheduler triggers jobs (cron, one-time, on-demand) across a worker fleet with guaranteed at-least-once execution, retry on failure, and dependency management.

**Key insight:** The scheduler is stateless except for leader election. The DB is the source of truth. Workers claim jobs with optimistic locking to prevent double execution.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Scheduled jobs | 100M total |
| Executions/day | 1M = ~12/sec average |
| Peak | 1,200/sec (top-of-hour cron bursts) |
| Trigger latency | < 1 second from scheduled time |
| At-least-once | Required (no silent drops) |
| Workers | 3,000-10,000 depending on load |

---

## Key Components

| Component | Technology | Purpose |
|---|---|---|
| Job DB | PostgreSQL | Source of truth for all jobs and runs |
| Leader election | etcd | Single scheduler instance at a time |
| Task queue | Kafka | Decouple scheduler from workers, enable replay |
| Workers | Kubernetes pods | Execute job handlers |
| Timeout monitor | Scheduler sidecar | Detect and retry timed-out runs |
| API | REST/gRPC | CRUD for jobs, run history |

---

## Architecture Flow

**Job submission:**
```
Client → API → PostgreSQL: INSERT job (cron_expr, handler, payload)
Server: compute next_run_at from cron_expr → store
```

**Scheduling loop (leader only):**
```
Every 1 second:
  1. SELECT jobs WHERE next_run_at <= now() AND status=ACTIVE LIMIT 1000
  2. For each due job: check dependencies satisfied?
  3. INSERT job_run (status=PENDING)
  4. UPDATE jobs SET next_run_at = compute_next(cron_expr)
  5. Publish run_id to Kafka
```

**Worker execution:**
```
Worker pulls run_id from Kafka
  → UPDATE job_runs SET status=RUNNING, worker_id=ME WHERE status=PENDING
  → If 0 rows updated: another worker claimed it — skip
  → Execute handler(payload) with timeout
  → UPDATE job_runs SET status=SUCCEEDED/FAILED, output=...
  → If FAILED and attempt < max_retries: re-queue with delay
```

---

## Critical Design Decisions

**Single scheduler + leader election:**
If multiple schedulers run simultaneously → they both enqueue the same job → double execution. Use etcd lease: only the leader runs the scheduling loop.

**Optimistic locking for claiming:**
```sql
UPDATE job_runs SET status='RUNNING', worker_id='worker-7'
WHERE run_id='abc' AND status='PENDING'
-- Returns rows_updated. If 0: another worker got it first.
```

**At-least-once, not exactly-once:**
Exactly-once distributed execution requires 2PC (expensive, complex). Design job handlers to be idempotent instead. Document this requirement for job authors.

**Kafka for queue, not SQS:**
Kafka provides replay: if worker fleet dies, re-consume from offset. SQS deletes messages after consumption.

---

## Failure Scenarios

| Failure | Detection | Recovery |
|---|---|---|
| Scheduler crashes | etcd lease expires → follower becomes leader | Automatic, < lease TTL (30s) |
| Worker crashes mid-run | Heartbeat timeout monitor | Mark TIMED_OUT, re-queue |
| DB down | Scheduler pauses, workers drain queue | Resume when DB recovers |
| Kafka down | Scheduler buffers in memory, workers pause | High-availability Kafka cluster |
| All workers down | Jobs queue in Kafka | Workers restart, drain queue |

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Multiple scheduler instances without leader election | Double execution | etcd lease, only leader schedules |
| ❌ No claiming step | Workers execute same job | Optimistic lock in DB on claim |
| ❌ No timeout | Hanging job blocks worker forever | Timeout + heartbeat monitor |
| ❌ Unlimited retries | Failed job retries forever | max_retries with exponential backoff |
| ❌ One queue for all priority | Low-priority batch blocks urgent jobs | Separate queues by priority |
| ❌ No dependency ordering | B starts before A finishes | Dependency check before enqueue |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Polling interval | 1 second |
| Leader lease TTL (etcd) | 30 seconds |
| Heartbeat interval from workers | Every 30 seconds |
| Timeout monitor runs | Every 60 seconds |
| Default max retries | 3 |
| Exponential backoff base | 60 seconds (doubles per retry) |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[HLD Diagrams](./hld-diagram.md)** — Architecture and job lifecycle
- **[Sequence Diagrams](./sequence-diagrams.md)** — Submission, execution, failure flows
- **[Design Decisions](./this-over-that.md)** — Leader election, queue choice, claiming
- **[Pseudocode](./pseudocode.md)** — Scheduler loop, claiming, retry algorithms

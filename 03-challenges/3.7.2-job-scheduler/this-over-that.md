# Design Decisions: Distributed Job Scheduler

## Decision 1: Leader Election via etcd vs Multiple Active Schedulers

### The Problem
Multiple scheduler instances must all be ready to take over if one fails. But if multiple are active simultaneously, they'll enqueue the same jobs twice.

### Options Considered

| Option | Double-enqueue Risk | Failover Time | Complexity |
|---|---|---|---|
| Single scheduler (no HA) | None | Until restart (minutes) | Low |
| Leader election (etcd lease) | None | TTL seconds (30s) | Medium |
| Distributed lock per job | None | Instant | High |
| Dedup in workers only | Low (workers dedup) | Instant | Medium |

### Decision Made
**etcd leader election with 30-second lease TTL.**

- Only one scheduler instance runs the loop at a time
- Followers watch the etcd lease
- On leader failure: lease expires after 30s, follower acquires lease, becomes leader
- Acceptable: 30s where no new jobs are enqueued (existing jobs already in Kafka are unaffected)

### Rationale
Distributed locking per job (Option 3) adds DB overhead for every due job. Dedup in workers only (Option 4) allows duplicate job_run records which complicates state management. Leader election is the cleanest solution — single point of truth.

### Trade-offs Accepted
30-second window where no new jobs are scheduled (leader down). Jobs with next_run_at in this window are caught up when new leader takes over — they'll be slightly late but not missed.

---

## Decision 2: DB-Level Claiming vs Kafka Consumer Groups

### The Problem
Multiple workers pull from Kafka. How do we ensure only one worker executes each job?

### Options Considered

| Option | Double Execution Risk | Overhead | Recovery |
|---|---|---|---|
| Kafka consumer groups (1 partition = 1 consumer) | None if 1 partition per job | High overhead (too many partitions) | Automatic |
| DB optimistic lock at claim time | Very low | 1 DB write per claim | Easy |
| Redis distributed lock | Very low | 1 Redis op per claim | Medium |
| Idempotent handlers only | Allowed (by design) | None | Hard (must design all handlers idempotent) |

### Decision Made
**DB optimistic lock at claim time.**
```sql
UPDATE job_runs SET status='RUNNING', worker_id=?
WHERE run_id=? AND status='PENDING'
```
One worker gets 1 row updated. Others get 0 rows → they know to skip.

### Rationale
Kafka consumer groups at partition granularity would require one Kafka partition per concurrent job — impractical at millions of jobs. Redis lock works but adds a dependency. DB lock leverages already-required DB and is straightforward.

### Trade-offs Accepted
One extra DB write per job execution. At 12 executions/second average, this is negligible.

---

## Decision 3: At-Least-Once vs Exactly-Once Execution

### The Problem
Kafka guarantees at-least-once delivery. Worker failure after execution but before ACK causes re-delivery. Result: potential double execution.

### Options Considered

| Option | Guarantee | Complexity | Latency Impact |
|---|---|---|---|
| At-least-once + idempotent handlers | Idempotent behavior | Low (by convention) | None |
| Exactly-once via 2PC (DB + Kafka transaction) | True exactly-once | Very high | +50-100ms |
| Idempotency table in DB | Effectively exactly-once | Medium | +1 DB read per execution |

### Decision Made
**At-least-once execution + idempotency table for critical jobs.**

- Standard jobs: at-least-once (handlers document their idempotency behavior)
- Payment/billing jobs: idempotency table (store run_id, check before executing)

### Rationale
True exactly-once requires Kafka transactions + 2-phase commit across DB and Kafka. This adds 50-100ms and significant operational complexity. The industry standard is at-least-once + idempotent handlers. Job authors document whether their handler is idempotent and how to handle duplicate runs.

### Trade-offs Accepted
Job authors must understand idempotency. Handlers that are not idempotent (e.g., "send one email per customer per week") must implement their own deduplication logic.

---

## Decision 4: Kafka vs SQS for Task Queue

### The Problem
Which message queue to use between the scheduler and workers?

### Options Considered

| Option | Replay | Ordering | Throughput | Managed |
|---|---|---|---|---|
| Kafka | Yes (configurable retention) | Partition-level | Very high | Self-managed or MSK |
| AWS SQS | No (deleted on consume) | No | High | Fully managed |
| RabbitMQ | Limited | Per-queue | Medium | Self-managed |
| Redis Streams | Limited | Yes | High | Self-managed |

### Decision Made
**Kafka with separate topics by priority.**

- Replay: if worker cluster fails and jobs are lost, replay from offset
- Priority topics: separate latency SLAs per priority tier
- High throughput: 100K+ messages/sec without issue

### Rationale
SQS doesn't support replay — once consumed and deleted, jobs are gone if workers fail to process. For a job scheduler where "never drop a job" is a core requirement, replay capability is essential.

### Trade-offs Accepted
Kafka operational complexity (ZooKeeper/KRaft, replication, partition management). Use managed Kafka (AWS MSK, Confluent Cloud) to reduce ops burden.

---

## Decision 5: 1-Second Polling vs Timer-Based Scheduling

### The Problem
When should the scheduler check for due jobs?

### Options Considered

| Option | Precision | Memory | Restart Recovery | Complexity |
|---|---|---|---|---|
| 1-second polling | 1-second max delay | None (DB-backed) | Instant (DB query) | Low |
| Timer per job (in-memory) | Sub-millisecond | O(N) with N jobs | Must rebuild timers | High |
| Hierarchical timing wheel | Sub-millisecond | O(N) | Must rebuild | Medium |
| Minute-granularity (like cron) | 1-minute max delay | None | Instant | Very low |

### Decision Made
**1-second polling of PostgreSQL.**

- For cron jobs (minute-resolution): 1s precision is 60x better than needed
- Simple, restartable, DB is source of truth
- No in-memory state to rebuild after crash

### Rationale
Timer-based approaches (priority queue, timing wheel) are faster but require all job schedules in memory. At 100M jobs, that's too much memory and too complex to rebuild after a crash. Polling trades sub-second precision for simplicity, restartability, and no memory constraints.

### Trade-offs Accepted
Maximum trigger latency = poll interval (1 second). For use cases requiring sub-second precision (financial market data jobs), use a separate high-precision scheduler with a timer-based approach.

---

## Summary Comparison

| Decision | Choice | Key Trade-off |
|---|---|---|
| Leader election | etcd lease (30s TTL) | 30s failover gap vs. complex distributed lock per job |
| Claiming | DB optimistic lock | 1 DB write per job vs. Kafka partition-per-job complexity |
| Execution guarantee | At-least-once + idempotent | Simpler system vs. 2PC complexity |
| Task queue | Kafka (priority topics) | Operational complexity vs. replay capability |
| Trigger precision | 1-second polling | 1s max latency vs. in-memory timer complexity |

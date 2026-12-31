# 3.7.10 Design a Distributed Task Queue (Celery/BullMQ-Scale)

[← Previous — 3.7.9 IoT Data Ingestion](../3.7.9-iot-data-ingestion/README.md) · [Challenges](../README.md) · [Next — Netflix →](../../04-case-studies/netflix-streaming.md)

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

Design a distributed task queue system that allows applications to offload work to background workers. Tasks are submitted by producers and consumed by workers asynchronously. The system must handle priorities, retries, dead letter queues, task inspection, and results.

**Use cases:** Send welcome emails, resize uploaded images, generate reports, process webhooks, run ML inference jobs, charge customers.

### Design review

**What must hold** — A claim gives a worker temporary authority. Only the current attempt may acknowledge completion.

**Trace one operation.** Persist the task, make it eligible at its due time, atomically claim it with a lease and acknowledge only after its effect is durable.

**Trade-off.** Longer leases reduce accidental retries but postpone recovery after a crash. Renew only while work is progressing.

| Failure to simulate | Evidence of recovery |
|---|---|
| Kill a worker after its external effect succeeds and let another worker reclaim the expired attempt. | The new worker reuses the business key, stale acknowledgments fail and the final effect is recorded once. |

Related component — [Asynchronous Communication](../../02-components/2.3-messaging-streaming/2.3.1-asynchronous-communication.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Enqueue tasks with payload, priority, delay, timeout
- Workers pull and execute tasks
- Retry with configurable backoff on failure
- Dead letter queue (DLQ): tasks that exceed max retries
- Task result storage: return value from task
- Task inspection: view pending, running, completed tasks
- Priority queues: some tasks more urgent than others
- Scheduled tasks: "run this at 3pm tomorrow"
- Rate limiting: "run at most N tasks/second"

### Non-Functional Requirements
- **Throughput:** 1 million tasks enqueued/second
- **Latency:** < 100ms from eligibility to worker pickup for high-priority tasks under design load
- **At-least-once delivery:** No task silently dropped
- **Horizontal scale:** Scale queue shards and execution slots independently

### Capacity Estimation

```
1M tasks/sec × 1KB average payload = 1 GB/sec ingestion

1M tasks/s × 0.1 s mean service = 100,000 busy execution slots
20 slots per process = 5,000 processes at saturation
At 70% target utilization, round up to 7,143 processes before retry overhead
10M queued tasks × 1 kB = 10 GB of payload, just 10 seconds of arrivals
```

Assume steady arrivals and one attempt per task for these estimates. Include retries, metadata, indexes, result retention and replication in a load test. Enqueue, claim and completion alone require at least three durable transitions per successful task.

## 3. High-Level Architecture

```text
Producer → shard router → replicated queue shard
                            ├── task rows and submission keys
                            ├── due index → promoter → ready lanes
                            ├── lease index → reaper → retry or dead letter
                            └── completed results
Workers → claim and renew → queue shard
Workers → apply business operation → external endpoint
Workers → acknowledge result → queue shard
```

Route a tenant and submission key to the same shard on every retry. Keep task state and its indexes in one transactional boundary. Acknowledge enqueue after durable commit. Increase shard count when the measured enqueue, claim or acknowledgment rate saturates a shard.

## 4. Data Model

| Record or index | Key and contents | Purpose |
|---|---|---|
| Submission | Tenant, submission key, request fingerprint and task ID | Return the original task on identical retries and reject conflicting inputs |
| Task | ID, payload reference, business key, state, lane, attempts and epoch | Authoritative lifecycle and effect identity |
| Scheduled | Due time, task ID | Find eligible delays and retries |
| Ready | Lane, monotonic enqueue sequence, task ID | FIFO selection within each lane |
| Leased | Deadline, task ID, epoch and worker | Locate expired claims and reject stale acknowledgments |
| Terminal | ID, result or failure reason, attempt history | Inspection, reconciliation and authorized replay |

An active task belongs to exactly one of scheduled, ready or leased. Every state change removes the previous index entry and adds the next in the same transaction. Retain completed results and submission keys through the promised retry window.

## 5. Component Design

### Promotion and claims

A promoter scans a bounded batch of due tasks using the shard clock. Move each eligible task to its ready lane with a new sequence. A claim atomically selects a task, removes it from ready, increments its attempt and epoch, and records a worker and deadline. Return the payload only after commit.

### Renewal and completion

Require a matching task, owner, epoch and unexpired deadline on every renewal or acknowledgment. Reset progress tracking on claim and cap extensions at the attempt runtime limit. Expiry permits recovery. Deleting an expired task would lose accepted work.

Consider an email worker that sends successfully but dies before acknowledgment. A second worker may deliver the same request. Use a provider that remembers the business key across attempts or reconcile the ambiguous result before retrying. A lease alone cannot prevent duplicate external effects.

### Retry and dead letters

Recheck state, epoch and deadline after locking a suspected expired claim. Move transient failures back to scheduled with capped exponential backoff and jitter. Quarantine permanent failures and exhausted attempts with a reason. Check for prior effects before replay and preserve the business key for the same operation.

## 6. Priority and Fairness

A shard cycles through four high, two normal and one low turn, skipping empty lanes. With all lanes eligible, one in seven claims goes to low priority. This bounds turns between selections on that shard. It gives no wall-clock completion guarantee when tasks vary in duration.

Use separate concurrency permits for costly tenants. Track oldest ready age by lane, scheduler lag, expired leases, retry share and dead-letter growth. Add capacity based on backlog age and downstream limits.

## 7. Design Trade-offs

A transactional queue makes scheduling and lease inspection explicit. An append-only log is useful when consumers replay independent histories, but per-task delay and acknowledgment require additional state. An in-memory ready index can reduce latency if it can be rebuilt from a durable record of accepted work.

## 8. Recovery Exercise

Submit a delayed task twice under one key. Check that it becomes eligible once and never runs early. Kill the first worker after its external effect, allow a second worker to claim the task, then send the first worker's late acknowledgment. Verify that the stale epoch is rejected, the new lease survives and one durable result is recorded.

---

[← Previous — 3.7.9 IoT Data Ingestion](../3.7.9-iot-data-ingestion/README.md) · [Challenges](../README.md) · [Next — Netflix →](../../04-case-studies/netflix-streaming.md)

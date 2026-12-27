# 3.7.10 Design a Distributed Task Queue (Celery/BullMQ-Scale)

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, worker cluster, priority queues
- **[Sequence Diagrams](./sequence-diagrams.md)** - Task enqueue, worker claim, retry flows
- **[Design Decisions](./this-over-that.md)** - Redis vs Kafka, claiming strategies, priority queues
- **[Pseudocode](./pseudocode.md)** - Enqueue, dequeue, priority queue, dead letter algorithms

---

## 1. Problem Statement

Design a distributed task queue system that allows applications to offload work to background workers. Tasks are submitted by producers and consumed by workers asynchronously. The system must handle priorities, retries, dead letter queues, task inspection, and results.

**Use cases:** Send welcome emails, resize uploaded images, generate reports, process webhooks, run ML inference jobs, charge customers.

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
- **Latency:** < 100ms from enqueue to worker pickup (for high-priority tasks)
- **At-least-once delivery:** No task silently dropped
- **Horizontal scale:** Add workers to increase throughput linearly

### Capacity Estimation

```
1M tasks/sec × 1KB average payload = 1 GB/sec ingestion

Worker capacity:
  If average task takes 1 second: each worker handles 1 task/sec
  For 1M tasks/sec: need 1M workers
  
  Real-world: tasks take 1ms to 60 seconds
  Average: 100ms per task → each worker does 10 tasks/sec
  For 1M tasks/sec: 100,000 workers

Queue storage:
  If backlog can reach 10M tasks: 10M × 1KB = 10GB
  Redis: fits in memory easily
```

---

## 3. High-Level Architecture

```
Producers (application servers)
       │ Enqueue tasks
       ▼
[Queue Broker]
  Priority queues (Redis Sorted Sets or Kafka priority topics):
    - critical (priority 1)
    - high (priority 2-3)
    - default (priority 4-6)
    - low (priority 7-10)
    
  Scheduled queue (sorted by run_at timestamp):
    Redis ZADD with timestamp as score
    
  Delay queue (tasks with delay_sec > 0):
    Redis ZADD with ready_at as score
       │
       ▼
[Worker Pools] (auto-scaled Kubernetes pods)
  - Pull tasks from priority queues
  - Claim with atomic operation
  - Execute task handler
  - Report result
  - ACK or NACK (for retry)
       │
  ┌────┴──────────────┐
  ▼                   ▼
[Result Store]    [Dead Letter Queue]
  Redis (TTL)       Inspect and replay
  
[Task Inspector]
  UI: view queue depth, running tasks, failed tasks
  API: list tasks, inspect task details
```

---

## 4. Data Model

### Redis Data Structures

```
# Pending queue (sorted set for priority/FIFO)
Key: queue:default
Type: SORTED SET
Score: priority × 10^12 + enqueue_timestamp  # Lower score = higher priority
Member: task_id

# Scheduled queue (sorted by run_at)
Key: queue:scheduled
Type: SORTED SET
Score: run_at UNIX timestamp
Member: task_id

# Task metadata (hash)
Key: task:{task_id}
Type: HASH
Fields:
  handler: "send_email"
  payload: '{"to": "user@example.com", "subject": "Welcome"}'
  priority: 5
  status: PENDING
  enqueued_at: 1703680200
  started_at: null
  worker_id: null
  attempt_num: 1
  max_retries: 3
  timeout_sec: 30

# Running tasks (for timeout detection)
Key: running:{task_id}
Type: STRING (worker_id)
TTL: timeout_sec + buffer
```

### Persistent Storage (for tasks requiring durability)

```sql
CREATE TABLE task_history (
  task_id     UUID PRIMARY KEY,
  handler     VARCHAR(256) NOT NULL,
  payload     JSONB,
  priority    INT DEFAULT 5,
  status      VARCHAR(32),  -- COMPLETED, FAILED, DEAD_LETTERED
  result      TEXT,         -- return value or error message
  attempt_num INT,
  created_at  TIMESTAMP NOT NULL,
  completed_at TIMESTAMP
);
```

---

## 5. Component Design

### Enqueue (Producer Side)

```
function enqueue(handler, payload, options={}):
  task_id = generate_uuid()
  priority = options.priority or 5
  delay_sec = options.delay_sec or 0
  
  task_data = {
    task_id, handler, payload, priority,
    status: PENDING,
    enqueued_at: now(),
    max_retries: options.max_retries or 3
  }
  
  redis.hmset("task:" + task_id, task_data)
  redis.expire("task:" + task_id, 7_days)  // Auto-cleanup
  
  if delay_sec > 0:
    // Schedule for future: sorted set by ready_at timestamp
    ready_at = now() + delay_sec
    redis.zadd("queue:scheduled", ready_at, task_id)
  else:
    // Immediate: sorted set with priority-time score
    score = priority × 10^12 + now()  // Lower priority number = lower score = higher priority
    redis.zadd("queue:" + queue_name, score, task_id)
  
  return task_id
```

### Dequeue (Worker Side)

**Atomic dequeue + mark-as-running:**
```lua
-- Redis Lua script (atomic)
local queue = KEYS[1]
local task_running_prefix = KEYS[2]
local worker_id = ARGV[1]
local now = ARGV[2]

-- Get the highest-priority task (lowest score)
local tasks = redis.call('ZRANGE', queue, 0, 0, 'WITHSCORES')
if #tasks == 0 then return nil end

local task_id = tasks[1]
local score = tasks[2]

-- Remove from queue atomically (prevent another worker from claiming)
redis.call('ZREM', queue, task_id)

-- Mark as running with TTL (for timeout detection)
redis.call('SET', task_running_prefix .. task_id, worker_id, 'EX', 60)

-- Update task status
redis.call('HSET', 'task:' .. task_id, 'status', 'RUNNING', 
           'started_at', now, 'worker_id', worker_id)

return task_id
```

### Scheduled Queue Promotion

A background process continuously moves tasks from the scheduled queue to the pending queue:

```
Every second:
  tasks_due = redis.ZRANGEBYSCORE("queue:scheduled", 0, now())
  for task_id in tasks_due:
    redis.ZREM("queue:scheduled", task_id)
    score = get_task_priority(task_id) × 10^12 + now()
    redis.ZADD("queue:default", score, task_id)
```

### Retry and Dead Letter Queue

```
Worker task fails (exception thrown):
  attempt_num = get_task_attempt(task_id)
  max_retries = get_task_max_retries(task_id)
  
  if attempt_num < max_retries:
    delay = exponential_backoff(attempt_num)  // 1s, 2s, 4s, 8s...
    redis.ZADD("queue:scheduled", now() + delay, task_id)
    redis.HSET("task:" + task_id, "attempt_num", attempt_num + 1, "status", "PENDING")
  else:
    // Max retries exceeded → Dead Letter Queue
    redis.ZADD("queue:dlq", now(), task_id)
    redis.HSET("task:" + task_id, "status", "DEAD_LETTERED")
    send_alert(task_id, "Task permanently failed after max retries")
```

---

## 6. Priority Queue Implementation

**Interleaved priority dequeue (prevents starvation):**

Naive approach: always pick highest priority → low priority tasks starved forever.

**Weighted random selection:**
```
Priority weights:
  critical: weight 100
  high: weight 30
  default: weight 10
  low: weight 1

Pick queue proportional to weight:
  random_value in [0, 141)
  if < 100: pick from critical
  elif < 130: pick from high
  elif < 140: pick from default
  else: pick from low
```

Low priority tasks get ~1% of capacity. Never starved, but appropriately de-prioritized.

---

## 7. Why This Over That?

**Why Redis for queue storage, not PostgreSQL?**
Queue operations (enqueue, dequeue, check length) are fundamentally in-memory operations. PostgreSQL needs disk I/O per operation. Redis ZADD + ZPOPMIN is <1ms. PostgreSQL INSERT + SELECT for similar queue: 5-50ms. For 1M tasks/second, Redis is the only practical choice.

**Why not use Kafka directly?**
Kafka doesn't have built-in priority, delay, or task inspection. Building those on top of Kafka is equivalent to building a task queue system. Kafka is excellent for log streaming; Redis Sorted Sets are better for task queues (priority + delay + atomic dequeue + inspection).

**Why at-least-once instead of exactly-once?**
Exactly-once distributed execution requires 2PC between Redis and worker state. Expensive and complex. At-least-once + idempotent task handlers is the standard. Task authors are responsible for making their handlers idempotent.

---

## 8. Real-World Examples

**Celery (Python):** Redis or RabbitMQ as broker. Most popular Python task queue. Simple API.

**Sidekiq (Ruby):** Redis-backed. Very high throughput. Pro version has advanced features.

**BullMQ (Node.js):** Redis-backed. TypeScript-first. Good for Node.js microservices.

**Temporal:** Durable execution workflow engine. Much more than a task queue — handles long-running workflows with persistence, versioning, and time travel debugging. Used by Netflix, Coinbase, Stripe.

**Apache Airflow:** DAG-based workflow orchestration. More of a job scheduler than task queue. Good for data pipelines.

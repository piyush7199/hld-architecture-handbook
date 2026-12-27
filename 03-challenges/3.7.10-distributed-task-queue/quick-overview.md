# Quick Overview: Distributed Task Queue

## Core Concept

A task queue decouples producers (who create work) from workers (who execute work). Redis Sorted Sets provide priority ordering + atomic dequeue. Workers claim tasks atomically (one worker, one task). Failed tasks retry with exponential backoff; permanently failed tasks go to Dead Letter Queue.

**Key insight:** Redis ZADD with (priority × 10^12 + timestamp) as score gives you both priority ordering AND FIFO within the same priority level.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Throughput | 1M tasks/sec enqueued |
| Workers needed | 100,000 (at 10 tasks/sec each) |
| Priority levels | 4 (critical, high, default, low) |
| Delivery guarantee | At-least-once |
| Retry strategy | Exponential backoff (max 3 retries) |

---

## Core Operations

**Enqueue:**
```
1. Store task metadata: redis.HMSET("task:{task_id}", handler, payload, priority, ...)
2. Add to queue: redis.ZADD("queue:default", score, task_id)
   Score = priority × 10^12 + current_timestamp
   (lower score = higher priority; ties broken by timestamp)
```

**Dequeue (atomic, Lua script):**
```
1. ZRANGE queue 0 0 (peek at highest priority)
2. ZREM queue task_id (remove atomically — prevents double-claim)
3. SET running:{task_id} worker_id EX timeout_sec (timeout detection)
4. HSET task:{task_id} status RUNNING started_at NOW()
```

**Complete:**
```
1. DEL running:{task_id}
2. HSET task:{task_id} status SUCCEEDED result {output}
3. Optionally: EXPIRE task:{task_id} 7days (cleanup)
```

**Fail + Retry:**
```
If attempt_num < max_retries:
  retry_delay = 60s × 2^(attempt_num - 1) + jitter
  ZADD queue:scheduled (now + retry_delay) task_id
Else:
  ZADD queue:dlq now() task_id  → Dead Letter Queue
  Alert engineers
```

---

## Priority + Starvation Prevention

**Score formula:**
```
score = priority × 10^12 + enqueue_timestamp

priority=1 (critical): score = 1,000,000,000,000 + timestamp
priority=5 (default):  score = 5,000,000,000,000 + timestamp

ZRANGE picks lowest score = highest priority task
```

**Starvation prevention (weighted random):**
Pure priority: low-priority tasks never run when critical queue has items. Solution: weighted random selection.
```
Weights: critical=100, high=30, default=10, low=1
rand in [0,141):
  < 100 → pick from critical
  < 130 → pick from high  
  < 140 → pick from default
  else → pick from low
```

Low-priority gets ~0.7% of capacity — not starved, just slow.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ PostgreSQL as queue broker | 5-50ms per operation at 1M tasks/sec → impossible | Redis: <1ms per operation |
| ❌ Workers polling DB directly | SELECT + UPDATE for queue drain → lock contention | Redis ZPOPMIN atomic |
| ❌ One queue for all priorities | Critical tasks wait behind batch jobs | Separate queues or weighted dequeue |
| ❌ Unlimited retries | Failed task retries forever, fills queue | max_retries + Dead Letter Queue |
| ❌ No DLQ | Failed tasks silently dropped | DLQ for inspection and replay |
| ❌ No task timeout | Crashed workers leave tasks RUNNING forever | TTL on running:{task_id}, timeout monitor |

---

## Real-World Comparison

| Tool | Language | Broker | Strength |
|---|---|---|---|
| Celery | Python | Redis/RabbitMQ | Most popular, mature |
| Sidekiq | Ruby | Redis | High throughput, simple |
| BullMQ | Node.js | Redis | TypeScript-native |
| Temporal | Any | Custom DB | Durable workflows, versioning |
| Kafka | Any | Kafka | Log streaming, replay |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Redis ZADD latency | < 1ms |
| Task metadata size | ~1KB |
| Queue memory (10M tasks) | 10GB (Redis) |
| Worker throughput | 10 tasks/sec (at 100ms avg) |
| Default retry count | 3 |
| Exponential backoff base | 60 seconds |
| Task result TTL | 7 days (then auto-cleanup) |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Job Scheduler Challenge](../3.7.2-job-scheduler/)** — Related: scheduled execution
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Alternative broker
- **[Redis Deep Dive](../../02-components/2.1-databases/2.1.11-redis-deep-dive.md)** — Sorted sets, data structures

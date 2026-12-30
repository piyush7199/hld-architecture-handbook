# Quick Overview: Distributed Task Queue

## Interview drill

**Does a million tasks/s imply a million worker processes?**

At 100 ms mean service time, 100,000 concurrent execution slots are busy on average. With 20 slots per process that is 5,000 processes at saturation, before headroom.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

Persist a task before acknowledging enqueue. Claiming it grants temporary authority. A worker can crash after completing its effect, so delivery is at least once and the business operation needs a stable key.

## Core Operations

| Operation | Atomic change on the owning shard |
|---|---|
| Enqueue | Record the submission key and task in scheduled or ready state. |
| Promote | Move due work to the tail of its priority lane. |
| Claim | Remove the ready entry and record a new epoch, worker and deadline. |
| Renew or complete | Require current ownership and an unexpired lease. |
| Recover | Recheck expiration and move to a delayed retry or dead letters. |

## Priority and Fairness

Cycle through four high, two normal and one low turn, skipping empty lanes. Monitor oldest ready age per lane. Selection share and execution time can differ.

## Failure Handling

A late acknowledgment from epoch 7 cannot complete a task leased under epoch 8. The retry uses the original business key at the effect destination. Expiration triggers recovery and keeps the task available.

## Numbers to Remember

At 1M tasks/s with 1 kB payloads, ingress is 1 GB/s. A 10M-task backlog holds 10 GB before indexes and replicas. With 100 ms mean execution time, budget 100,000 busy slots plus headroom for variance and retries.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Job Scheduler Challenge](../3.7.2-job-scheduler/)** — Related: scheduled execution
- **[Kafka Deep Dive](../../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)** — Alternative broker
- **[Redis Deep Dive](../../02-components/2.1-databases/2.1.11-redis-deep-dive.md)** — Sorted sets, data structures

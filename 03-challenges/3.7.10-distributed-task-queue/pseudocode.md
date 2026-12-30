# Pseudocode — Distributed Task Queue

## Table of Contents

1. [Enqueue once](#enqueue-once)
2. [Promote due tasks](#promote-due-tasks)
3. [Claim a task](#claim-a-task)
4. [Renew a live lease](#renew-a-live-lease)
5. [Complete after an effect](#complete-after-an-effect)
6. [Recover an expired attempt](#recover-an-expired-attempt)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Enqueue once

All operations inside a shard transaction are serialized for the affected keys. Updating task state also updates its corresponding indexes.

```text
enqueue(tenant, key, payload, due, lane):
    transaction on shard_for(tenant, key):
        prior = submissions.get(tenant, key)
        if prior:
            require prior.request == (payload, due, lane)
            return prior.id
        task = create_task(payload, due, lane, epoch=0, attempts=0)
        submissions.save(tenant, key, task)
        if due > now(): schedule(task, due)
        else: make_ready(task, next_sequence())
        return task.id
```

---

## Promote due tasks

Keep the due index ordered by time and task ID. A batch limit bounds lock time.

```text
promote(limit):
    transaction on shard:
        for task in scheduled.due_by(now(), limit):
            make_ready(task, next_sequence())
```

---

## Claim a task

The cursor belongs to the shard. Skip empty turns and take the oldest eligible entry in the selected lane.

```text
claim(worker):
    transaction on shard:
        lane = advance_to_nonempty([high, high, high, high, normal, normal, low])
        if lane is empty: return idle
        task = oldest_ready(lane)
        task.epoch += 1
        task.attempts += 1
        reset_progress_and_runtime_limit(task, now())
        lease(task, worker, now() + lease_duration)
        return task.payload, task.id, task.epoch, task.deadline
```

---

## Renew a live lease

Use the same guarded predicate for renewal and completion. A stale heartbeat cannot revive an expired attempt.

```text
renew(id, worker, epoch, progress):
    transaction on shard:
        task = lock(id)
        require live_owner(task, worker, epoch, now())
        require progress > task.progress and now() < task.runtime_limit
        set_progress_and_deadline(task, progress, min(now() + lease_duration, task.runtime_limit))
```

---

## Complete after an effect

The endpoint stores a result under the business key. A later attempt can retrieve that result if the first acknowledgment fails.

```text
execute(claim):
    result = endpoint.apply_once(claim.payload.business_key, claim.payload)
    transaction on shard:
        task = lock(claim.id)
        require live_owner(task, worker, claim.epoch, now())
        mark_completed(task, result.reference)
```

---

## Recover an expired attempt

Recheck both the epoch and the deadline because a worker may have renewed since the scan.

```text
recover(id, observed_epoch):
    transaction on shard:
        task = lock(id)
        if task.state != LEASED or task.epoch != observed_epoch: return
        if task.deadline > now(): return
        if task.attempts >= max_attempts: return dead_letter(task, "lease expired")
        delay = uniform(0, min(cap, base * 2 ** (task.attempts - 1)))
        schedule(task, now() + delay)
```

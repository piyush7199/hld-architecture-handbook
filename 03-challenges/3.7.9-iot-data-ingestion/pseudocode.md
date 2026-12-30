# Pseudocode — IoT Data Ingestion System

## Table of Contents

1. [Record a sample](#record-a-sample)
2. [Publish from the journal](#publish-from-the-journal)
3. [Validate the envelope](#validate-the-envelope)
4. [Write recent readings](#write-recent-readings)
5. [Evaluate an alert](#evaluate-an-alert)
6. [Budget recovery traffic](#budget-recovery-traffic)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Record a sample

Persist identity and payload together. Generate a fresh boot epoch before taking any samples after restart.

```text
sample(value):
    transaction on device:
        sequence = next_sequence(boot_epoch)
        id = (tenant, device, boot_epoch, sequence)
        journal.append(id, device_time(), value)
    return id
```

---

## Publish from the journal

A failed attempt reuses the original reading ID. Rate limits prevent a fleet recovery from overwhelming live traffic.

```text
flush():
    for reading in journal.oldest_first():
        wait_for_upload_budget()
        mqtt.publish(reading, qos=1)
        if authenticated_commit_receipt(reading.id, deadline):
            journal.remove(reading.id)
        else:
            return retry_with_jitter()
```

---

## Validate the envelope

Keep claimed identity separate from the authenticated session. Bind the application receipt to the accepted reading.

```text
ingest(session, topic, reading):
    require policy.allows_publish(session, topic)
    require reading.owner == session.owner
    require schema_valid(reading) and within_size_limit(reading)
    offset = log.append_replicated(session.owner, reading)
    reply_commit_receipt(reading.id, offset)
```

---

## Write recent readings

Process each partition in order. Replays must also verify that duplicate IDs have matching payloads.

```text
consume(batch):
    for reading in batch:
        result = store.insert_if_absent(reading.id, reading)
        if result.conflicting_payload:
            quarantine_durably(reading)
    checkpoint(batch.partition, batch.last_offset + 1)
```

---

## Evaluate an alert

Commit deduplication, window state and alert intent together. Use a stable alert key when retrying delivery.

```text
evaluate(reading):
    if implausible_clock(reading): return quarantine_durably(reading)
    transaction:
        if not seen.insert_once(reading.id): return
        window = aggregate_by_event_time(reading)
        if window.closed: record_correction(window)
        else if crossing(window) and fresh(reading):
            outbox.insert_once((window.device, window.start, rule.id), window)
```

---

## Budget recovery traffic

Use measured sustained capacity at the bottleneck. A peak benchmark alone cannot justify a recovery time.

```text
drain_seconds(backlog, capacity_per_second, live_per_second):
    spare = capacity_per_second - live_per_second
    if spare <= 0: return "backlog cannot drain"
    return ceil(backlog / spare)
```

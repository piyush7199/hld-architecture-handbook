# Pseudocode — Log Aggregation System

## Table of Contents

1. [Collect safely](#collect-safely)
2. [Ship a batch](#ship-a-batch)
3. [Index a partition](#index-a-partition)
4. [Publish archive manifests](#publish-archive-manifests)
5. [Plan a query](#plan-a-query)
6. [Check recovery headroom](#check-recovery-headroom)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Collect safely

Filter before persistence. Time is proportional to the allowed event size. Bound both event and spool size.

```text
collect(source, generation, offset, raw):
    id = (tenant_from_source(source), source, generation, offset)
    event = parse_bounded(raw)
    if invalid(event): return reject_metadata_only(id)
    clean = redact(allowlisted_fields(event))
    spool.append_durably(id, clean)
    return id
```

---

## Ship a batch

Preserve spool order within a source. A lost reply can cause a repeat submission.

```text
ship():
    batch = spool.peek(max_bytes, max_events)
    if broker.append_and_confirm(batch):
        spool.advance_contiguous(batch)
    else:
        delay_with_jitter()
        signal_pressure_if_near_limit()
```

---

## Index a partition

A committed offset means all previous records have a durable disposition. Reprocessing later successful records is safe with stable IDs.

```text
index(records):
    replies = search.bulk_upsert(records, key=event_id)
    next = records.first.offset
    for event, reply in ordered_pairs(records, replies):
        if retryable_or_unknown(reply): break
        if permanently_invalid(reply):
            require quarantine.save_once(event.id, safe_reason(reply))
        next = event.offset + 1
    commit_partition_offset(next)
```

---

## Publish archive manifests

Make the manifest the visibility point. An orphan upload can be reclaimed after checking references.

```text
archive(partition, range):
    batch = read_clean_range(partition, range)
    object = upload_immutable(compress(batch))
    verify_count_and_checksum(object, batch)
    publish_manifest_once(partition, range, object)
    advance_archive_checkpoint(range)
```

---

## Plan a query

Use disjoint ranges and a stable secondary ordering. Merge k sorted iterators in O(log k) work per emitted event.

```text
search_logs(caller, start, stop, query):
    tenant = authorize(caller, query)
    slices = split_at_tier_boundaries(start, stop)
    responses = parallel_read(slices, tenant, query, deadline)
    rows = merge_by_time_then_id(responses.successes)
    return bounded_page(rows), responses.missing_intervals
```

---

## Check recovery headroom

Use consistent event units. Backlog cannot clear at or below the live ingress rate.

```text
recovery_seconds(backlog, incoming_rate, sustainable_rate):
    spare = sustainable_rate - incoming_rate
    if spare <= 0: return no_recovery_capacity
    return ceil(backlog / spare)
```

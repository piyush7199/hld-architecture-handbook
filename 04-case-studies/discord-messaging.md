# Discord and the hot message partition

[← Previous — Uber](./uber-dispatch.md) · [Case studies](./README.md) · [Next — Cloudflare →](./cloudflare-cdn.md)

An announcement links to one message in a busy channel. Thousands of people open it together. Users reading other channels start seeing slower history loads. How can one message have that effect?

**The decision.** Discord changed how it partitioned history, how it handled simultaneous reads and eventually which database it ran. Each change addressed a different source of latency.

## What changed as the history grew

| Period | Evidence from Discord | Design consequence |
|---|---|---|
| November 2015 | At roughly 100 million **stored** messages, Discord's MongoDB data and compound index no longer fit in memory. Read latency became erratic. | Choose a layout around the most common query, fetching a page of messages in a channel. |
| 2017 to early 2022 | The Cassandra message cluster grew from 12 nodes to 177. By early 2022 it held trillions of messages. | Hot partitions, compaction backlogs and JVM pauses made operations and tail latency difficult. |
| May 2022 | Discord moved primary message traffic to ScyllaDB after copying history and comparing reads. | The team could measure the result on its live workload, including the slowest reads. |

The first account, [How Discord Stores Billions of Messages](https://discord.com/blog/how-discord-stores-billions-of-messages), explains the original index and partition choices. The [2023 follow-up](https://discord.com/blog/how-discord-stores-trillions-of-messages) covers the migration and its results. The counts describe accumulated history. They cannot tell us the daily write rate.

## Read a page across a bucket boundary

The simplified Cassandra key is `PRIMARY KEY ((channel_id, bucket), message_id)`. The channel and a fixed time window choose the partition. The time-sortable message ID orders rows within that partition. A replica set shares responsibility for the data in a partition.

Suppose a client wants the 50 messages preceding a cursor.

| Read | Result | Next action |
|---|---|---|
| Current channel and bucket, strictly before the cursor | 12 messages | Keep them and request 38 more. |
| Immediately preceding bucket | Empty | Continue into the previous window within a read budget. |
| Next older bucket | 38 messages | Return the page with its oldest ID as the next exclusive cursor. |

A smaller bucket bounds the time span of a partition. It can also increase the number of reads for a quiet channel. For a busy channel, everyone opening the latest announcement still lands in the same current bucket. Splitting history into windows does little to spread simultaneous reads of one row.

## Collapse identical reads before they hit storage

Discord describes routing requests by channel to a data service using consistent hashing. That gives overlapping requests a better chance of reaching the same process. The process can then share one outstanding database read among callers.

```mermaid
sequenceDiagram
    participant A as Reader A
    participant B as Reader B
    participant S as Data service
    participant DB as Message replicas
    A->>S: Read message M
    S->>DB: Start lookup for M
    B->>S: Read the same M
    Note over S: B joins the pending lookup
    DB-->>S: Return M
    S-->>A: Return M
    S-->>B: Return M
```

**Routing and sharing use different keys.** Channel ID is enough to pick a service instance. To share a result safely, the requests must identify the same data. Two history pages with different cursors are different queries. Keep per-reader authorization and visibility checks separate from any shared raw lookup.

In a worked example, 500 simultaneous requests for one row spread evenly across 20 independent processes can produce 20 database reads if each process combines its own requests. Routing them to one healthy process can reduce that wave to one read. Once it finishes, a later arrival can start a new read. This technique shares work only while it is in progress.

A slow shared request also holds up every subscriber. Bound the number of waiters and the time spent waiting. Track how many callers join each lookup alongside the latency of the underlying read.

## Move the data without losing the history

The [migration account](https://discord.com/blog/how-discord-stores-trillions-of-messages) describes three steps worth separating.

1. **Keep up with new writes.** Discord wrote new data to both databases while copying older records. This created two paths to validate under live traffic.
2. **Make the copy restartable.** A custom migrator processed token ranges and saved progress in SQLite. The last ranges stalled because they contained many deletion markers, called tombstones. Compacting the affected range let the copy finish.
3. **Compare reads before switching.** Discord queried both stores for a sample of reads and compared the results before changing which store served users.

For a similar migration, include edits, deletes and old pages in the comparison sample. A backfill racing with a delete can resurrect a message if the destination chooses the last arrival over the newer mutation. Preserve mutation ordering, retain deletion information through the copy and investigate mismatches before switching.

## What improved

Discord reported these p99 latencies for its message workload. At p99, about one in a hundred operations takes longer than the reported value.

| Operation | Cassandra | ScyllaDB |
|---|---:|---:|
| Fetch historical messages | 40–125 ms | 15 ms |
| Insert a message | 5–70 ms | 5 ms |

These measurements include Discord's workload, hardware and service changes. They support a decision about that deployment. To evaluate another system, replay its busiest keys, measure compaction under load and include queries in both sort directions. Discord identified reverse scans as a blocker during testing.

## Interview drill

**A channel suddenly gets 50,000 requests for 50,000 different messages in the same bucket. Will coalescing fix it?**

There is almost no identical work to share. Inspect the busiest replica set and the distribution of requested IDs. Limit outstanding reads for that channel to protect unrelated traffic. A finer partition scheme could spread distinct reads, at the cost of merging more partitions for a history page.

## Practice in the handbook

Compare [Cassandra's partition model](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md) with [consistent hashing](../02-components/2.2-caching/2.2.2-consistent-hashing.md). In the [live chat challenge](../03-challenges/3.3.1-live-chat-system/), design separate tests for repeated reads of one message and distinct reads of a single busy channel.

---

[← Previous — Uber](./uber-dispatch.md) · [Case studies](./README.md) · [Next — Cloudflare →](./cloudflare-cdn.md)

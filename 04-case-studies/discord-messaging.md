# Discord: Storing 100 Billion Messages

> **Core lesson:** Database choice is not permanent. When your access patterns evolve, your storage must evolve with them. Discord's journey from MongoDB → Cassandra → ScyllaDB is the definitive case study on schema design and database migration at scale.

---

## Context and Scale (as of 2023)

| Metric | Value |
|---|---|
| Total users | 500M registered, 150M monthly active |
| Total messages stored | 100+ billion |
| New messages/day | ~1 billion |
| Servers (Discord guilds) | 19+ million |
| Concurrent users (peak) | 7-10M |

Discord is effectively a real-time messaging system (like Slack) combined with a social platform. Messages must be delivered with sub-second latency and stored permanently (or for a long time).

---

## Phase 1: MongoDB (2015-2017)

**Why MongoDB initially:**
- Fast prototyping — flexible document model, no schema migrations
- Engineering team was small, velocity mattered more than scale
- Worked fine until it didn't

**Data model:**
```json
{
  "_id": ObjectId("..."),
  "channel_id": "123456789",
  "author_id": "987654321",
  "content": "Hello world",
  "timestamp": ISODate("2016-03-15T10:30:00Z"),
  "attachments": [],
  "mentions": []
}
```

**The problem that emerged:**
Messages are almost always read in chronological order within a channel. When a user scrolls up in a channel to read history, MongoDB returned messages sorted by `_id` (insertion order). This was fine at first.

**Problem 1: RAM exhaustion**
MongoDB keeps frequently-accessed data in RAM (working set). As message count grew, the working set grew larger than available RAM. When RAM was exhausted, every query caused disk I/O. p99 latency spiked from 1ms to 1000ms.

**Problem 2: Random I/O pattern**
Channels accumulate messages over months. Reading messages from an old channel means reading data from cold regions of the B-Tree index — random disk seeks, not sequential reads. MongoDB's B-Tree isn't designed for this access pattern.

**Decision: migrate away from MongoDB**

---

## Phase 2: Cassandra (2017-2022)

**Why Cassandra:**
- Append-only writes — perfect for messages (messages are never updated)
- LSM-Tree storage optimized for sequential writes
- Linear horizontal scaling with consistent hashing
- Good read performance on sequential scans by partition key
- Discord had already adopted a Cassandra-like mental model

**Data model design:**
The critical insight: messages are always read by channel, in time order. Cassandra's partition key determines which node stores the data. The clustering key determines sort order on disk.

```sql
CREATE TABLE messages (
  channel_id    bigint,
  message_id    bigint,  -- Snowflake ID (encodes timestamp)
  author_id     bigint,
  content       text,
  attachments   list<frozen<attachment>>,
  reactions     map<text, frozen<set<bigint>>>,
  PRIMARY KEY (channel_id, message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
```

**Partition key:** `channel_id` → all messages in a channel land on the same Cassandra nodes. Reading the last 50 messages scans one partition sequentially.

**Clustering key:** `message_id` descending → most recent messages are at the front of the partition, fast to retrieve.

**Message IDs:** Discord uses Snowflake IDs (like Twitter's). Each Snowflake encodes the timestamp in the top bits. `ORDER BY message_id DESC` effectively means `ORDER BY time DESC`.

**The hot partition problem:**
Large, active Discord servers (popular gaming servers, big communities) generate enormous traffic on a single channel. This maps to a single Cassandra partition → one node bears all the load.

**Discord's fix: bucket partitioning**
```sql
CREATE TABLE messages (
  channel_id    bigint,
  bucket        int,     -- time bucket (Unix timestamp / BUCKET_SIZE)
  message_id    bigint,
  ...
  PRIMARY KEY ((channel_id, bucket), message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
```

Each `bucket` covers approximately 10 days of messages. Active channels distribute load across multiple partitions (and thus multiple nodes).

**Reading messages across buckets:**
```python
def get_messages(channel_id, before_id, limit):
    start_bucket = get_bucket(before_id)  # determine which bucket
    messages = []
    
    while len(messages) < limit:
        partition = query_partition(channel_id, start_bucket, before_id, limit - len(messages))
        messages.extend(partition)
        
        if len(partition) == 0:
            start_bucket -= 1  # move to previous bucket
            if start_bucket < MIN_BUCKET:
                break
    
    return messages
```

This logic is hidden from users but runs with every "load more messages" scroll.

---

## Phase 3: The Hot Partition Still a Problem

Even with bucketing, Cassandra hot partitions remained an issue.

**Specific problem:** When Discord's platform was down and came back up, every server tried to read messages simultaneously. Hot partitions caused cascading reads → Cassandra nodes overloaded → latency spike → more timeouts → retries → more load.

**Additional problem:** Cassandra GC pauses
Java-based Cassandra has garbage collection. Under heavy load, GC pauses cause latency spikes (stop-the-world events, up to 500ms). Discord had extensive monitoring tuning around JVM GC.

---

## Phase 4: ScyllaDB (2022-present)

**Why ScyllaDB:**
- C++ implementation — no JVM, no GC pauses
- Same Cassandra query language (CQL) and data model — migration is feasible
- Same Cassandra wire protocol — clients don't change
- Better performance on modern hardware (better CPU core utilization)

**Migration approach:**
1. Run ScyllaDB and Cassandra in parallel
2. Write to both simultaneously
3. Gradually shift read traffic to ScyllaDB
4. Validate data consistency
5. Decommission Cassandra

**Results after migration:**
- 40% fewer nodes for same workload
- Lower p99 latency
- No GC pauses
- Easier operations (no JVM tuning)

---

## Message Search: Elasticsearch

Cassandra is excellent for time-ordered reads by channel. It's terrible for text search.

**Discord's search architecture:**
```
Write path:
  Message saved to Cassandra
  Async: index message in Elasticsearch

Read path:
  User searches → Elasticsearch returns message IDs
  → Fetch message details from Cassandra by ID
```

**Why not store everything in Elasticsearch:**
- Storage cost: Elasticsearch is 3-5x more expensive per GB than Cassandra
- Write throughput: Cassandra handles 1M+ writes/sec; Elasticsearch peaks at ~100K
- Search is a secondary access pattern; time-ordered reads are primary

---

## Real-Time Delivery: WebSockets

Messages must be delivered to all online members of a server in real-time (< 100ms after sending).

**Architecture:**
```
User sends message
       ↓
API servers validate + save to Cassandra + Kafka
       ↓
Message consumer reads from Kafka
       ↓
Fan out to all Elixir gateway nodes where members of this server are connected
       ↓
Each gateway node pushes to its connected WebSocket clients
```

**Why Elixir for gateway servers:**
- Erlang/Elixir is designed for massive concurrency with lightweight processes
- Each WebSocket connection is a separate Erlang process (~2KB each)
- A single Elixir node handles 100,000+ concurrent WebSocket connections
- Built-in fault tolerance: one connection crash doesn't affect others

**Presence system:**
Discord shows who's online in a server in real-time. This is the hardest scaling problem.

```
Naive approach: broadcast every connect/disconnect event to all servers
Problem: a large server with 100K members × 100K members × events/second = impossible

Discord's solution:
  Server subscriptions: clients subscribe to presence events only for servers where they're online
  Lazy presence: only load presence for servers the user is currently viewing
  Presence decay: online status expires if no heartbeat received in 60 seconds
```

---

## Data Architecture

```
                 ┌────────────────────────────────────────────┐
                 │         Discord Architecture                │
                 │                                            │
  User request   │  API Layer (Go / Rust)                      │
  ─────────────→ │    ├── REST API (profile, server management)│
                 │    └── WebSocket Gateway (Elixir)           │
                 │              │                              │
                 │  Message Bus (Kafka)                        │
                 │              │                              │
                 │  ┌───────────┴──────────────┐              │
                 │  │      Storage Layer        │              │
                 │  │  ├── ScyllaDB (messages)  │              │
                 │  │  ├── Elasticsearch (search)│              │
                 │  │  ├── Redis (presence, cache)│             │
                 │  │  └── PostgreSQL (users,    │              │
                 │  │       servers, permissions)│              │
                 │  └──────────────────────────┘              │
                 └────────────────────────────────────────────┘
```

---

## Key Architectural Decisions and Rationale

| Decision | Context | Rationale |
|---|---|---|
| Cassandra over MongoDB | 100B messages | Append-only LSM-Tree, predictable write performance |
| ScyllaDB over Cassandra | 10B+ messages/month growing | Eliminate JVM GC pauses, 40% fewer nodes |
| Bucket partitioning | Hot channels | Distribute single-channel traffic across multiple partitions |
| Snowflake IDs | Message ordering | Time-sortable without storing a separate timestamp |
| Elixir for WebSockets | 7M+ concurrent connections | Lightweight Erlang processes, built-in fault tolerance |
| Separate Elasticsearch for search | Text search on messages | Cassandra can't do text search; ES can't handle write throughput |

---

## Lessons That Generalize

1. **Write-heavy, time-series data → think LSM-Tree (Cassandra, ScyllaDB).** B-Tree databases (MySQL, PostgreSQL, MongoDB) are optimized for reads and mixed workloads. Append-only write workloads favor LSM-Trees.

2. **Partition key design is the most important database decision in Cassandra.** Wrong partition key = hot partitions = performance disaster. Model your data around your most common access patterns.

3. **GC pauses are real production problems.** At sufficient scale, JVM garbage collection becomes a p99 latency contributor. C++ (ScyllaDB) or Go avoids this.

4. **Don't be afraid to migrate.** Discord migrated millions of messages from MongoDB → Cassandra → ScyllaDB. Each migration improved the system. The cost of migration is real but bounded; the cost of running on the wrong database grows unboundedly.

5. **Different workloads need different stores.** One database almost never serves all needs. Discord uses ScyllaDB + Elasticsearch + Redis + PostgreSQL — each for a specific workload.

---

## Related Design Challenges

- [Live Chat System](../03-challenges/3.3.1-live-chat-system/) — Build Discord/Slack from scratch
- [Distributed Database](../03-challenges/3.3.4-distributed-database/) — Design the storage layer

## Related Components

- [Cassandra Deep Dive](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md)
- [MongoDB Deep Dive](../02-components/2.1-databases/2.1.10-mongodb-deep-dive.md)
- [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)
- [Elasticsearch Deep Dive](../02-components/2.1-databases/2.1.13-elasticsearch-deep-dive.md)

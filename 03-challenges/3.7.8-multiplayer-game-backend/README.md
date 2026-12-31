# 3.7.8 Design a Multiplayer Game Backend

[← Previous — 3.7.7 API Gateway](../3.7.7-api-gateway/README.md) · [Challenges](../README.md) · [Next — 3.7.9 IoT Data Ingestion →](../3.7.9-iot-data-ingestion/README.md)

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

Design the backend for a real-time multiplayer game (like a battle royale or competitive shooter) that supports:
- Matchmaking: pair players of similar skill in games
- State snapshots every 100 ms and a regional network RTT target below 100 ms
- Persistence: player profiles, stats, inventory
- Social: friends, parties, chat
- A capacity scenario of 1 million full matches with 100 million concurrent players

### Design review

**What must hold** — One authoritative match owner decides outcomes. Replayed inputs must not cause duplicate actions.

**Trace one operation.** Assign the party to one region, sequence inputs, advance simulation ticks and send interest-filtered snapshots with acknowledgment positions.

**Trade-off.** Prediction improves perceived response time but clients must reconcile corrected state. Snapshot cadence can differ from the simulation rate.

| Failure to simulate | Evidence of recovery |
|---|---|
| Reorder two input packets and drop the next delta snapshot. | The server applies valid actions once. The client requests a baseline when needed. Measure correction distance, late inputs and tick overruns. |

Related component — [Real-Time Communication](../../02-components/2.0-communication/2.0.3-real-time-communication.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Matchmaking: skill-based (ELO) pairing, 2-100 players per match
- Real-time game state: position, health, events synchronized every 100ms
- Match lifecycle: lobby → start → in-progress → results
- Leaderboards: global and regional rankings
- Player profiles and statistics
- In-game purchases and inventory
- Social: friend list, party creation, text chat

### Non-Functional Requirements
- **Active matches:** 1 million concurrent matches × 100 players each = 100M concurrent players
- **State sync rate:** 10 updates/second per player → 1 billion updates/second total
- **Latency:** < 100ms network round-trip time (players in same region)
- **Authoritative server:** Server validates input and decides outcomes

### Capacity Estimation

```
Concurrent matches: 1 million
Players per match: 100 for this upper bound
State updates/match: 10 per second × 100 players = 1,000 state msgs/sec/match
Total updates/sec: 1M matches × 1,000 = 1 billion/sec total

Network:
  Per player per update: 100 bytes across all relevant entities after filtering (assumption)
  Total: 1B × 100 bytes = 100 GB/sec before transport overhead and retransmissions

Game servers:
  Assume load tests permit 100 matches per host (10,000 concurrent players)
  At 1M matches: 10,000 hosts before headroom
```

---

## 3. High-Level Architecture

```
Players (100M)
       │ UDP (game state) or WebSocket (lobby/chat)
       ▼
[Regional Edge / TURN Servers]  ← relay for NAT traversal
       │
       ▼
[Game Server Fleet] (10,000 servers, one process per match)
  - Authoritative game state
  - Physics simulation
  - Anti-cheat validation
  - 60 simulation ticks/s, one snapshot every six ticks
       │
  ┌────┴────────────────────────────────────────┐
  ▼            ▼              ▼                 ▼
[Matchmaking]  [Redis]        [PostgreSQL]      [Kafka]
  Service      Match lookup   Player profiles    Match events
  ELO, queues  cache         Inventory          → Leaderboard
                              Purchase history   → Analytics
```

---

## 4. Data Model

```sql
CREATE TABLE players (
  player_id   UUID PRIMARY KEY,
  username    VARCHAR(50) UNIQUE NOT NULL,
  email       VARCHAR(255) UNIQUE NOT NULL,
  elo_rating  INT NOT NULL DEFAULT 1200,  -- ELO rating
  level       INT NOT NULL DEFAULT 1,
  total_wins  INT DEFAULT 0,
  total_games INT DEFAULT 0,
  created_at  TIMESTAMP NOT NULL
);

CREATE TABLE matches (
  match_id     UUID PRIMARY KEY,
  mode         VARCHAR(32) NOT NULL,  -- BATTLE_ROYALE, TEAM_DEATHMATCH, etc.
  status       VARCHAR(32) NOT NULL,  -- LOBBY, IN_PROGRESS, COMPLETED
  region       VARCHAR(32) NOT NULL,  -- us-east, eu-west, ap-southeast
  server_id    VARCHAR(256),          -- game server handling this match
  player_count INT NOT NULL,
  started_at   TIMESTAMP,
  ended_at     TIMESTAMP,
  created_at   TIMESTAMP NOT NULL
);

CREATE TABLE match_players (
  match_id  UUID NOT NULL,
  player_id UUID NOT NULL,
  team_id   INT,
  rank      INT,          -- final placement (1st, 2nd, ...)
  kills     INT DEFAULT 0,
  deaths    INT DEFAULT 0,
  elo_delta INT,          -- elo change from this match
  PRIMARY KEY (match_id, player_id)
);

CREATE TABLE leaderboard (
  player_id    UUID NOT NULL,
  season       INT NOT NULL,
  elo_rating   INT NOT NULL,
  rank         INT,         -- updated periodically
  region       VARCHAR(32),
  PRIMARY KEY (season, player_id)
);
```

---

## 5. Component Design

### Matchmaking

**Elo example for one-on-one matches**

For team matches, define the team rating and how players share the result.
```
Initial ELO: 1200 for all new players

After match:
  Expected score = 1 / (1 + 10^((opponent_elo - player_elo) / 400))
  Actual score = 1 (win) or 0 (loss)
  New ELO = ELO + K × (actual - expected)
  K = 32 for first 30 games, 16 thereafter (reduces volatility for established players)
```

**Matchmaking queue algorithm:**
```
Players enter queue with:
  - Target ELO (initial: exact match)
  - Queue time (seconds)

As wait time increases, expand ELO range:
  0-10 seconds: ±50 ELO
  10-30 seconds: ±100 ELO
  30-60 seconds: ±200 ELO
  60+ seconds: ±400 ELO

Match formed when:
  - Enough players within ELO range
  - Target player count reached (or min count + N seconds timeout)
  - Region matches for all players
```

### Authoritative simulation

Assign one owner and epoch to each match. The owner processes authenticated, sequenced input, validates movement and cooldowns, and advances the simulation in fixed steps. Reject stale ownership when persisting results. Client prediction reduces perceived delay, but server validation still needs abuse detection.

A 16.67 ms tick includes scheduling, simulation and any snapshot work due that tick. Stagger snapshot work across matches. See the [simulation loop](./pseudocode.md#advance-one-tick). Bound historical rewinds for lag compensation so a delayed packet cannot dictate an arbitrary past state.

### Real-time synchronization

Use a datagram transport for replaceable position snapshots and a reliable path for lobby messages, purchases and final results. Sequence packets, pace transmission and track loss. A delta must reference a baseline the recipient has acknowledged. If it is missing, request or send a full snapshot.

For example, a client predicts inputs 41 through 44. A snapshot acknowledges 42 and corrects the player's position. Start from the server position and replay 43 and 44 locally. Track correction distance and baseline misses.

A 10 Hz snapshot stream can add nearly 100 ms of waiting before transmission. An 80 ms network RTT alone cannot establish a 100 ms input-to-display guarantee. Measure tick delay, snapshot waiting, one-way transit and interpolation separately.

### Leaderboard

Write one final result per match and publish rating changes through an outbox. Deduplicate by match and player before updating ratings. Apply versioned absolute scores to the leaderboard so a delayed event cannot overwrite a newer rating.

```text
ZADD season:1:global:leaderboard 1450 player_id_alice
ZADD season:1:global:leaderboard 1380 player_id_bob
ZREVRANK season:1:global:leaderboard player_id_alice
ZREVRANGE season:1:global:leaderboard 0 99 WITHSCORES
```

Alice has descending rank 0 in this two-player example. Display rank 1. A global key concentrates writes on one shard. Regional boards plus a merged top 100 can distribute load if exact global rank can lag.

## 6. Design Trade-offs

| Decision | Benefit | Cost to measure |
|---|---|---|
| Regional matchmaking | Shorter network paths | Queue time in quieter regions |
| Server authority | One decision for conflicting actions | Compute per tick and prediction corrections |
| Interest filtering | Smaller payloads | Visibility calculation and baseline churn |
| Separate results pipeline | Persistence stays outside the tick loop | Delay before rankings reflect a match |

## 7. Failure Exercise

Drop two snapshots, duplicate an action and disconnect the owner during result publication. Check that the client recovers a valid baseline, the action counts once and a retried result changes the rating once. Decide explicitly whether an interrupted live match can be restored from a checkpoint or must be voided.

---

[← Previous — 3.7.7 API Gateway](../3.7.7-api-gateway/README.md) · [Challenges](../README.md) · [Next — 3.7.9 IoT Data Ingestion →](../3.7.9-iot-data-ingestion/README.md)

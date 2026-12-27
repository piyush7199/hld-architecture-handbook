# 3.7.8 Design a Multiplayer Game Backend

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, game server cluster, matchmaking
- **[Sequence Diagrams](./sequence-diagrams.md)** - Matchmaking, game state sync, lobby flows
- **[Design Decisions](./this-over-that.md)** - UDP vs TCP, client-side prediction, state sync strategies
- **[Pseudocode](./pseudocode.md)** - Matchmaking algorithm, state sync, lag compensation

---

## 1. Problem Statement

Design the backend for a real-time multiplayer game (like a battle royale or competitive shooter) that supports:
- Matchmaking: pair players of similar skill in games
- Real-time game state synchronization (<100ms latency)
- Persistence: player profiles, stats, inventory
- Social: friends, parties, chat
- 100 million players, 1 million concurrent matches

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
- **Active matches:** 1 million concurrent matches × 100 players avg = 100M concurrent players
- **State sync rate:** 10 updates/second per player → 1 billion updates/second total
- **Latency:** < 100ms round-trip for game state (players in same region)
- **Authoritative server:** Server is the source of truth (clients can't cheat)

### Capacity Estimation

```
Concurrent matches: 1 million
Players per match: 100 average
State updates/match: 10 per second × 100 players = 1,000 state msgs/sec/match
Total updates/sec: 1M matches × 1,000 = 1 billion/sec total

Network:
  Per player per update: 100 bytes state data
  Total: 1B × 100 bytes = 100 GB/sec of game state data

Game servers:
  Each server handles 100 matches (10,000 concurrent players)
  At 1M matches: 10,000 game servers needed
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
  - 60-tick rate (60 state updates/second)
       │
  ┌────┴────────────────────────────────────────┐
  ▼            ▼              ▼                 ▼
[Matchmaking]  [Redis]        [PostgreSQL]      [Kafka]
  Service      Game state     Player profiles    Match events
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

**ELO-based skill rating:**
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
  60+ seconds: ±400 ELO (accept any match)

Match formed when:
  - Enough players within ELO range
  - Target player count reached (or min count + N seconds timeout)
  - Region matches for all players
```

### Game Server: Authoritative State

**Server-side simulation:**
```
Server runs the game at 60 ticks/second:
  Tick 1 (t=0):    Process all received player inputs from last 16ms
                   Advance physics simulation 16ms
                   Compute new game state
                   Send state snapshot to all players

  Client prediction: Client applies own input locally immediately
                   Server confirms or corrects (if client cheated or desync)
  
  Lag compensation: When player A shoots at player B:
                   Server rewinds state to when A's shot was fired (accounting for A's ping)
                   Checks hit detection at that historical state
```

**Why authoritative server?**
If clients are trusted (peer-to-peer), cheaters can modify their game to report fake positions, unlimited ammo, etc. Authoritative server: all state changes validated server-side. Client only sends input (W/A/S/D, mouse click), not "I teleported here."

### Real-Time Sync Protocol

**UDP for game state (not TCP):**
- TCP: reliable, ordered. Resends lost packets. If packet dropped, later packets wait for resend → head-of-line blocking → 200ms+ latency spike
- UDP: unreliable, unordered. Lost packets not resent. Newer state overwrites old state. → Consistent <50ms latency
- TCP is used for: match lobby, chat, purchasing (where reliability matters more than speed)

**State compression:**
```
Full player state (100 bytes):
  position: 3 × float32 = 12 bytes
  rotation: 3 × float32 = 12 bytes
  velocity: 3 × float32 = 12 bytes
  health: int16 = 2 bytes
  ammo: int16 = 2 bytes
  events: bitfield = 4 bytes
  ...

Delta compression:
  Most fields don't change every tick
  Send only changed fields → 20 bytes average
  5× bandwidth reduction
```

### Leaderboard

**Real-time leaderboard at scale:**
Redis sorted set:
```
ZADD season:1:global:leaderboard 1450 player_id_alice
ZADD season:1:global:leaderboard 1380 player_id_bob
ZRANK season:1:global:leaderboard player_id_alice  → rank 1
ZRANGE season:1:global:leaderboard 0 99 WITHSCORES  → top 100
```

For 100M players: 100M × (8 bytes member + 8 bytes score) = 1.6GB in Redis. Manageable.

---

## 6. Why This Over That?

**Why UDP for game state?**
TCP's reliable ordered delivery causes head-of-line blocking. If packet #5 is lost, packets #6-100 wait until #5 is retransmitted. For game state, old state is useless — you want the latest position, not a delayed correct one. UDP delivers each packet independently, no waiting.

**Why authoritative server (not P2P)?**
P2P gaming is easy to cheat: modify your client to report you can fly. Authoritative server validates all actions. Cheating requires hacking the server, not just your client. Competitive games always use authoritative servers.

**Why region-based matchmaking?**
Cross-region ping: US-EU = 100-150ms. At 100ms game tick rate, this is equivalent to a 1-tick lag, which causes noticeable disadvantage. Region-based matchmaking ensures players share similar ping to game server.

---

## 7. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Transport | UDP for state, TCP for lobby | Lower latency vs. reliability |
| State authority | Server-side authoritative | No cheating vs. client-side prediction complexity |
| Matchmaking | ELO with expanding range | Fair matches vs. wait time |
| Leaderboard | Redis sorted set | Real-time rank vs. memory cost |
| Game server | Dedicated per match | Isolation vs. resource usage |

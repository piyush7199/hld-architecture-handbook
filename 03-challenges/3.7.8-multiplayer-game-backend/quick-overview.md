# Quick Overview: Multiplayer Game Backend

## Core Concept

Real-time multiplayer games require: matchmaking (ELO-based pairing), authoritative game server (server validates all state, clients send only inputs), UDP for game state sync (<100ms), and Redis for real-time leaderboards.

**Key insight:** The game server is NOT a database — it's a simulation engine running 60 times per second. All game state must be in-memory. Persistence is secondary.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Concurrent matches | 1 million |
| Players per match | 100 avg |
| Game servers needed | 10,000 |
| State update rate | 60 ticks/second per match |
| Round-trip latency | < 100ms (same region) |
| Total state msgs/sec | 1 billion |

---

## Key Components

| Component | Technology | Purpose |
|---|---|---|
| Matchmaking | Custom + Redis queues | ELO-based skill pairing |
| Game server | Custom (C++/Go), 1 process per match | Authoritative state simulation |
| State transport | UDP | Low latency, tolerates packet loss |
| Lobby/chat | WebSocket (TCP) | Reliable ordering for text |
| Player profiles | PostgreSQL | ACID for purchases, stats |
| Leaderboards | Redis sorted set | O(log N) rank queries |
| Region routing | GeoDNS | Match players with same region server |

---

## Architecture Flow

**Matchmaking:**
```
1. Player clicks "Find Match" → enters regional queue
2. Matchmaking service finds N players within ELO ±50 (expand over time)
3. Allocates game server (or spins up new one)
4. Sends game server address to all matched players
5. Players connect via UDP to game server
```

**In-game state sync:**
```
Client:
  Input loop (every 16ms):
    Apply input locally (client-side prediction)
    Send input to server: {W=1, A=0, S=0, D=1, shoot=0}

Server (60-tick):
  Collect all player inputs from last 16ms
  Advance physics simulation
  Validate all actions (anti-cheat)
  Compute new state
  Send delta-compressed state snapshot to all players
  
Client:
  Receive server state
  Reconcile with locally predicted state
  Smooth corrections (interpolation)
```

---

## Critical Design Decisions

**UDP for game state (not TCP):**
TCP retransmits lost packets → head-of-line blocking → all subsequent packets wait for the lost one → 200ms+ spikes. UDP: lost packet = dropped, next packet arrives immediately. For game state (position, health), old state is worthless — you want the latest, not a delayed correct one.

**Authoritative server (not P2P):**
P2P: players exchange state directly → trivial to cheat (modify client to report fake position). Authoritative: clients send only *inputs*, server computes all state → cheating requires server compromise.

**Client-side prediction:**
Player presses W → move forward locally immediately (don't wait for server round-trip). Server confirms 100ms later. If server disagrees: snap/interpolate to correct position. Players perceive zero input lag.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ TCP for game state | Head-of-line blocking → latency spikes | UDP for state sync |
| ❌ Client-side authority (P2P) | Trivial cheating | Authoritative server |
| ❌ Database on critical path | DB latency at 60-tick rate | All game state in-memory |
| ❌ Global matchmaking (no region) | 150ms+ ping between continents | Region-based matchmaking |
| ❌ Fixed ELO range | Long wait times for high-skill players | Expand range over time |
| ❌ Sending full state every tick | 10× bandwidth overhead | Delta compression |

---

## Numbers to Remember

| Metric | Value |
|---|---|
| Game server tick rate | 60 Hz (60 times/second) |
| Client send rate | 20-60 Hz |
| UDP packet size (compressed) | 20-100 bytes per player |
| State transmission budget | <100ms round-trip |
| Initial ELO | 1200 |
| ELO K-factor (new player) | 32 |
| ELO K-factor (established) | 16 |
| Leaderboard in Redis | 1.6GB for 100M players |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Live Chat System](../3.3.1-live-chat-system/)** — WebSocket patterns for real-time
- **[Redis Deep Dive](../../02-components/2.1-databases/2.1.11-redis-deep-dive.md)** — Sorted sets for leaderboards
- **[Real-Time Communication](../../02-components/2.0-communication/2.0.3-real-time-communication.md)** — WebSocket, UDP comparison

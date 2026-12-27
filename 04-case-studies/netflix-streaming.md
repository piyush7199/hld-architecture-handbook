# Netflix: Streaming Architecture at 300M Subscribers

> **Core lesson:** Resilience is designed in from the beginning, not added later. Netflix's chaos engineering discipline and service isolation practices define what "production-ready" means at scale.

---

## Context and Scale

| Metric | Value |
|---|---|
| Subscribers | ~300M globally |
| Peak streaming traffic | ~15% of global internet bandwidth |
| Microservices | 1,000+ |
| AWS spend | ~$1B/year estimated |
| Regions | Multi-region, global CDN |
| Content | 36,000+ titles, 700+ originals |

Netflix processes over 1 billion hours of streaming per day. A 1-hour outage affects millions of people and costs millions of dollars.

---

## The Journey: Monolith to Microservices

**2007:** Single Java monolith, deployed in Netflix-owned data centers.

**2008 crisis:** A major database corruption event took Netflix down for 3 days. No horizontal scaling. No redundancy. Single point of failure.

**Decision:** Migrate to AWS and microservices. Took 7 years (2009-2016) to complete.

**Why this took 7 years:**
- Decomposing a monolith requires understanding every dependency — in a monolith, everything calls everything
- Data decomposition is harder than service decomposition: each microservice needs its own database
- Testing in production is unavoidable: you can't replicate Netflix's production load in a test environment

**Lesson:** Don't start a microservices migration unless you're committed to years, not months.

---

## Service Architecture

### The 1,000 Microservices Problem

Netflix discovered that microservices create organizational and operational challenges that monoliths don't:
- 1,000 services = 1,000 deployment pipelines
- 1,000 services = complex dependency graphs
- Tracing a request across 10 services requires distributed tracing
- One slow service causes tail latency amplification across the call chain

**Solutions Netflix built:**
- **Hystrix (now deprecated):** Circuit breaker library — when downstream is slow, fail fast
- **Ribbon:** Client-side load balancing
- **Eureka:** Service discovery (each service registers itself)
- **Zipkin/Atlas:** Distributed tracing and metrics
- These became the Netflix OSS ecosystem, later replaced/evolved by cloud-native equivalents

### Service Tiers

Netflix classifies services by criticality:
```
Tier 1 (critical): video playback, authentication, billing
  → multi-region active-active, synchronous replication, highest redundancy

Tier 2 (important): recommendations, search, homepage
  → multi-region active-passive, can degrade gracefully

Tier 3 (non-critical): analytics, A/B test tracking, logging
  → can fail without user impact, eventual consistency ok
```

**Fallback design:** Every critical service has a defined fallback.
- Recommendations fail? → Show generic "Top Picks" (pre-cached)
- Personalization fails? → Show generic homepage
- Search fails? → Show empty results with apology message (don't crash)

---

## CDN Architecture: Open Connect

Netflix runs its own CDN called **Open Connect**. They don't just use a third-party CDN.

**Why their own CDN:**
- 2012: 30% of Comcast's peak traffic was Netflix. ISPs started throttling.
- Netflix negotiated to place CDN appliances directly in ISP data centers
- Result: traffic goes through ISP's local network, not the public internet → faster + cheaper

**Open Connect Appliances (OCAs):**
- Physical servers installed in ISP data centers and internet exchange points
- Each OCA stores popular content locally
- When a subscriber in New York streams a popular show: request goes to a New York ISP's OCA → never leaves the local network

**Content pre-positioning:**
```
Every night at 2am:
  Open Connect Central calculates what content will be popular tomorrow
  (based on viewing history, upcoming releases)
  
  Central pushes content to OCAs:
    Tier 1 (most popular): every OCA in every market
    Tier 2 (moderately popular): OCAs in top 20 markets
    Tier 3 (long-tail): stream from central on demand
```

**Result:** 95%+ of traffic served from local OCAs. Central only handles rare content and OCA misses.

---

## Chaos Engineering

Netflix's most famous contribution to reliability engineering: intentionally breaking production to find weaknesses before they cause unplanned outages.

**Chaos Monkey:**
- Randomly terminates EC2 instances in production, during business hours
- Purpose: ensure no single VM is a single point of failure
- Early resistance: "you're going to break production!" → "we're going to test that production already handles this"

**Chaos Kong:**
- Terminates an entire AWS availability zone
- Tests multi-AZ failover

**Failure Injection Testing (FIT):**
- More controlled: inject specific failures (high latency, connection refused) into specific request paths
- Used before major releases to test new code's resilience

**Chaos Automation Platform (ChAP):**
- Automated, continuous resilience testing
- Run experiments on a small percentage of traffic

**The philosophy:**
```
"Anything that can fail in production will fail in production.
 Better to discover it in a controlled experiment
 than during peak viewing hours on Christmas Day."
```

**What chaos engineering revealed:**
- Services that weren't handling circuit breaker fallbacks correctly
- Database connection pools that didn't recover after the pool was exhausted
- Caches that didn't warm up correctly on instance restart
- Dependencies on services that themselves weren't resilient

---

## Adaptive Streaming and Video Pipeline

### Encoding Pipeline

Netflix transcodes every piece of content into 1,200+ formats:
```
Original source (4K HDR master file)
      ↓
Encoding farm (thousands of AWS instances in parallel)
  ├── 240p mobile (H.264, low bitrate)
  ├── 480p standard (H.264/HEVC)
  ├── 720p HD (H.264/HEVC, multiple bitrates)
  ├── 1080p FHD (H.264/HEVC/AV1, multiple bitrates)
  ├── 4K UHD (HEVC/AV1, multiple bitrates)
  └── HDR variants (Dolby Vision, HDR10)
```

**Why so many formats:** Adaptive bitrate streaming (ABS). The player switches between quality levels based on current network speed. Different devices also have different codec support.

**Per-title encoding:**
Netflix uses machine learning to optimize encoding parameters per title.
- Action movie: needs high bitrate for fast motion
- Animated film: can use lower bitrate because colors are simpler
- Result: same perceptual quality at lower bitrate → saves bandwidth

### Adaptive Streaming Protocol (DASH/HLS)

```
Client player requests:
  1. Manifest file (index of all available qualities)
  2. Video segments (2-10 second chunks at current quality)

Every few seconds, player measures:
  - Download speed for last N segments
  - Buffer fill level
  
Decision: 
  Buffer empty + slow network → switch to lower quality
  Buffer full + fast network  → switch to higher quality
```

This is why Netflix starts at low quality and improves within the first few seconds.

---

## Data Architecture

### Viewing History: Cassandra

Cassandra for time-series write-heavy workload:
- Writes: every playback event (play, pause, seek, quality change)
- Scale: billions of events/day
- Access pattern: read latest N events per user (perfect for Cassandra's append model)
- No cross-shard queries needed

### Member Data: MySQL + EVCache

Member profiles, billing, subscription state: MySQL (ACID required).
EVCache (Netflix's distributed cache built on Memcached) in front of MySQL:
- 99% of member data reads served from cache
- Cache hit ratio maintained at 99%+ — only misses hit MySQL

### Recommendations: Offline ML + Cassandra for Online Serving

```
Offline (Spark):
  - Train recommendation model weekly on full viewing history
  - Generate top-N recommendations per user
  - Write to Cassandra

Online (real-time):
  - User opens Netflix → read pre-computed recs from Cassandra
  - Apply business filters: exclude already-watched, out-of-license content
  - Re-rank based on current context (time of day, device)
```

---

## Key Architectural Decisions and Their Rationale

| Decision | Alternative | Why Netflix Chose This |
|---|---|---|
| Own CDN (Open Connect) | Third-party CDN | Cost + control at Netflix's scale; ISP co-location benefits |
| Microservices (1,000+) | Smaller set of larger services | Autonomous team deployment, fine-grained scaling |
| Cassandra for playback events | RDBMS | Write scale (billions/day), time-series access pattern |
| Chaos engineering in production | Test environment only | Production behavior can't be replicated in test |
| Client-side load balancing (Ribbon) | Centralized LB | Lower latency, works with dynamic service discovery |

---

## Lessons That Generalize

1. **Design fallbacks first, not last.** For every external dependency, define what happens when it fails before writing the happy path.

2. **Test failure in production.** You cannot build confidence in resilience without testing resilience under real load.

3. **Build at your scale.** Netflix built Open Connect because no existing CDN could meet their cost and performance needs. For 99% of companies, a managed CDN is the right answer.

4. **Microservices require mature operations.** Don't adopt microservices without distributed tracing, centralized logging, and health checks. The debugging overhead is real.

5. **Pre-compute at the boundary.** Personalized recommendations, CDN pre-positioning, homepage content — compute offline, serve from cache. The alternative (compute at request time for 300M users) doesn't scale.

---

## Related Design Challenges

- [Video Streaming System](../03-challenges/3.4.8-video-streaming-system/) — Build Netflix from scratch
- [Recommendation System](../03-challenges/3.4.4-recommendation-system/) — Design the recommendation engine
- [Distributed Monitoring System](../03-challenges/3.4.3-monitoring-system/) — Monitor a system like Netflix's

## Related Components

- [Chaos Engineering & Resilience](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md)
- [CDN Deep Dive](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md)
- [Cassandra Deep Dive](../02-components/2.1-databases/2.1.9-cassandra-deep-dive.md)
- [Circuit Breaker Patterns](../02-components/2.8-resilience-engineering/2.8.2-circuit-breaker-patterns.md)

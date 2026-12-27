# Cloudflare: Global CDN and DDoS Protection

> **Core lesson:** When the network IS your product, you must design at the protocol level, not the application level. Cloudflare's architecture is a masterclass in BGP routing, anycast networking, and absorbing attacks at the edge before they reach customers.

---

## Context and Scale

| Metric | Value |
|---|---|
| Points of Presence (PoPs) | 285+ cities worldwide |
| Bandwidth capacity | 196+ Tbps |
| DDoS attacks mitigated/day | Thousands |
| Largest DDoS mitigated | 3.8 Tbps (2024) |
| DNS queries handled/day | 1+ trillion |
| Internet traffic proxied | ~20% of all web traffic |
| Customers | 20M+ websites |

Cloudflare sits between the entire internet and its customers. Every HTTP request to a Cloudflare-protected site passes through one of Cloudflare's 285+ data centers before reaching the origin server.

---

## Anycast: The Core Network Design

### How Standard (Unicast) Routing Works

Each server has a unique IP address. DNS resolves `example.com` to `203.0.113.1`. Traffic goes to that specific server.

**Problem:** If you're in Tokyo connecting to a server in New York, every packet travels 10,000km. Latency: ~200ms round-trip.

### How Anycast Works

Multiple servers announce the SAME IP address from multiple locations. BGP routing automatically sends traffic to the nearest location.

```
Traditional (unicast):
  Client in Tokyo → DNS returns 198.51.100.1 → routes to New York server
  Latency: 200ms

Anycast:
  Client in Tokyo → DNS returns 198.51.100.1 → BGP routes to Tokyo PoP
  Latency: 2ms

Same IP address. BGP picks the route.
```

**How Cloudflare implements this:**
```
Cloudflare announces: 104.16.0.0/12 from ALL 285 PoPs simultaneously

Client in Tokyo:
  → Looks up cloudflare.com → gets 104.16.133.229
  → BGP: nearest location that announces 104.16.0.0/12 is Tokyo
  → Packet goes to Tokyo PoP

Client in London:
  → Same IP: 104.16.133.229
  → BGP: nearest location is London
  → Packet goes to London PoP
```

**Why this matters for DDoS:**
When an attacker floods `104.16.133.229` with 1 Tbps:
- Anycast splits that traffic across multiple PoPs
- Each PoP only sees a fraction of the attack
- 285 PoPs × capacity per PoP = 196+ Tbps total capacity
- Most DDoS attacks are smaller than a single PoP's capacity

---

## DDoS Mitigation Architecture

### L3/L4 DDoS (Volumetric Attacks)

**Volumetric attacks:** Flood bandwidth with UDP packets, ICMP, SYN floods. Goal: overwhelm network capacity.

**Cloudflare's response:**

**1. BGP flowspec (fastest):**
```
Attack detected: 10.0.0.1 sending UDP flood to 104.16.133.229

Cloudflare announces BGP flowspec rule:
  "Drop all UDP packets to 104.16.133.229 from 10.0.0.1"

Rule propagates to all upstream ISPs (seconds).
Attack traffic dropped at network edge, never reaches Cloudflare servers.
```

**2. gatebot (automated mitigation):**
- Detects patterns in traffic (packet size, rate, source distribution)
- Automatically generates iptables/XDP rules to drop attack patterns
- Applies rules to all PoPs within seconds

**3. Magic Transit (layer 2/3 for enterprise):**
Enterprises advertise their own IP ranges via BGP to Cloudflare. All their traffic is tunneled through Cloudflare first. Protects entire networks, not just individual IPs.

### L7 DDoS (Application Layer Attacks)

**Application layer attacks:** Valid HTTP requests designed to exhaust server resources. Harder to block because individual requests look legitimate.

```
Bot attack: 1M bots each sending 1 HTTP request/sec to your login page
  → Each request is valid HTTP
  → Can't block by IP (1M different IPs)
  → Can't block by request (looks like normal traffic)
```

**Cloudflare's response:**

**1. Rate limiting:**
Per-IP, per-ASN, per-user-agent rate limits. 10K requests/minute from one IP is suspicious.

**2. CAPTCHAs and JS challenges:**
- For suspicious traffic, return a JavaScript challenge (compute puzzle)
- Bots that can't execute JavaScript can't complete the challenge
- Humans complete it in <1 second automatically

**3. Fingerprinting:**
- TLS fingerprinting: JA3 hash identifies TLS client software
- HTTP/2 fingerprinting: order and values of HTTP/2 frames
- Browser fingerprinting: canvas, fonts, timing
- Bot fingerprints differ from browser fingerprints

**4. Machine learning models:**
- Real-time classification: is this request from a human or a bot?
- Features: request rate, header patterns, TLS fingerprint, geographic distribution
- Model runs on every request, adds <1ms

---

## CDN and Caching Architecture

### Cache Hierarchy

```
Client
  ↓
Cloudflare Edge PoP (L1 cache: SSD)
  ↓ (on cache miss)
Cloudflare Tiered Cache (L2 cache: regional hub)
  ↓ (on cache miss)
Customer Origin Server
```

**Tiered caching:**
Not every PoP can cache every piece of content — too much storage. Cloudflare designates regional "upper tier" PoPs as hubs.

```
Example: Image cached in New York PoP (upper tier)
  
Paris user requests same image:
  Paris PoP (miss) → New York upper tier (hit) → return to Paris
  
Next time: Paris has it cached locally
```

**Why this matters:**
Without tiered caching, 285 PoPs would all independently request the same content from the customer's origin. With tiered caching, origin sees much fewer requests.

### Cache Invalidation

Cloudflare provides cache purge APIs:
- Purge specific URL: immediate, removes from all PoPs
- Purge everything: use with caution (all PoPs must simultaneously re-fetch)
- Purge by tag: group related content, purge together (CDN-Cache-Tag header)
- Stale-while-revalidate: serve stale content while fetching fresh in background

**Cache TTL strategy:**
```
Static assets (JS, CSS, images): Cache-Control: max-age=31536000, immutable
  (1 year — use content-hash in filename for versioning)
  
API responses (dynamic): Cache-Control: max-age=0 or no-store
  (don't cache — but consider short TTLs for read-heavy endpoints)

User-specific content: Vary: Cookie (or don't cache at all)
```

---

## Workers: Edge Compute

Cloudflare Workers runs JavaScript/WebAssembly code at the edge — at Cloudflare's 285 PoPs, not at your origin server.

**What this enables:**
```
Traditional: User → CDN edge → Origin server → response
Workers:     User → CDN edge → JavaScript code runs here → response

No roundtrip to origin for:
  - A/B testing (determine variant at edge)
  - Authentication (verify JWT at edge)
  - Personalization (inject user-specific content)
  - API aggregation (call multiple services, combine at edge)
  - Feature flags
  - Redirects
```

**Architecture:**
```javascript
// Cloudflare Worker example: add security headers, A/B test
addEventListener('fetch', event => {
  event.respondWith(handleRequest(event.request))
})

async function handleRequest(request) {
  // Run at Cloudflare's edge — no cold starts, V8 isolates not containers
  const userCountry = request.headers.get('CF-IPCountry')
  
  // A/B test based on hash of user IP
  const variant = hash(request.headers.get('CF-Connecting-IP')) % 2
  
  const response = await fetch(request)
  
  // Modify response headers
  const newResponse = new Response(response.body, response)
  newResponse.headers.set('X-Frame-Options', 'DENY')
  newResponse.headers.set('X-Variant', variant.toString())
  
  return newResponse
}
```

**Why V8 isolates instead of containers:**
- Worker startup: ~0ms (isolates, not processes)
- Container startup: 50-500ms
- Cloudflare runs millions of Workers simultaneously — containers would be too expensive

---

## DNS Architecture (1.1.1.1)

Cloudflare runs the world's largest public DNS resolver (1.1.1.1 — fastest DNS resolver in independent benchmarks).

**How DNS speed is achieved:**

**1. Anycast (same as CDN):**
1.1.1.1 is announced from all 285 PoPs. DNS queries go to the nearest PoP.

**2. Aggressive caching:**
TTL respected, but most popular domains cached for the full TTL across all PoPs. "cloudflare.com" DNS record cached in every PoP globally.

**3. Privacy (DoH, DoT):**
DNS over HTTPS (DoH) and DNS over TLS (DoT) prevent ISPs from monitoring DNS queries. Encrypted DNS queries resolved at Cloudflare's PoPs.

**4. DNSSEC validation:**
Cryptographically validates that DNS responses haven't been tampered with.

---

## Zero Trust Network Access (ZTNA)

Cloudflare Access: replace VPN with identity-aware access control at the edge.

```
Traditional VPN:
  Employee → VPN → inside network → access any internal resource
  
Cloudflare Access:
  Employee → Cloudflare edge → Identity verification (Okta, Google, etc.) → 
  Policy check → If allowed: proxy to specific internal resource
  
Benefits:
  - No VPN client needed
  - Per-application access (not network-wide)
  - MFA enforced at edge
  - Logging: who accessed what, when
  - Works for contractors and third parties without VPN credentials
```

---

## Incident Response Architecture

When Cloudflare has an incident affecting a large portion of internet traffic:

**War room protocol:**
- Status page updated within 5 minutes
- Engineers pages in multiple time zones simultaneously
- Read-only mode for config changes (prevent making things worse)
- Blast radius assessment: how many customers/requests affected

**Post-incident review (5 Whys + blameless postmortem):**
Every significant incident requires a detailed postmortem published publicly:
- Timeline of events
- Root cause analysis
- What detection missed
- Preventive measures

Cloudflare publishes postmortems publicly — unusual in the industry, valuable for the community.

---

## Key Architectural Decisions and Rationale

| Decision | Alternative | Rationale |
|---|---|---|
| Anycast everywhere | Unicast + DNS-based geo-routing | BGP propagation is instant; DNS geo-routing has TTL delays |
| 285+ PoPs | Fewer large data centers | Lower latency globally; attack absorption via distribution |
| V8 isolates for Workers | Containers / VMs | Near-zero startup time; run millions simultaneously |
| BGP flowspec for L3/L4 DDoS | Scrubbing centers | Drops traffic at network level before it reaches servers |
| Tiered caching | Flat cache | Reduces origin traffic; improves cache hit rate |

---

## Lessons That Generalize

1. **Distribution is a DDoS defense.** You can't absorb a 1 Tbps attack on one server. Spread across 285 PoPs with anycast, 1 Tbps is ~3.5 Gbps per PoP — easily absorbed.

2. **Network-level solutions are orders of magnitude faster than application-level.** BGP flowspec drops packets in microseconds. Application firewall rules take milliseconds.

3. **Edge compute reduces latency and origin load simultaneously.** Moving computation to the edge (Cloudflare Workers) benefits both: users get faster responses, origin servers get fewer requests.

4. **Public postmortems build trust.** Cloudflare publishes detailed incident reports. The internet community learns from them. The reputational risk of transparency is lower than the cost of appearing to hide problems.

5. **The CDN cache hierarchy is a force multiplier.** A well-designed cache hierarchy means 95%+ of requests never reach origin servers. Infrastructure cost scales logarithmically with traffic, not linearly.

---

## Related Design Challenges

- [Web Crawler](../03-challenges/3.2.3-web-crawler/) — Crawling the web at Cloudflare's scale
- [Global Rate Limiter](../03-challenges/3.2.4-global-rate-limiter/) — Rate limiting across distributed PoPs

## Related Components

- [CDN Deep Dive](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md)
- [DNS Deep Dive](../02-components/2.0-communication/2.0.7-dns-deep-dive.md)
- [Load Balancers Deep Dive](../02-components/2.0-communication/2.0.4-load-balancers-deep-dive.md)
- [Multi-Region Active-Active](../01-principles/1.2.6-multi-region-active-active.md)

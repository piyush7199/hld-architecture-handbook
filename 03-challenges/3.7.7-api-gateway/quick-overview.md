# Quick Overview: API Gateway

## Core Concept

An API gateway is a reverse proxy that sits in front of all backend services, enforcing cross-cutting concerns: routing, authentication, rate limiting, SSL, circuit breaking. It must be stateless (share state via Redis) and add <10ms latency at 1M req/sec.

**Key insight:** The gateway is in the critical path of every request. Latency at the gateway is paid by every user. Every millisecond saved here has 1M× impact.

---

## Request Pipeline (< 10ms budget)

```
1. SSL termination           → 1ms
2. JWT/API key auth          → 2ms (cached 95%, validation 1-5ms on miss)
3. Rate limit check (Redis)  → 1ms
4. Route matching (trie)     → < 0.5ms
5. Request transform         → < 0.5ms
6. Load balance + forward    → 0.5ms (then backend latency)
7. Response transform        → < 0.5ms
─────────────────────────────────
Gateway overhead total:      ~5-6ms (well under 10ms budget)
```

---

## Key Components

| Component | Implementation | Purpose |
|---|---|---|
| Routing | Trie data structure | O(path_length) lookup, not O(N×path) regex |
| Auth | JWT validation + Redis cache | Avoid 1-5ms RSA verification on every request |
| Rate limiting | Redis Lua script (atomic) | Global enforcement across all gateway nodes |
| Circuit breaker | Per-upstream, in-process | Stop forwarding to failing backends |
| Config | etcd → pushed to nodes | Hot reload routes without restart |
| Observability | Async metrics + sampled access log | No latency impact |

---

## Why These Choices?

**Trie for routing:**
1,000 routes × regex matching = O(N×path). Trie = O(path) regardless of route count. At 1M req/sec with 1,000 routes, this is the difference between 1ms and 1,000ms routing time.

**JWT cache (not validate every request):**
RSA signature verification = 1-5ms. 1M req/sec = need to validate 1M tokens/sec → impossible. Cache validated tokens for 5 minutes. 95% cache hit rate → only 50K real validations/sec.

**Redis for rate limits (not per-node):**
Per-node rate limits allow bypass: 10 req/min limit, 10 gateway nodes = 100 effective req/min via round-robin. Redis shared state enforces globally.

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Validate JWT on every request (no cache) | 1-5ms × 1M req/sec → need 1M CPU cores | Cache validated tokens in Redis |
| ❌ Per-node rate limits | Users bypass by round-robin | Redis shared counters |
| ❌ Regex routing (not trie) | O(N×path) → too slow at scale | Trie or radix tree for prefix matching |
| ❌ Synchronous logging | Each request waits for log write | Async logging to Kafka/buffer |
| ❌ Stateful gateway nodes | Can't scale horizontally | Stateless nodes + Redis for all shared state |
| ❌ No circuit breaker | Slow backend causes thread pile-up | Circuit breaker per upstream service |

---

## Real-World Examples

**Kong:** Nginx-based, Lua plugins, most popular open-source gateway. Good for traditional routing + auth.

**AWS API Gateway:** Fully managed, integrates with Lambda, Cognito. Auto-scales. High cost at scale.

**Envoy Proxy:** C++ proxy by Lyft/CNCF. Used by Istio service mesh. Extremely high performance.

**Netflix Zuul:** Java-based, good integration with Spring Boot ecosystem. High customizability.

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[API Gateway Deep Dive](../../02-components/2.0-communication/2.0.5-api-gateway-deep-dive.md)** — Component deep dive
- **[Rate Limiting Algorithms](../../02-components/2.5-algorithms/2.5.1-rate-limiting-algorithms.md)** — Token bucket, sliding window
- **[Global Rate Limiter Challenge](../3.2.4-global-rate-limiter/)** — Related challenge

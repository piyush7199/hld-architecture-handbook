# 3.7.7 Design an API Gateway

[← Previous — 3.7.6 Log Aggregation](../3.7.6-log-aggregation/README.md) · [Challenges](../README.md) · [Next — 3.7.8 Multiplayer Game Backend →](../3.7.8-multiplayer-game-backend/README.md)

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

Design an API Gateway that sits in front of all backend microservices. The gateway handles: request routing, authentication/authorization, rate limiting, SSL termination, request transformation, caching, and observability. It must handle 1 million requests per second with less than 10 ms of added latency at p99.

### Design review

**What must hold** — Every request must use a complete route and policy version, including during configuration changes.

**Trace one operation.** Match the route, authenticate, authorize, debit the applicable quota and forward within the remaining deadline.

**Trade-off.** Local routing avoids control-plane calls per request but requires validated snapshots and a stale-configuration policy.

| Failure to simulate | Evidence of recovery |
|---|---|
| Push an invalid route referencing a missing authorization policy. | The old valid snapshot remains active and the rejected version is observable. Verify protected endpoints cannot bypass checks. |

Related component — [API Gateway](../../02-components/2.0-communication/2.0.5-api-gateway-deep-dive.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Route requests to backend services based on URL path, headers, host
- Authenticate requests (JWT validation, API key validation)
- Authorize: enforce RBAC per endpoint
- Rate limit: per-user, per-IP, per-API key, per-tenant quotas
- SSL/TLS termination: HTTPS at gateway, authenticated TLS to backends
- Request/response transformation: add/remove headers, rewrite URLs
- Load balancing to multiple instances of each backend service
- Circuit breaking: stop calling failing backends
- Caching: shared caching for explicitly public GET responses

### Non-Functional Requirements
- **Throughput:** 1 million requests/second
- **Latency overhead:** < 10ms p99 added by gateway (not counting backend latency)
- **Availability:** 99.999% — gateway is in the critical path of every request
- **Horizontal scalability:** Add gateway nodes to scale

### Capacity Estimation

```
1M requests/s × 1 kB average request = 1 GB/s ingress before framing
1M requests/s × 3 ms mean gateway work = 3,000 in flight in gateway processing
1M requests/s × 5% validation misses × 1 ms CPU per miss = 50 CPU cores
```

These are illustrative measurements for steady traffic. Budget separately for time waiting on upstreams, response bytes, TLS and failure headroom. Measure p99 overhead on individual traces. Subtracting two p99s gives no reliable estimate.

## 3. High-Level Architecture

```text
Client → Load balancer → Gateway fleet → Healthy upstreams
                              ↑  ↕
             Route snapshots  │  Shared quota store
Control plane → Validator ────┘
```

Resolve the host, method and canonical path against one immutable snapshot. Authenticate, authorize, check quota, then strip untrusted identity headers and inject verified identity before forwarding. Validate upstream and policy references before swapping snapshots. Keep the last valid version on rejection and fail closed on protected routes if their policy exceeds its freshness limit.

---

## 4. Data Model

### Route Configuration

```yaml
routes:
  - id: user-service-v1
    match:
      host: api.example.com
      method: GET
      path: /v1/users
      path_prefix: true  # Match /v1/users and /v1/users/*
    upstream:
      service: user-service
      load_balancing: round_robin
      timeout_ms: 5000
      retry:
        attempts: 2  # includes first attempt, subject to remaining deadline
        retryable_status: [502, 503, 504]
    plugins:
      - name: auth
        config:
          required: true
          scopes: [read:users]
      - name: rate_limit
        config:
          algorithm: fixed_window
          window_seconds: 60
          per_user: 100
          per_ip: 1000
      - name: cache
        config:
          enabled: false

  - id: health-check
    match:
      path: /health
    upstream:
      service: health-service
    plugins: []  # No auth, no rate limiting
```

### Auth Configuration

```yaml
auth_providers:
  - type: jwt
    issuer: https://auth.example.com
    audience: api.example.com
    jwks_url: https://auth.example.com/.well-known/jwks.json
    max_cache_seconds: 300
    algorithms: [RS256]
  
  - type: api_key
    header: X-API-Key
    lookup: redis  # Validate against Redis hash
```

---

## 5. Component Design

### Request Routing

Use a trie for segment prefixes. Prefer exact matches, then the longest permitted prefix. The route `/v1/users` includes `/v1/users/42` and excludes `/v1/users-old`. Reject ambiguous path encodings so gateway and backend agree on the protected resource.

### Authentication and authorization

Use a maintained verifier with an algorithm allowlist and keys bound to the configured issuer. Validate signature, issuer, audience, expiration and applicable time constraints. See [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html).

A local validation cache can key entries by token digest and verifier configuration version. Limit lifetime to the smaller of 300 seconds and remaining token validity, subject to revocation policy. Check time constraints and current route permissions on every hit. The backend must also authorize access to the individual user record.

### Rate limiting

For the sample route, update counters for the applicable identities in one atomic operation where co-located. Include tenant, route and window in the keys. If dimensions are sharded independently, document whether a rejected request still consumes a permit in another dimension.

A fixed window admits 100 requests just before a minute boundary and another 100 just after. For smoother bursts, use a token bucket. Atomically refill to `min(capacity, tokens + elapsed_seconds × rate)`, update the timestamp, then spend one available token. Capacity 20 and refill 100/60 per second allow a burst of 20 and sustain 100/minute. A limiter outage on a strict route returns 503. Compare the [two debit algorithms](./pseudocode.md#debit-a-fixed-window).

### Forwarding and caching

Apply the remaining request deadline to each attempt. Retry transient failures only when the operation is safe to repeat and a retry budget remains. Keep personalized responses out of shared caches. On public routes respect freshness, `Vary`, cookie and privacy directives.

### Circuit Breaker per Backend

```
Per backend service:
  State: CLOSED (normal), OPEN (stop sending), HALF-OPEN (testing)
  
  CLOSED → OPEN: 50% error rate over 30 seconds
  OPEN → HALF-OPEN: after 30 seconds
  HALF-OPEN → CLOSED: 5 consecutive successes
  
  When OPEN: return 503 immediately (< 0.1ms vs waiting for timeout)
```

---

## 6. Observability

**Per-request metrics (emitted asynchronously to avoid adding latency):**
- `gateway_request_total{route, method, status, auth_type}` — counter
- `gateway_request_duration_seconds{route, method, status}` — histogram
- `gateway_upstream_duration_seconds{upstream}` — backend latency
- `gateway_rate_limit_total{type=allowed|rejected, route}` — rate limiting effectiveness

**Access log (structured, sampled):**
```json
{
  "timestamp": "2024-12-15T10:30:00.123Z",
  "request_id": "req-123",
  "method": "GET",
  "path": "/v1/users/456",
  "status": 200,
  "duration_ms": 23,
  "upstream": "user-service",
  "upstream_duration_ms": 20,
  "auth_type": "jwt",
  "user_id": "user-789",
  "rate_limited": false,
  "cache_hit": false
}
```

---

## 7. Why This Over That?

Shared quota state constrains a caller across nodes but adds a dependency to each request. Short-lived allocations of permits to nodes can reduce calls, at the cost of temporarily stranding unused capacity. Test uneven load and store outages before choosing a policy.

## 8. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Routing | Trie (prefix match) | Predictable lookup vs. limited pattern syntax |
| Auth | JWT with local cache | Cache invalidation complexity vs. verification CPU |
| Rate limiting | Redis shared state | Shared store latency vs. per-node inconsistency |
| Circuit breaker | Per-backend | Prevents cascading failures vs. complexity |
| Gateway nodes | Local snapshots | Fast routing vs. policy propagation delay |

---

[← Previous — 3.7.6 Log Aggregation](../3.7.6-log-aggregation/README.md) · [Challenges](../README.md) · [Next — 3.7.8 Multiplayer Game Backend →](../3.7.8-multiplayer-game-backend/README.md)

# 3.7.7 Design an API Gateway

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, request pipeline, cluster
- **[Sequence Diagrams](./sequence-diagrams.md)** - Request routing, auth, rate limiting flows
- **[Design Decisions](./this-over-that.md)** - Architecture choices and trade-offs
- **[Pseudocode](./pseudocode.md)** - Routing, rate limiting, auth middleware algorithms

---

## 1. Problem Statement

Design an API Gateway that sits in front of all backend microservices. The gateway handles: request routing, authentication/authorization, rate limiting, SSL termination, request transformation, caching, and observability. It must handle 1 million requests per second with < 10ms added latency.

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Route requests to backend services based on URL path, headers, host
- Authenticate requests (JWT validation, API key validation)
- Authorize: enforce RBAC per endpoint
- Rate limit: per-user, per-IP, per-API key, per-tenant quotas
- SSL/TLS termination: HTTPS at gateway, HTTP to backends (within datacenter)
- Request/response transformation: add/remove headers, rewrite URLs
- Load balancing to multiple instances of each backend service
- Circuit breaking: stop calling failing backends
- Caching: response caching for GET endpoints

### Non-Functional Requirements
- **Throughput:** 1 million requests/second
- **Latency overhead:** < 10ms p99 added by gateway (not counting backend latency)
- **Availability:** 99.999% — gateway is in the critical path of every request
- **Horizontal scalability:** Add gateway nodes to scale

### Capacity Estimation

```
1M req/sec × 10ms max overhead = gateway must process each request in <10ms

Gateway nodes:
  One node: 50K-100K req/sec (depending on complexity)
  At 1M req/sec: 10-20 gateway nodes minimum
  With 2× headroom: 20-40 nodes

Memory per node:
  Route table: ~100MB (thousands of routes)
  Rate limit counters: ~1GB (Redis shared state)
  JWT signing keys: ~1MB
  
Network: 1M req/sec × 1KB avg request = 1 GB/sec ingress
```

---

## 3. High-Level Architecture

```
Clients (browser, mobile, third-party)
       │ HTTPS
       ▼
[Load Balancer]  ← L4/L7, distributes to gateway nodes
       │
       ▼
[API Gateway Cluster]  ← 20+ stateless nodes
  Request pipeline per request (< 10ms budget):
    1. SSL termination (1ms)
    2. Auth: JWT validate / API key lookup (2ms, in-memory JWT cache)
    3. Rate limiting: check Redis counters (1ms)
    4. Routing: match URL to backend (< 1ms, in-memory trie)
    5. Request transform: add headers, rewrite URL (< 0.5ms)
    6. Load balance: pick backend instance (< 0.5ms, round-robin)
    7. Forward to backend service (network: variable)
    8. Response transform: add CORS headers, etc. (< 0.5ms)
    9. Response cache: cache 200 GET responses (optional)
       │
       ▼
[Backend Services]
  - user-service
  - product-service
  - payment-service
  - etc.

[Shared State]
  Redis Cluster: rate limit counters, auth token cache, response cache
  Config Store (etcd): route table, auth rules (pushed to gateway nodes)
```

---

## 4. Data Model

### Route Configuration

```yaml
routes:
  - id: user-service-v1
    match:
      host: api.example.com
      path: /v1/users
      path_prefix: true  # Match /v1/users and /v1/users/*
    upstream:
      service: user-service
      load_balancing: round_robin
      timeout_ms: 5000
      retry:
        attempts: 3
        retryable_status: [502, 503, 504]
    plugins:
      - name: auth
        config:
          required: true
          scopes: [read:users]
      - name: rate_limit
        config:
          per_user: 100   # 100 req/min per user
          per_ip: 1000
      - name: cache
        config:
          ttl_seconds: 60
          methods: [GET]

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
    cache_ttl: 300  # Cache valid tokens for 5 minutes
  
  - type: api_key
    header: X-API-Key
    lookup: redis  # Validate against Redis hash
```

---

## 5. Component Design

### Request Routing

**Trie-based router (fastest for prefix matching):**
```
Routes:
  /v1/users           → user-service
  /v1/users/:id       → user-service
  /v1/products        → product-service
  /v1/payments        → payment-service
  /health             → no auth required

Trie lookup: O(path length) = O(1) effectively for bounded paths
Regex matching: O(N × path) where N = routes — too slow at 1M req/sec
```

### Authentication

**JWT validation pipeline:**
```
Extract token from Authorization: Bearer <token>
↓
Check local token cache (hit rate ~95% for valid tokens)
  → Cache hit: return cached claims (< 0.1ms)
  → Cache miss:
    1. Decode JWT header → get key ID (kid)
    2. Lookup JWKS (public keys) by kid → cached from JWKS endpoint
    3. Verify signature using RSA/ECDSA public key
    4. Verify: exp > now, iss matches, aud matches
    5. Store in cache with TTL = min(token_exp, 300s)
```

**Why cache JWT validation?**
RSA signature verification: 1-5ms. At 1M req/sec with 95% cache hit rate: 50K validations/sec at 1-5ms each = acceptable. Without cache: 1M × 1ms = 1,000 node-seconds of CPU per second (impossible).

### Rate Limiting

**Token bucket using Redis:**
```
Redis Lua script (atomic):
  current = GET ratelimit:{user_id}:{window}
  IF current == nil: SET ratelimit:{user_id}:{window} 1 EX {window_seconds}; RETURN 1
  IF current >= limit: RETURN 0 (rate limited)
  INCR ratelimit:{user_id}:{window}
  RETURN 1 (allowed)

Sliding window counter (more accurate):
  Uses multiple keys: one per time bucket (second-level granularity)
  Sum across last N buckets for smooth rate limiting
```

**Local rate limiting before Redis (for extreme throughput):**
Each gateway node keeps a local counter. Only sync to Redis when local counter exceeds threshold (reduces Redis round trips by 10-100×).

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

**Why not use Nginx directly (without custom gateway code)?**
Nginx handles routing and SSL but doesn't have native JWT validation, tenant-based rate limiting, service discovery integration, or programmatic route management. For simple setups, Nginx + Lua works. For complex multi-tenant, auth-integrated gateways, a programmable gateway (Kong, custom) is needed.

**Why Redis for rate limit state, not in-memory per node?**
If rate limits are per-node (in-memory), users can bypass by sending requests to different nodes (round-robin distributes 10 req/sec across 10 nodes = 100 req/sec effective). Redis shared state enforces the limit globally.

**Why trie for routing, not regex list?**
At 1M req/sec, O(N × path_length) regex matching with 1,000 routes = 1 billion operations/second just for routing. Trie: O(path_length) regardless of route count.

---

## 8. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Routing | Trie (prefix match) | O(path) vs. O(N×path) for regex |
| Auth | JWT with local cache | Cache invalidation complexity vs. 1-5ms validation cost |
| Rate limiting | Redis shared state | 1ms Redis overhead vs. per-node inconsistency |
| Circuit breaker | Per-backend | Prevents cascading failures vs. complexity |
| Gateway nodes | Stateless (20-40 nodes) | Redis dependency vs. unlimited horizontal scale |

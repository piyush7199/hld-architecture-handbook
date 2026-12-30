# Quick Overview: API Gateway

## Interview drill

**What does a 10 ms p99 overhead target tell you about concurrency?**

Little’s Law uses the mean. At one million requests/s, a measured 3 ms mean inside the gateway implies 3,000 concurrent requests in that measured interval.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

Keep route matching local and publish versioned policies atomically. An invalid update must leave the last valid snapshot active.

## Request Pipeline

1. Match host, method and normalized path. Authenticate and authorize even when validation results are cached.
2. Check the applicable quotas. Return 429 for an exhausted budget and 503 when a required check is unavailable.
3. Strip client-supplied identity headers and forward verified identity to a healthy upstream. Share one deadline across safe retries.
4. Cache eligible public responses only. Keep protected user records out of the shared cache.

## Critical Design Decisions

| Choice | Interview follow-up |
|---|---|
| Fixed window of 100/minute | Up to 200 requests can straddle the reset. |
| Token bucket | A capacity of 20 limits the initial burst, while a refill of 100/60 tokens per second controls sustained traffic. |
| Cached validation | Bound TTL by remaining validity and revocation policy. Recheck permissions per request. |
| Circuit breaker | Limit probes while a failed upstream recovers. |

## Numbers to Remember

At 1M requests/s with 95% cache hits and 1 ms CPU per verification miss, signature verification alone consumes 50 cores. Measure the 10 ms p99 overhead target separately from upstream wait time.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[API Gateway Deep Dive](../../02-components/2.0-communication/2.0.5-api-gateway-deep-dive.md)** — Component deep dive
- **[Rate Limiting Algorithms](../../02-components/2.5-algorithms/2.5.1-rate-limiting-algorithms.md)** — Token bucket, sliding window
- **[Global Rate Limiter Challenge](../3.2.4-global-rate-limiter/)** — Related challenge

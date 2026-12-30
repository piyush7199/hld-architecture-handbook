# Design decisions — API Gateway

## Table of Contents

1. [Local matched routes](#local-matched-routes)
2. [Identity validation](#identity-validation)
3. [Rate enforcement](#rate-enforcement)
4. [Retry ownership](#retry-ownership)
5. [Response caching](#response-caching)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Local matched routes

Compile routes into an immutable trie or equivalent matcher. Validate precedence for exact, parameter and wildcard paths.

**Alternative.** A short ordered list is often sufficient when the route set is small. General patterns may still need bounded matching.

**Decision test.** Benchmark the worst unmatched path and compare precedence across candidate versions.

---

## Identity validation

Validate token purpose, issuer, audience, signature and time claims with configured trust material. Scope cached verification to the policy version and expiry.

**Alternative.** An online authorization service can shorten revocation delay at the cost of another dependency.

**Decision test.** Revoke a session during the cache lifetime and measure how long protected calls remain possible.

---

## Rate enforcement

For strict shared budgets, debit a single authoritative allocation or issue disjoint grants. Enforce a separate local safety limit.

**Alternative.** Purely local counters are inexpensive but multiply the effective allowance as nodes are added.

**Decision test.** Drive requests through multiple nodes and verify the combined accepted count under a partition.

---

## Retry ownership

Give one layer a small retry budget inside the original deadline. Restrict it to repeatable operations and transient failures.

**Alternative.** Service-specific clients may own retries when the gateway cannot determine operation semantics.

**Decision test.** Observe downstream attempts per logical request during partial failure. Check writes separately from reads.

---

## Response caching

Cache public GET responses only under a declared policy and key the cache by all representation variants.

**Alternative.** Backend caches can use business-aware invalidation when response sharing at the edge is unsafe.

**Decision test.** Compare responses across two tenants, languages and API versions. Confirm private responses never enter shared storage.

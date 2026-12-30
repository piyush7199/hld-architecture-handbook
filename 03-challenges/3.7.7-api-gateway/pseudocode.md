# Pseudocode — API Gateway

## Table of Contents

1. [Install a configuration](#install-a-configuration)
2. [Route and authorize](#route-and-authorize)
3. [Admit work](#admit-work)
4. [Forward within budget](#forward-within-budget)
5. [Protect cache entries](#protect-cache-entries)
6. [Report latency](#report-latency)
7. [Debit a fixed window](#debit-a-fixed-window)
8. [Refill a bucket](#refill-a-bucket)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Install a configuration

Build away from the serving path. Never publish a partial route and policy pair.

```text
install(bundle):
    verify_provenance_and_revision(bundle)
    candidate = compile_paths_and_methods(bundle)
    for route in candidate:
        require valid_upstream(route)
        require explicit_access_policy(route)
        require unambiguous_precedence(route)
    atomically_publish_if_newer(candidate)
```

---

## Route and authorize

One immutable snapshot is used through the request. Reject ambiguous encodings consistently with the upstream.

```text
handle(request):
    config = current_snapshot()
    route = config.match(request.host, request.method, normalize(request.path))
    if missing(route): return 404
    principal = verify_for_route(request, route)
    if invalid(principal): return 401
    if not permitted(principal, route): return 403
    strip_untrusted_identity_headers(request)
    return admit_then_forward(request, route, principal)
```

---

## Admit work

Charge a logical request once. Set separate policies for an unavailable limiter and a proven exhausted budget.

```text
admit_then_forward(req, route, caller):
    result = debit_atomically(caller.tenant, caller.id, route.quota)
    if result.exhausted: return throttle(result.retry_after)
    if result.unknown and route.requires_quota: return 503
    with bounded_local_permit(route) or return 503:
        return forward(req, route, caller)
```

---

## Forward within budget

Count queueing, connection setup and network time. Never reset the deadline on a retry.

```text
forward(req, route, caller):
    for attempt in route.allowed_attempts:
        remaining = request_deadline(req) - now() - reply_reserve
        if remaining <= 0: return 504
        target = select_ready_endpoint_with_permit(route)
        if none(target): return 503
        reply = call(target, req, caller, timeout=min(route.limit, remaining))
        record_outcome(target, reply)
        if not transient(reply) or not safe_to_repeat(req): return reply
        wait_only_within_remaining_budget()
    return last_failure()
```

---

## Protect cache entries

Perform access checks first. Apply this path only for routes explicitly marked public.

```text
maybe_cache(req, route, response):
    if req.method != GET or not route.public: return
    if response.private or response.no_store or response.sets_cookie: return
    if not cacheable_status_and_vary(response): return
    key = representation_key(route.version, req, response.vary)
    cache.put(key, response, remaining_freshness(response))
```

---

## Report latency

Measure proxy work separately from time awaiting the upstream. Count overlapping intervals once.

```text
finish(trace):
    total = trace.finish - trace.start
    waiting = duration_of_union(trace.upstream_intervals)
    observe_histogram(trace.route_template, total - waiting)
    report_status_class_without_tokens(trace)
```

---

## Debit a fixed window

Use one atomic operation on co-located keys. For d dimensions, cost and counter accesses are O(d).

```text
debit(keys):
    atomic:
        window = floor(store_time_seconds() / 60)
        if any count(key, window) >= limit(key) for key in keys: return exhausted
        for key in keys: increment_with_expiry(key, window, (window + 1) * 60)
        return admitted
```

---

## Refill a bucket

Each identity needs O(1) state and O(1) arithmetic per request. Initialize new buckets at capacity.

```text
take(bucket, now):
    atomic:
        elapsed = max(0, now - bucket.last)
        bucket.tokens = min(capacity, bucket.tokens + elapsed * rate)
        bucket.last = max(now, bucket.last)
        if bucket.tokens < 1: return exhausted
        bucket.tokens -= 1
        return admitted
```

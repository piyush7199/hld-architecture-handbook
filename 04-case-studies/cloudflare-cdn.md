# Cloudflare and the limits of a distributed edge

[← Previous — Discord](./discord-messaging.md) · [Case studies](./README.md) · [Next — Twitter →](./twitter-timeline.md)

A site runs behind a global CDN. During a release, cache hits remain fast but requests for new files slow down. Later, unrelated sites across the network start returning errors. Should the operator add origin capacity, change routing or roll back an edge deployment?

**The decision.** Cloudflare distributes traffic across locations and lets caches share upstream work. That protects the origin from some kinds of load. A change deployed everywhere can still make every location fail in the same way.

## Follow a cache miss

Cloudflare's [anycast explainer](https://www.cloudflare.com/learning/cdn/glossary/anycast-network/) describes how multiple locations serve the same IP address. Networks select routes to the advertised prefix. Routing policy and connectivity influence the receiving site, so the closest building on a map may not handle the request. Anycast also gives no guarantee that every location receives an equal share.

Once a request reaches an edge, HTTP cache rules determine whether the response can be shared. The diagram shows a cacheable object with [Tiered Cache](https://developers.cloudflare.com/cache/how-to/tiered-cache/) enabled and two lower tiers using one upper tier.

```mermaid
flowchart LR
    A[Visitor A] --> E1[Edge A]
    B[Visitor B] --> E2[Edge B]
    E1 -->|Local miss| U[Shared upper tier]
    E2 -->|Local miss| U
    U -->|Upper tier miss| O[Origin]
    U -->|Cached response| E2
```

Suppose A asks for a new image first. Both tiers miss and the origin returns a cacheable file. After that fill completes, B asks at another edge. B's edge is cold, but the upper tier can satisfy the request. Future local hits skip both the upper tier and the origin.

An upper tier can reduce repeated origin requests across locations. It also introduces a dependency on another network hop. If an origin change shifts requests to a different upper tier, a previously warm workload can become cold.

## Calculate the pressure on the origin

Assume 100,000 requests per second for eligible public assets. Of these, 95% hit the local edge. The upper tier serves 80% of the remaining misses. Separately, 800 requests per second for personalized account pages bypass shared caching and reach the origin.

| Stage | Calculation | Requests/s |
|---|---|---:|
| Local misses | 100,000 × 0.05 | 5,000 |
| Misses at both tiers | 5,000 × 0.20 | 1,000 |
| Total origin traffic | 1,000 + 800 | 1,800 |
| Total if the upper tier goes completely cold | 5,000 + 800 | 5,800 |

This simplified model assumes one origin request per final miss and omits retries, revalidation and concurrent request sharing. An origin provisioned for 3,000 requests/s handles the warm workload and fails the cold one. Its local edge hit rate can stay at 95% throughout.

For immutable assets, publish a new versioned URL and keep the previous version available while clients still reference it. For a correction at an existing URL, scope invalidation to the affected objects where possible. Estimate refill traffic before clearing a large cache.

## Separate traffic distribution from protection

Cloudflare documents separate [network and HTTP DDoS protections](https://developers.cloudflare.com/ddos-protection/about/how-ddos-protection-works/). The distinction matters when choosing what to measure.

| Observation | What may be saturated | Useful evidence |
|---|---|---|
| Packet volume spikes at a subset of locations | Link or packet-processing capacity | Received bits/s, packets/s and drops by location |
| Traffic reaches an expensive uncached route | Application work per request | Route-level request rate, upstream concurrency and latency |
| Errors begin at many edges after configuration changes | Shared edge software or policy | Deployment revision, CPU time per request and error rates for both hits and misses |

Check the affected route and whether legitimate traffic can still complete. Adding cache capacity does little for account-specific requests that must reach the application.

## A real failure across many locations

On July 2, 2019, Cloudflare deployed a web application firewall rule globally. Its evaluation consumed the CPU needed to serve HTTP traffic. Customers saw 502 responses. The [incident report](https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/) describes a missing CPU safeguard, tests that failed to detect the expense and a release process that let a routine rule reach the entire network at once.

Routing a request to another site helps when the problem is local. In this incident the sites shared the same costly rule. A key learning from the report is to stage routine rule changes as carefully as software updates.

For a release exercise, send a proposed rule to a small set of sites. Compare CPU per request, tail latency and error rates with unchanged sites under similar traffic. Decide in advance when to stop rollout. Test that operators can disable the change even when the normal request path is overloaded.

## Interview drill

**The origin sees fewer requests while customers receive more errors. Is the origin healthy?**

The count alone cannot establish that. Requests could be failing before they reach it. Compare edge-generated errors with upstream response codes, test a known cached object and check whether independent origin probes succeed. If cached objects and bypass traffic fail together just after a rollout, investigate the shared edge path first.

## Practice in the handbook

Use the [CDN guide](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md) to estimate cold-cache traffic. In the [global rate limiter challenge](../03-challenges/3.2.4-global-rate-limiter/), decide how to handle an overloaded location without moving all its work to a second one.

---

[← Previous — Discord](./discord-messaging.md) · [Case studies](./README.md) · [Next — Twitter →](./twitter-timeline.md)

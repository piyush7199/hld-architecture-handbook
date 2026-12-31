# Twitter and the cost of delivering one post

[← Previous — Cloudflare](./cloudflare-cdn.md) · [Case studies](./README.md) · [Next — Stripe →](./stripe-payments.md)

A musician posts a tour announcement to millions of followers. Some open their feeds immediately. Others will never see the announcement. When should the system spend the work to put that post in front of each reader?

**The decision.** A feed can prepare entries when an author publishes, gather posts when a reader opens the feed, or combine the two. The distribution of work matters as much as the total amount.

## What the historical accounts establish

Twitter's architecture changed over time. In a [report from QCon London 2012](https://www.infoq.com/articles/QCon-London-2012/), InfoQ describes Twitter combining a reader's prepared timeline with posts from especially popular accounts during lookup. Raffi Krikorian's [Timelines at Scale](https://www.infoq.com/presentations/twitter-timeline-scalability/) gives the engineering context for that era.

The later [Home Mixer documentation](https://github.com/twitter/the-algorithm/blob/main/home-mixer/README.md) describes candidate retrieval, ranking and visibility filtering. It distinguishes a reverse-chronological Following feed from a recommended For You feed. The two accounts address different questions. Getting a post into a set of candidates does not guarantee that a reader will see it.

The model below explains the historical trade-off. It makes no assumption about the current X implementation, cache capacity or follower thresholds.

## Follow a post into a chronological feed

```mermaid
flowchart TD
    P[Publish post] --> S[Store post in author history]
    S -->|Push path| W[Fanout workers]
    W --> I[Prepared post IDs for active readers]
    S -->|Pull path| A[Recent posts by selected authors]
    I --> M[Merge candidates on feed read]
    A --> M
    M --> F[Remove duplicates and check visibility]
    F --> R[Load post details and return page]
```

On the **push path**, workers add a small reference to each selected reader's feed. Fetching a page is cheap. A prolific author with a large audience can occupy workers long enough to delay other authors.

On the **pull path**, a reader's request retrieves recent entries from selected author histories. One publication can become available to many readers without a write to each inbox. A reader who follows hundreds of these authors pays for many lookups, so batch reads and limit the number of candidates fetched per source.

A **hybrid** feed needs a way to recover from overlap and gaps. If an author changes paths during publication, an entry can arrive through both paths or neither. Keep author history as a repair source and use stable post IDs to merge results.

## Work through a burst

Assume an author has 10 million followers, of whom 2 million have prepared feeds. The fanout pool has 100,000 spare insertions per second after serving its normal traffic. These are example inputs.

| Scenario | Work | Earliest time to finish at that spare rate |
|---|---:|---:|
| Prepare one post for all followers | 10 million inserts | 100 seconds |
| Prepare one post for active readers | 2 million inserts | 20 seconds |
| Prepare five posts for active readers at once | 10 million inserts | 100 seconds |

The last column estimates when the entire batch drains. An individual reader's delay depends on queue position, retries and shard load. A successful publish response could arrive well before fanout finishes.

Now suppose only 80,000 followers open their feeds before the post ages out, each opening twice. A pull path could add 160,000 logical author lookups before batching or caching. A read may cost more than an inbox insert. Measure both costs and the impact on feed latency before choosing a path.

**Why follower count alone falls short.** Compare the author's post rate multiplied by the number of prepared feeds with the audience's feed-open rate. A daily announcement and a live commentary account with identical audiences can justify different policies.

## Keep pages consistent while the feed changes

For this exercise, order candidates by creation time and a unique post ID as the tie-breaker. Walk each source in descending order and return the newest visible entries first.

- **A post arrives twice.** A fanout retry races with the pull path. Deduplicate by post ID before filling the page.
- **Someone blocks an author.** A prepared reference may still exist. Apply current visibility checks before returning content and fetch more candidates if filtering leaves gaps.
- **A post arrives late.** Use an exclusive cursor containing both sort fields for older pages. If delayed fanout places a newer post above that cursor, surface it on refresh or through an explicit catch-up read. A cursor alone cannot recover work that was missing on the first read.

With many sorted sources, keep the newest item from each in a heap. For `k` sources and `n` examined candidates, the merge takes O(k + n log k) time with heap construction and O(k) heap space, excluding fetched pages and deduplication state. Hidden and duplicate candidates increase `n` even if the displayed page stays short.

## Interview drill

**Feed reads are fast, but followers see a new post several minutes late. Which latency graph do you need?**

Measure the interval from accepted publication to the first time an eligible reader can retrieve the post. Break it down by author audience size, queue age and destination shard. Compare that with feed request latency. A cache can return an old feed in milliseconds while its update queue grows.

If a few authors dominate the backlog, isolate their fanout work or pull their recent posts at read time. Check the resulting read latency for users who follow many of them before expanding the change.

## Practice in the handbook

Estimate the cost of the two paths in the [Twitter timeline challenge](../03-challenges/3.2.1-twitter-timeline/). Then switch to a [ranked news feed](../03-challenges/3.4.2-news-feed/) and explain which assumptions about chronological pagination would break.

---

[← Previous — Cloudflare](./cloudflare-cdn.md) · [Case studies](./README.md) · [Next — Stripe →](./stripe-payments.md)

# Twitter/X: The Timeline Fanout Problem at 500M Users

> **Core lesson:** At scale, the most obvious implementation is often the wrong one. Twitter's timeline shows how a seemingly simple feature ("show me posts from people I follow") becomes one of the hardest system design problems at social network scale.

---

## Context and Scale

| Metric | Value |
|---|---|
| Monthly active users | 500M+ |
| Tweets per day | 500M+ |
| Most-followed account | ~200M followers (various celebrities) |
| Timeline refresh QPS | ~600,000 per second |
| Tweets served per day | 100+ billion timeline displays |
| Peak: major world event | 150,000 tweets/minute |

A "home timeline" shows tweets from accounts a user follows, in reverse chronological order. This seems simple. At 500M users following millions of accounts and posting 500M tweets per day, it becomes an unsolved-for-years distributed systems problem.

---

## The Core Problem: Fanout

**The question:** When Alice posts a tweet, when do you compute which users' timelines it should appear in?

**Option 1: Fanout on write (push model)**
When Alice tweets, immediately push the tweet to every follower's pre-computed timeline.

```
Alice tweets
  → Find all of Alice's followers (let's say 10,000)
  → For each follower: insert tweet into their timeline cache
  → User opens app → reads pre-computed timeline → fast!
```

**Option 2: Fanout on read (pull model)**
When a user opens their timeline, compute it in real-time.

```
User opens app
  → Find all accounts they follow
  → Fetch recent tweets from each account
  → Merge and sort → return timeline
```

---

## Why Fanout on Write Has Problems (The Celebrity Problem)

Katy Perry has 100M followers. When she tweets:
```
Fanout on write:
  100M write operations × (time per write) = ??? seconds
  
  At 100K writes/sec → 100M / 100K = 1,000 seconds = 17 minutes
  
  Users who follow Katy Perry see her tweet 17 minutes late.
  During a major event, this is unacceptable.
```

**Write amplification:** One tweet → 100M cache writes. Twitter's total write amplification was astronomical.

**Another problem:** Most followers never open Twitter regularly. You write to 100M users' timelines, only 1M of them see it. 99M writes wasted.

---

## Why Fanout on Read Has Problems

```
Fanout on read:
  User follows 1,000 accounts
  
  Open timeline → 1,000 DB reads to get recent tweets from each account
  → sort by timestamp → return top 20
  
  At 600K timeline refreshes/second × 1,000 reads each
  = 600M DB reads per second
  
  Impossible.
```

---

## Twitter's Actual Solution: Hybrid Fanout

Twitter uses a hybrid approach that changes strategy based on account size:

**For regular users (< ~20,000 followers):**
- Fanout on write: pre-compute timeline in Redis
- When you tweet → push to all followers' timeline caches immediately
- Users see your tweet almost instantly

**For celebrity users (> ~20,000 followers):**
- Fanout on read: celebrity tweets are NOT pushed to follower caches
- When a user opens their timeline: Redis serves pre-computed timeline PLUS fetches recent tweets from followed celebrities in real-time, then merges

```
Timeline for user X (following 500 regular users + 3 celebrities):

Pre-computed cache (Redis):
  tweets from 500 regular followers → 50 recent tweets in cache

Real-time merge:
  fetch last 20 tweets from celeb1, celeb2, celeb3
  merge with cached tweets
  sort by timestamp
  return top 20
```

**Why the threshold matters:**
- Regular user with 100 followers: 1 tweet → 100 writes (cheap)
- Celebrity with 10M followers: 1 tweet → 10M writes (too expensive)
- Threshold (~20K followers) is where the cost/benefit flips

---

## Timeline Storage: Redis

Each user's timeline is stored in Redis as a sorted set:
```
Key:   timeline:{user_id}
Type:  Sorted Set (ZSET)
Score: tweet's timestamp
Value: tweet ID (not full tweet content)

Operations:
  ZADD timeline:123 1704067200 tweet_id_1    # add tweet
  ZADD timeline:123 1704067300 tweet_id_2
  ZREVRANGE timeline:123 0 19               # get latest 20 tweet IDs
```

**Storing only tweet IDs, not content:**
- Full tweet = 100-500 bytes
- Tweet ID = 8 bytes
- 500M users × 800 tweets/timeline × 8 bytes = 3.2TB for IDs
- 500M users × 800 tweets/timeline × 300 bytes = 120TB for full content
- IDs are 37x more efficient

**After getting tweet IDs, fetch tweet content from TweetService:**
```
timeline_ids = redis.ZREVRANGE("timeline:123", 0, 19)
tweets = tweet_service.get_many(timeline_ids)  # batch fetch, cached in Memcached
```

---

## Fanout Service Architecture

```
Tweet creation:
  User → Write API → Kafka (tweet_created event)
                            ↓
                    Fanout Service (consumers)
                      ├── Query Cassandra for followers
                      ├── Filter inactive followers (< 30 days since login)
                      ├── Determine: regular or celebrity sender?
                      └── If regular: batch write to Redis timelines
```

**Inactive follower optimization:**
Writing to timelines of users who haven't logged in for 30 days wastes Redis memory. Twitter filters inactive users from fanout.

When an inactive user logs back in: timeline is reconstructed on-demand from followed accounts.

---

## Tweet Storage: Tweepstore (Custom) → Manhattan

Twitter's tweet storage evolution:
- MySQL (early days) → too slow at scale
- Cassandra (attempted) → abandoned due to complexity
- Manhattan: Twitter's own eventually consistent distributed key-value store

**Data model:**
```
tweets:{tweet_id} → {tweet content, author, timestamp, media, metadata}
user_timeline:{user_id}:{offset} → list of tweet_ids
home_timeline:{user_id} → Redis sorted set (not in Manhattan)
```

**Why not Cassandra:**
Twitter tried Cassandra but found operational complexity too high for their engineering team at the time (2010-2011). They built Manhattan instead with a simpler interface.

---

## Search: Real-Time Search Infrastructure

Twitter has a unique search requirement: tweets must be searchable within seconds of posting.

**Standard search engines:**
Lucene/Elasticsearch: crawl + index + search. Indexing takes minutes to hours.

**Twitter's approach:**
```
Tweet created → Kafka → Real-time indexer
  → Index tweet within 1-5 seconds in search
  → Elasticsearch for recent tweets (last 7 days) — fast search
  → Archive storage for older tweets (Hadoop) — slower, but searchable
```

**Why 7-day boundary:**
90%+ of tweet searches are for recent content. Elasticsearch serves recent with low latency. Older content is served from Hadoop at higher latency but rarely needed.

---

## Safety and Content Moderation at Scale

500M tweets/day cannot be human-reviewed. Twitter uses ML models:

```
Tweet creation pipeline:
  Write API → Safety check (ML classifiers)
    ├── Spam classifier (is this a bot-generated spam tweet?)
    ├── Sensitive content classifier (graphic violence, adult content)
    ├── Misinformation classifier (is this a known false claim?)
    └── Coordinated inauthentic behavior (is this part of an influence operation?)

Result:
  SAFE → allow, distribute normally
  SENSITIVE → allow, add content warning, filter from safe search
  VIOLATING → remove, notify user, potentially suspend account
```

**Scale of moderation:**
- Billions of tweets checked per day
- Each classifier adds ~5ms latency
- Run in parallel (can't add 50ms per classifier × 10 classifiers = 500ms)

---

## The Algorithm: What Gets Prioritized

Twitter (and X) have moved from pure reverse-chronological to algorithmic timelines.

**Signals for ranking:**
- Engagement probability: will this user like/retweet/reply to this tweet?
- Network affinity: how often does this user interact with this author?
- Topic affinity: does this match topics the user has engaged with?
- Recency: more recent tweets get a boost
- Author credibility: verified, high-engagement accounts get boost

**Why this creates controversy:**
Algorithmic amplification changes what people see. A tweet from a small account with high engagement can reach more people than a tweet from a large account with low engagement. This is intentional — but perceived as unfair.

---

## Key Architectural Decisions and Rationale

| Decision | Context | Rationale |
|---|---|---|
| Hybrid fanout | Celebrity problem | No single approach works for all account sizes |
| Redis ZSET for timelines | Timeline serving | O(log N) insert/delete, O(1) range queries |
| Store tweet IDs in timeline, not content | Memory efficiency | 37x smaller; content served from separate cache |
| Fanout filter: inactive users | Write amplification | Writing to 30-day inactive users wastes memory |
| Real-time search index | Search freshness | Tweets must be searchable in seconds, not hours |

---

## Lessons That Generalize

1. **Power-law distribution breaks naive implementations.** Most users have hundreds of followers; a few have hundreds of millions. Design for the entire distribution, not just the median.

2. **Different users need different strategies.** The same fanout strategy doesn't work for @KatyPerry and @RegularPerson. Segment your user base and apply different treatments.

3. **Storing IDs instead of objects is a common optimization.** Timelines, activity feeds, notification lists — store IDs and do a secondary lookup for content. This separates the feed index (small, fast) from the content store (large, cached).

4. **Filter inactive users from expensive computations.** Don't waste resources on users who won't see the result. Apply this pattern to: notifications, fanout, recommendation refreshes.

5. **Eventually consistent reads are fine for social data.** A user seeing a celebrity's tweet 500ms late is acceptable. A bank balance showing the wrong amount is not. Know your consistency requirements.

---

## Related Design Challenges

- [Twitter/X Timeline Challenge](../03-challenges/3.2.1-twitter-timeline/) — Build this from scratch
- [News Feed](../03-challenges/3.4.2-news-feed/) — Similar fanout problem
- [Instagram/Pinterest Feed](../03-challenges/3.5.4-instagram-pinterest-feed/) — Variant with media

## Related Components

- [Redis Deep Dive](../02-components/2.1-databases/2.1.11-redis-deep-dive.md)
- [Kafka Deep Dive](../02-components/2.3-messaging-streaming/2.3.2-kafka-deep-dive.md)
- [Data Partitioning and Sharding](../01-principles/1.1.8-data-partitioning-sharding.md)
- [Caching Deep Dive](../02-components/2.2-caching/2.2.1-caching-deep-dive.md)

# Netflix and the path from Play to the first frame

[← Previous — 3.7.10 Distributed Task Queue](../03-challenges/3.7.10-distributed-task-queue/README.md) · [Case studies](./README.md) · [Next — Uber →](./uber-dispatch.md)

Two households press Play on the same film. One starts instantly. The other waits, even though both saw the same catalog and both received a successful response from the playback service. Where would you look?

**The decision.** Netflix separates the services that decide what a device can play and where to fetch it from the infrastructure that sends the video. A playback request and a stream of video bytes have very different costs and failure modes.

## What Netflix published

In 2008, database corruption interrupted Netflix's ability to ship DVDs for three days. Its [cloud migration retrospective](https://about.netflix.com/en/news/completing-the-netflix-cloud-migration) describes the move away from vertically scaled dependencies, completed for its streaming service in January 2016. That history explains the move to distributed services. A separate decision shaped how the video itself travels.

Netflix's [Open Connect overview, pages 4–5](https://openconnect.netflix.com/Open-Connect-Overview.pdf) describes appliances deployed inside internet service providers (ISPs) and at interconnection sites. Netflix can place files near likely viewers ahead of peak demand. The cloud services use information from the appliances to decide where playback should start.

## Follow one playback request

```mermaid
sequenceDiagram
    participant D as Device
    participant P as Playback services
    participant S as Open Connect control plane
    participant A as Open Connect appliance
    A->>S: Report file inventory, network routes and health
    D->>P: Play a title
    P->>S: Find sources for the required files
    S-->>P: Return candidate appliance URLs
    P-->>D: Return playback information
    D->>A: Request media
    A-->>D: Deliver video bytes
```

The appliance reports inventory before the viewer presses Play. The last two arrows carry almost all the bytes. Scaling the playback API does little for a congested link between the device and the appliance.

Three questions determine whether an embedded appliance is useful for a request.

- **Can it serve this viewer?** The ISP advertises customer network prefixes to the appliance using BGP. A physically close box may be ineligible.
- **Does it have the file?** A title can have multiple encodings. A copy of one representation does little for a device requesting another.
- **Is it healthy?** Steering needs recent information. A previously suitable source can fail between selection and the first download.

The [Open Connect deployment guide](https://openconnect.netflix.com/deploymentguide.pdf) describes the fallback for content absent from an embedded appliance. The viewer can be directed to another Netflix site via peering or transit. This differs from a conventional pull-through cache where the local box fetches a missing object during the request.

## Work through a premiere

Assume 50,000 viewers on one ISP watch an on-demand release at an average of 5 Mb/s each. These are illustrative numbers.

| Quantity | Calculation | Result |
|---|---|---|
| Video delivered to viewers | 50,000 × 5 Mb/s | 250 Gb/s |
| Delivered inside the ISP at a 90% local byte share | 250 × 0.90 | 225 Gb/s |
| Carried over external links | 250 × 0.10 | 25 Gb/s |
| External traffic if the local share falls to 60% | 250 × 0.40 | 100 Gb/s |

An external connection sized for 40 Gb/s looks comfortable at first. A placement error can overload it without adding a single viewer. The calculation excludes protocol overhead and background fills. Measure the fraction of **bytes** served locally, since a short subtitle request and a long video transfer contribute very different loads.

Pre-positioning trades storage and off-peak transfer for less peak traffic. Popular releases reward accurate forecasts. Rare titles tie up scarce local disk for little savings. Compare expected peak bytes avoided against disk space and fill bandwidth before expanding the catalog at each site.

## Diagnose a slow start

Use the same title, device type and time window to compare affected and healthy networks. The following is a diagnostic exercise based on the published architecture.

| Observation | First check | Why it helps |
|---|---|---|
| No playback URLs arrive | Playback errors and time spent waiting for steering | The device has yet to reach a media server. |
| URLs arrive promptly, but first bytes are slow on one ISP | Selected appliance, route eligibility and link saturation | A regional average can hide one overloaded path. |
| Playback starts quickly and then stalls | Segment download time, buffer depth and selected bitrate | A player can start with a small buffer and then consume it faster than it refills. |
| Existing streams work while new starts fail | Dependencies used during session setup | An established stream may keep using previously obtained URLs for a while. |

A useful resilience test is to remove one appliance from selection in a controlled environment. Watch where its traffic moves, how much spare bandwidth remains and whether time to first frame changes. Stop the test if the alternate path begins to saturate. A healthy fallback endpoint can still have too little capacity.

## Interview drill

**Why would lowering the bitrate help one viewer but leave another stuck on the loading screen?**

A lower bitrate reduces the sustained throughput required once the device can fetch media. It cannot help a device that never obtained a valid playback URL. Ask which step completed last before proposing a fix.

## Practice in the handbook

Apply the [CDN design guide](../02-components/2.2-caching/2.2.4-cdn-deep-dive.md) to the [video streaming challenge](../03-challenges/3.4.8-video-streaming-system/). Use the [chaos engineering guide](../02-components/2.8-resilience-engineering/2.8.1-chaos-engineering-resilience.md) to choose a stop condition for an appliance failure.

---

[← Previous — 3.7.10 Distributed Task Queue](../03-challenges/3.7.10-distributed-task-queue/README.md) · [Case studies](./README.md) · [Next — Uber →](./uber-dispatch.md)

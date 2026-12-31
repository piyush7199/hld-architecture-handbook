# Uber and the cost of choosing the nearest driver

[← Previous — Netflix](./netflix-streaming.md) · [Case studies](./README.md) · [Next — Discord →](./discord-messaging.md)

A rider can see a car across the river. A second car is a little farther away, on the same side of the river. Which driver should get the offer? The answer can change again when a second rider requests a trip.

**The decision.** Geography narrows the search, travel time helps compare pairs, and batching lets the marketplace consider who else needs each driver. A separate operation records the result when an offer is accepted.

## What Uber published

Uber describes these parts of the problem in separate accounts. Together they explain the design constraints. They do not specify every stage of a single production request.

| Question | Published approach | Limit |
|---|---|---|
| Where are demand and supply concentrated? | Uber developed [H3](https://www.uber.com/us/en/blog/h3/) to group observations into hierarchical geographic cells for marketplace analysis, pricing and dispatch. | A cell boundary can separate two people on the same street. |
| How long would pickup take? | [DeepETA](https://www.uber.com/us/en/blog/deepeta-how-uber-predicts-arrival-times/) describes a route estimate based on map and traffic data, followed by a learned correction to the estimate. | Road conditions and the next driver action remain uncertain. |
| Which offers work well together? | Uber's [matching explainer](https://www.uber.com/us/en/marketplace/matching/) describes evaluating nearby requests together to reduce average wait. | Waiting to collect a batch also adds delay. |
| How do related records change together? | The [fulfillment platform account](https://www.uber.com/us/en/blog/fulfillment-platform-rearchitecture/) describes transactional updates in Spanner and durable work scheduled for after commit. | Sending a notification can still require a retry. |

## Work through two rides

Assume both riders want separate cars and both drivers would accept either trip. The table gives hypothetical pickup times in minutes.

| Rider | Driver A | Driver B |
|---|---:|---:|
| Maya | 2 | 3 |
| Sam | 3 | 12 |

If Maya requests first, immediately giving her A leaves Sam with B. Their total wait is 14 minutes. Offering B to Maya and A to Sam brings the total to 6 minutes. Maya waits one minute longer and Sam saves nine.

A five-second batch delay for each rider would bring the second plan's mean wait to 3 minutes 5 seconds, still well below the first plan's 7 minutes. In a quiet area with only one eligible driver, waiting those same five seconds may buy nothing.

The example minimizes total pickup time. In a real marketplace, eligibility, driver acceptance, cancellations and very long individual waits matter too. Compare the mean with the worst-served neighborhoods and the oldest outstanding requests.

## From nearby to assigned

The following design exercise connects the published ideas. The search strategy and state checks are illustrative.

1. **Keep location updates ordered.** Record a driver session and an increasing sequence number with the last position. Ignore late updates from an older session. A location update can move the map marker, but it cannot make a busy driver available again.
2. **Look beyond the pickup cell.** Include neighboring cells, filter stale positions and expand the search if too few drivers qualify. Small cells reduce candidates per lookup and increase the number of cells to examine.
3. **Build a short list of feasible pairs.** Estimate road travel times for credible candidates. Restricting the list saves routing work but can eliminate the best joint assignment. In the table above, keeping only each rider's closest driver drops B entirely.
4. **Issue offers with an expiry.** A proposal can become stale while the driver decides. Give it an ID and tie it to the versions of the trip and driver availability used to make the offer.
5. **Commit the assignment.** For this single-ride example, require one open trip and one available driver. Persist both changes and the notification work together.

## When acceptance races with expiration

```mermaid
sequenceDiagram
    participant A as Driver A
    participant F as Fulfillment
    participant DB as Transactional store
    participant B as Driver B
    F->>A: Offer 17 for trip T
    F->>DB: Expire 17 and advance trip version
    F->>B: Offer 18 for trip T
    B->>F: Accept 18
    F->>DB: Validate 18 and reserve B for T
    DB-->>F: Commit assignment and notification work
    A->>F: Delayed acceptance of 17
    F->>DB: Check current offer and trip version
    DB-->>F: Reject stale acceptance
```

The transaction decides the race. If A's valid acceptance committed first, an expiry worker would have to recheck the state and skip the new offer. If B repeats a successful acceptance after losing the response, return the recorded assignment.

Uber calls its mechanism for running committed follow-up actions **LATE**. The [fulfillment write-up](https://www.uber.com/us/en/blog/fulfillment-platform-rearchitecture/) describes workers reading actions and timers saved alongside the transaction. That closes the crash window between committing a trip and remembering to notify the rider. Consumers must still tolerate repeated delivery.

## What to measure

| Symptom | Separate these measurements |
|---|---|
| Nearby drivers rarely appear | Location age, cell coverage and eligibility rejection reasons |
| Pickup estimates look good but riders wait longer | Time collecting a batch, offer response time, reassignments and actual driving time |
| Two devices show different drivers | Committed assignment version, notification lag and stale events applied by a client |

## Interview drill

**Would a faster location index prevent two riders from getting the same driver?**

It shortens the search, but two requests can still observe the same available driver. The assignment operation must check current availability while committing the reservation. Test it with two simultaneous acceptances and a delayed expiry.

## Practice in the handbook

Use [data partitioning](../01-principles/1.8-data-partitioning-sharding.md) to design a lookup near a cell boundary. Then add a stale acceptance to the [ride matching challenge](../03-challenges/3.3.2-uber-ride-matching/) and trace it using [transactions and idempotency](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md).

---

[← Previous — Netflix](./netflix-streaming.md) · [Case studies](./README.md) · [Next — Discord →](./discord-messaging.md)

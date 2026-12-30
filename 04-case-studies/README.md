# System design case studies

Pick a question you find difficult. Sketch the answer before opening the case, then compare your reasoning with the published evidence. Each chapter distinguishes what the company documented from the numbers and scenarios used for practice.

## Choose a case

| Case | Question to answer | Try the related design |
|---|---|---|
| [Netflix](./netflix-streaming.md) | Why can a successful playback request still leave the viewer waiting? | [Video streaming](../03-challenges/3.4.8-video-streaming-system/) |
| [Uber](./uber-dispatch.md) | When can choosing a slower pickup for one rider reduce the wait for everyone? | [Ride matching](../03-challenges/3.3.2-uber-ride-matching/) |
| [Discord](./discord-messaging.md) | Why can one announcement slow down unrelated channels? | [Live chat](../03-challenges/3.3.1-live-chat-system/) |
| [Cloudflare](./cloudflare-cdn.md) | Why might rerouting fail to restore service during an edge outage? | [Global rate limiting](../03-challenges/3.2.4-global-rate-limiter/) |
| [Twitter](./twitter-timeline.md) | When should the system prepare a post for followers, and when should it fetch the post on demand? | [Home timeline](../03-challenges/3.2.1-twitter-timeline/) |
| [Stripe](./stripe-payments.md) | What can a merchant safely repeat after a payment response goes missing? | [Checkout](../03-challenges/3.7.5-ecommerce-checkout/) |

## Compare two designs

**Netflix and Cloudflare — what happens on a miss?** Netflix can steer a player to an appliance that already holds a requested file. A lower-tier Cloudflare cache can ask an upper tier for an object. Draw the paths and mark which links carry additional bytes when demand shifts.

**Discord and Twitter — where does repeated work accumulate?** Many Discord readers can share one pending lookup for a message. One Twitter post can trigger millions of inbox updates. Predict what happens to each design if every reader requests different data.

**Uber and Stripe — who owns the final decision?** A stale driver acceptance and a lost payment response both leave a client uncertain. Identify the authoritative record, the safe retry and the side effect that might already have happened.

## Use a case in an interview

1. Explain the constraint in one sentence and name the source or time period.
2. Trace the operation that matters to the user. Pick a point where a response could be lost.
3. Change one assumption in the worked example. Explain whether the same design still makes sense.
4. Name one measurement that could disprove your recommendation.

For a timed practice session, use the [interview playbook](../01-principles/1.2.7-hld-interview-playbook.md). For a longer review, continue with the [staff engineer track](../00-learning-paths/staff-engineer-track.md).

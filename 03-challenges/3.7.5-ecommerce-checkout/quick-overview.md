# Quick Overview: E-Commerce Checkout System

## Interview drill

**How do 100,000 attempts compete for 1,000 items?**

Bound admission, then conditionally reserve against durable inventory. Without cancellations, no more than 1,000 one-unit orders can succeed.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

A checkout saga reserves stock, charges the customer and confirms the order. Each service commits locally. A recovery worker completes or compensates interrupted steps.

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Orders/day | 10M = ~116/sec average |
| Flash sale peak | 100,000 concurrent checkouts |
| Initial response | < 3 seconds |
| Oversell tolerance | Zero (strong consistency) |
| Idempotency | Required (prevent double charges) |

---

## Checkout Saga Steps

1. Save the validated quote under a customer-scoped checkout key. Reject different inputs on replay.
2. Reserve all lines in one inventory transaction. During flash sales, throttle contenders before the conditional stock update.
3. Protect the holds against expiry and persist one attempt ID before calling the provider.
4. On capture, convert stock to sold and confirm the order with an outbox event. Fulfillment deduplicates that event.

## Failure Handling

| Case | Response |
|---|---|
| Abandoned checkout | Release only unprotected holds after 15 minutes. |
| Definitive decline | Release the reservation once. |
| Unknown payment result | Return pending and reconcile the original attempt. |
| Captured but interrupted | Resume confirmation or reconcile a compensating refund. |

**Sanity check.** For every SKU, available + reserved + sold must equal total units. Test by racing a payment callback against the expiry worker.

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Design Decisions](./this-over-that.md)** — Saga vs 2PC, inventory locking
- **[Flash Sale Challenge](../3.3.3-flash-sale/)** — Related challenge
- **[Distributed Transactions](../../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md)** — Saga and 2PC deep dive

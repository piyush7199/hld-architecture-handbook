# 3.7.5 Design an E-Commerce Checkout System

[← Previous — 3.7.4 Search Engine](../3.7.4-search-engine/README.md) · [Challenges](../README.md) · [Next — 3.7.6 Log Aggregation →](../3.7.6-log-aggregation/README.md)

> 📚 **Note on Implementation Details**
> The guide covers the architecture and trade-offs. The pseudocode shows how the design handles individual operations.

## 📊 Visual Diagrams & Resources

- [Quick overview](./quick-overview.md) for interview practice
- [High-level design diagrams](./hld-diagram.md) for component boundaries and data flow
- [Sequence diagrams](./sequence-diagrams.md) for request and failure paths
- [Design decisions](./this-over-that.md) for alternatives and trade-offs
- [Pseudocode](./pseudocode.md) for implementation details

---

## 1. Problem Statement

Design an e-commerce checkout system that handles the full purchase flow: cart management, inventory reservation, payment processing, order confirmation, and fulfillment notification. The system must handle high concurrency (flash sales), ensure consistency (never oversell), and be fault-tolerant.

### Design review

**What must hold** — One checkout intent can consume stock and settle payment only once.

**Trace one operation.** Reserve against available units, record the payment attempt and confirm only after resolving its outcome. Emit fulfillment through an outbox.

**Trade-off.** A durable reservation adds contention but prevents overselling. Redis can reduce excess contenders before they reach the authority.

| Failure to simulate | Evidence of recovery |
|---|---|
| Lose the payment response while the hold is near expiry. | Reconcile the original charge before releasing stock. Check one final order, one financial effect and conserved units. |

Related component — [Distributed Transactions and Idempotency](../../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Cart: add/remove items, persistent across sessions
- Inventory check: verify items are in stock before checkout
- Payment: integrate with payment gateway (Stripe, PayPal)
- Confirm an order only after payment and inventory conversion succeed
- Order confirmation: email/notification after success
- Failure handling: definitive decline → release inventory reservation
- Flash sale support: 100,000 users trying to buy 1,000 items simultaneously

### Non-Functional Requirements
- **Scale:** 10M orders/day = ~116 orders/second average
- **Peak:** Flash sale — 100,000 concurrent checkout attempts
- **Latency:** < 3 seconds for the initial response, which may show pending payment
- **Consistency:** Never oversell inventory (strong consistency for stock)
- **Idempotency:** Network retries must not create duplicate orders

### Capacity Estimation

```
Orders: 10M/day = ~116/sec average, 10,000/sec peak during flash sale
At two items per order, reserving and selling each takes ~464 stock updates/sec on average before cancellations

Cart data:
  10M active users × 5 items = 50M cart items
  At 500 bytes/item = 25GB (fits in Redis cluster)

Order data:
  10M × 500 bytes = 5GB/day
  With 7-year retention: ~12.8 TB before indexes and replication
```

---

## 3. High-Level Architecture

```
User → API gateway → Cart service → Redis
                   → Order service → Orders and outbox
                          │       ↘ Payment provider
                          └────────→ Inventory service → Stock and holds
Outbox publisher → Kafka → Fulfillment, notification and analytics
```

The order service coordinates the saga. Each service owns its database. A worker resumes unfinished operations from persisted state after a crash.

---

## 4. Data Model

```sql
-- Cart (Redis: user_id → list of cart items)
-- Key: cart:{user_id} → HASH {item_id → {quantity, price, ...}}

CREATE TABLE orders (
  order_id        UUID PRIMARY KEY,
  user_id         UUID NOT NULL,
  status          VARCHAR(32) NOT NULL,  -- PENDING, CONFIRMED, FAILED, CANCELLED
  total_amount    BIGINT NOT NULL,       -- in cents
  currency        CHAR(3) NOT NULL,
  payment_id      VARCHAR(256),          -- Stripe charge ID
  idempotency_key VARCHAR(256) NOT NULL,
  request_hash    TEXT NOT NULL,
  UNIQUE (user_id, idempotency_key),
  created_at      TIMESTAMP NOT NULL,
  updated_at      TIMESTAMP NOT NULL
);

CREATE TABLE order_items (
  item_id     UUID PRIMARY KEY,
  order_id    UUID NOT NULL REFERENCES orders(order_id),
  product_id  UUID NOT NULL,
  quantity    INT NOT NULL CHECK (quantity > 0),
  unit_price  BIGINT NOT NULL
);
CREATE INDEX items_by_order ON order_items (order_id);

CREATE TABLE inventory (
  product_id      UUID PRIMARY KEY,
  quantity_total  INT NOT NULL,
  quantity_reserved INT NOT NULL DEFAULT 0,  -- temporarily reserved during checkout
  quantity_sold   INT NOT NULL DEFAULT 0,
  updated_at      TIMESTAMP NOT NULL
);

CREATE TABLE inventory_reservations (
  reservation_id UUID PRIMARY KEY,
  order_id       UUID NOT NULL,
  product_id     UUID NOT NULL,
  quantity       INT NOT NULL CHECK (quantity > 0),
  UNIQUE (order_id, product_id),
  payment_attempt UUID,
  status         VARCHAR(32) NOT NULL,  -- HELD, PROTECTED, SOLD, RELEASED
  expires_at     TIMESTAMP NOT NULL,  -- only HELD rows may expire
  created_at     TIMESTAMP NOT NULL
);
```

---

## 5. Checkout Flow

1. Reprice the cart on the server. Store an immutable quote and create the order under the customer's idempotency key. A retry with the same inputs returns the current status. A changed cart requires a new key.
2. Merge duplicate product lines. In one inventory transaction, lock the order's reservation group, return existing holds on replay, then reserve all products in stable ID order. Require positive quantities. Run this PostgreSQL statement per line, with `$1` as units and `$2` as product ID.

```sql
UPDATE inventory
SET quantity_reserved = quantity_reserved + $1, updated_at = CURRENT_TIMESTAMP
WHERE product_id = $2 AND $1 > 0
  AND quantity_total - quantity_sold - quantity_reserved >= $1
RETURNING product_id;
```

If any line returns no row, roll back the entire group. Otherwise write the holds before committing. During a sale, bound the queue of contenders per product. A cached count can help shed load, but the conditional write decides who gets stock.

### Payment and confirmation

Before the 15-minute hold expires, atomically move the group from HELD to PROTECTED with a stable payment attempt ID. Record that ID on the order before charging. Never hold a database lock across the provider call.

On verified capture, convert reserved units to sold exactly once. Commit confirmation and a unique fulfillment event together in the order database. The publisher can retry and consumers deduplicate by event ID.

## 6. Failure Handling

| Observation | Safe action |
|---|---|
| The expiry sweep races with payment | Lock the group and check state and deadline again. Only HELD stock can expire. A failed protection step prevents the charge. |
| The provider times out | Show pending. Reconcile the same attempt with a lookup or authenticated callback. Keep stock protected while the outcome is unknown. |
| The provider definitively declines | Release the group once, then mark the order failed. |
| Capture succeeds but confirmation fails | Resume from the saved decision. If completion becomes impossible, track a void or refund through resolution and reconcile stock. |
| Fulfillment is delivered twice | Persist the event ID alongside the shipment request. Return the recorded result on replay. |

## 7. Design Trade-offs

A saga makes intermediate states visible and requires recovery workers. It works with a payment provider outside the inventory transaction. A longer hold gives customers more time to pay and ties up more units. Tune it using abandonment and expiration rates.

## 8. Verification

Run 100,000 concurrent one-unit attempts against 1,000 units. Drop selected charge responses and replay callbacks. Check that available, reserved and sold units sum to 1,000 and none becomes negative. Compare provider captures with order totals and alert on the oldest unresolved protected hold.

---

[← Previous — 3.7.4 Search Engine](../3.7.4-search-engine/README.md) · [Challenges](../README.md) · [Next — 3.7.6 Log Aggregation →](../3.7.6-log-aggregation/README.md)

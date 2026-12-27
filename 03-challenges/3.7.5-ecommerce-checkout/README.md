# 3.7.5 Design an E-Commerce Checkout System

> 📚 **Note:** For detailed algorithm implementations, see **[pseudocode.md](./pseudocode.md)**.

## Visual Diagrams & Resources

- **[High-Level Design Diagrams](./hld-diagram.md)** - System architecture, payment flow, inventory lock
- **[Sequence Diagrams](./sequence-diagrams.md)** - Checkout, payment, inventory flows
- **[Design Decisions](./this-over-that.md)** - Saga vs 2PC, inventory locking strategies
- **[Pseudocode](./pseudocode.md)** - Saga pattern, optimistic locking, idempotency

---

## 1. Problem Statement

Design an e-commerce checkout system that handles the full purchase flow: cart management, inventory reservation, payment processing, order confirmation, and fulfillment notification. The system must handle high concurrency (flash sales), ensure consistency (never oversell), and be fault-tolerant.

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Cart: add/remove items, persistent across sessions
- Inventory check: verify items are in stock before checkout
- Payment: integrate with payment gateway (Stripe, PayPal)
- Order placement: atomic — payment + inventory must both succeed
- Order confirmation: email/notification after success
- Failure handling: payment fails → release inventory reservation
- Flash sale support: 100,000 users trying to buy 1,000 items simultaneously

### Non-Functional Requirements
- **Scale:** 10M orders/day = ~116 orders/second average
- **Peak:** Flash sale — 100,000 concurrent checkout attempts
- **Latency:** < 3 seconds for checkout completion (perceived response)
- **Consistency:** Never oversell inventory (strong consistency for stock)
- **Idempotency:** Network retries must not create duplicate orders

### Capacity Estimation

```
Orders: 10M/day = ~116/sec average, 10,000/sec peak during flash sale
Inventory updates: 1 per order item = ~116 writes/sec average

Cart data:
  10M active users × 5 items = 50M cart items
  At 500 bytes/item = 25GB (fits in Redis cluster)

Order data:
  10M × 500 bytes = 5GB/day
  With 7-year retention: ~12TB
```

---

## 3. High-Level Architecture

```
User browser/app
       │
  ┌────▼────────────────────────────────────────────┐
  │  API Gateway                                      │
  └────┬────────────────────────────────────────────┘
       │
  ┌────▼──────┐  ┌────────────────┐  ┌────────────────┐
  │Cart Service│  │Order Service   │  │Inventory Service│
  │(Redis)     │  │(PostgreSQL)    │  │(PostgreSQL+Redis)│
  └────────────┘  └────────────────┘  └────────────────┘
                         │
              ┌──────────▼──────────┐
              │  Payment Gateway    │
              │  (Stripe / PayPal)  │
              └──────────┬──────────┘
                         │
              ┌──────────▼──────────┐
              │  Kafka (async)      │
              │  - order.created    │
              │  - order.fulfilled  │
              └──────────┬──────────┘
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
  Notification      Fulfillment      Analytics
  Service           Service          Service
```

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
  idempotency_key VARCHAR(256) UNIQUE NOT NULL,  -- prevents duplicate orders
  created_at      TIMESTAMP NOT NULL,
  updated_at      TIMESTAMP NOT NULL
);

CREATE TABLE order_items (
  item_id     UUID PRIMARY KEY,
  order_id    UUID NOT NULL REFERENCES orders(order_id),
  product_id  UUID NOT NULL,
  quantity    INT NOT NULL,
  unit_price  BIGINT NOT NULL,
  INDEX (order_id)
);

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
  quantity       INT NOT NULL,
  status         VARCHAR(32),  -- RESERVED, CONFIRMED, RELEASED
  expires_at     TIMESTAMP NOT NULL,  -- reservation auto-expires if not confirmed
  created_at     TIMESTAMP NOT NULL
);
```

---

## 5. Checkout Flow (Saga Pattern)

Checkout spans multiple services (inventory, payment). Cannot use a single database transaction across services. Use the Saga pattern:

```
Step 1: Validate cart (prices still current, items in catalog)
Step 2: Reserve inventory (soft lock — decrement available)
Step 3: Charge payment (call payment gateway)
Step 4: Confirm order (mark CONFIRMED)
Step 5: Release inventory reservation → convert to sold
Step 6: Notify (email, push notification async)

Compensation (if any step fails):
  Payment fails → release inventory reservation → mark order FAILED
  Notification fails → retry (not critical path)
```

**Why Saga over 2PC (Two-Phase Commit)?**
2PC requires all participants to be in a distributed transaction simultaneously. With an external payment gateway (Stripe), you cannot include them in a 2PC. Saga handles this by using compensating transactions — if payment fails, run a compensation that undoes the inventory reservation.

### Inventory Reservation Strategy

**Optimistic approach (high throughput, some conflict):**
```sql
-- "Reserve" inventory atomically
UPDATE inventory
SET quantity_reserved = quantity_reserved + ?
WHERE product_id = ?
  AND (quantity_total - quantity_sold - quantity_reserved - ?) >= 0
-- If 0 rows updated: out of stock, fail checkout
```

**Flash sale with Redis:**
```
DECR inventory:{product_id}:available
-- If result < 0: oversold! INCR to rollback, return out-of-stock
-- If result >= 0: reservation successful
```
Redis DECR is atomic. Much faster than DB UPDATE for flash sale patterns.

---

## 6. Idempotency

**Problem:** User clicks "Buy" twice (network lag). Two order creation requests arrive.

**Solution:**
1. Frontend generates UUID before first click
2. Sends UUID as `Idempotency-Key` header
3. Backend: `INSERT INTO orders WHERE idempotency_key = ? ON CONFLICT DO NOTHING`
4. If conflict: return existing order (don't process twice)

---

## 7. Why This Over That?

**Why Saga over 2PC?**
Payment gateways don't support 2PC. External APIs can't participate in your distributed transaction. Saga with compensating transactions is the only practical option.

**Why Redis for inventory during flash sales?**
PostgreSQL handles 10K concurrent UPDATE operations, but p99 latency spikes under flash sale load. Redis DECR is atomic and handles 1M ops/second. Use Redis as the fast counter, sync to PostgreSQL asynchronously.

**Why not hold inventory reservation forever?**
Reservations that never confirm (user abandons cart after clicking buy) would permanently reduce available inventory. Set 15-minute TTL on reservations. If order not confirmed in 15 minutes: auto-release, item goes back to available.

---

## 8. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Distributed transaction | Saga with compensation | Complexity vs. 2PC impossibility with external APIs |
| Inventory lock | Redis DECR for flash sales | Speed vs. slight inconsistency risk |
| Payment retry | Idempotency keys | Added complexity vs. duplicate charges |
| Reservation TTL | 15 minutes | Auto-release vs. user frustration if too short |

---

## 9. Real-World Examples

**Amazon:** Overselling is handled by holding inventory in a distributed in-memory store; order confirmed only when warehouse confirms pick. 2-stage: soft reserve then hard commit.

**Alibaba Taobao (Singles' Day):** Redis for inventory counter with Lua scripting to atomically decrement. Database updated asynchronously. Handles millions of orders per hour.

**Shopify:** Saga-like pattern, optimistic concurrency for inventory. Database-level serializable transactions within each service, compensating transactions across services.

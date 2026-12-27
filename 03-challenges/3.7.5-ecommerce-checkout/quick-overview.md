# Quick Overview: E-Commerce Checkout System

## Core Concept

Checkout spans multiple services (cart, inventory, payment, order, notifications). No single ACID transaction covers all — use the **Saga pattern** with compensating transactions. The hardest problem: atomic inventory deduction + payment.

**Key insight:** If payment succeeds but inventory reservation fails, charge the customer but can't ship → catastrophic. The saga ensures both succeed or both roll back.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Orders/day | 10M = ~116/sec average |
| Flash sale peak | 100,000 concurrent checkouts |
| Checkout latency | < 3 seconds |
| Oversell tolerance | Zero (strong consistency) |
| Idempotency | Required (prevent double charges) |

---

## Checkout Saga Steps

```
1. VALIDATE: Prices current, items in catalog
2. RESERVE INVENTORY: Soft lock (quantity_reserved += N)
3. CHARGE PAYMENT: Call Stripe/PayPal
4. CONFIRM ORDER: Mark CONFIRMED, convert reservation → sold
5. NOTIFY: Email/push (async, failures don't block)

Compensation (rollback if anything fails after step 2):
  RELEASE INVENTORY: quantity_reserved -= N
  VOID PAYMENT: (if payment succeeded but fulfillment failed)
  MARK ORDER FAILED: status = FAILED
```

---

## Inventory Strategies

**Standard load (< 1000 req/sec):** PostgreSQL UPDATE with optimistic locking:
```sql
UPDATE inventory SET quantity_reserved = quantity_reserved + ?
WHERE product_id = ? 
  AND (quantity_total - quantity_sold - quantity_reserved) >= ?
-- 0 rows updated = out of stock
```

**Flash sale (100K req/sec):** Redis atomic DECR:
```
DECRBY inventory:available:{product_id} {quantity}
IF result < 0: INCRBY (rollback), return OUT_OF_STOCK
IF result >= 0: reservation successful
Sync to DB asynchronously
```

**Why Redis for flash sales:** PostgreSQL at 100K concurrent UPDATEs → lock contention, latency spikes. Redis DECRBY is O(1) atomic, handles 1M ops/second.

---

## Idempotency Pattern

```
1. Client generates UUID before first click
2. Client sends UUID as Idempotency-Key header with every request
3. Server: INSERT INTO orders (..., idempotency_key) ON CONFLICT DO NOTHING
4. If conflict (key seen before): return existing order response
5. If no conflict: process new order
```

**Why:** Network failures cause retries. Without idempotency → double charges. Idempotency key makes retries safe.

---

## Reservation TTL

If user abandons cart after clicking "Buy" (inventory already reserved):
- Reservation TTL = 15 minutes
- Background job: release expired reservations, return to available inventory
- User experience: "Your reservation expires in 14:30" countdown timer

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ 2PC across payment gateway | External APIs don't support 2PC | Saga with compensating transactions |
| ❌ No idempotency | Double charges on network retry | Generate UUID before first attempt |
| ❌ Infinite inventory reservation | Abandoned carts permanently lock inventory | 15-minute TTL, auto-release |
| ❌ DB for flash sale inventory | Contention at 100K concurrent updates | Redis DECRBY for flash sale counter |
| ❌ Synchronous notification | Email failure blocks checkout | Async via Kafka |
| ❌ No compensation | Payment succeeds, inventory fails → charged but can't ship | Always define and test compensation steps |

---

## Key Numbers

| Metric | Value |
|---|---|
| Reservation TTL | 15 minutes |
| Payment timeout | 5 seconds |
| Order retry window | 24 hours |
| Idempotency key TTL | 24 hours |
| Redis inventory counter error rate | <0.001% (Redis Cluster) |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[Design Decisions](./this-over-that.md)** — Saga vs 2PC, inventory locking
- **[Flash Sale Challenge](../3.3.3-flash-sale/)** — Related challenge
- **[Distributed Transactions](../../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md)** — Saga and 2PC deep dive

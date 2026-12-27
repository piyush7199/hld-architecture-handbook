# Stripe: Payment Processing with 99.999% Consistency

> **Core lesson:** Financial systems have a unique requirement: they must be both highly available AND perfectly consistent. Unlike most distributed systems where you can trade one for the other, payments cannot lose a transaction or double-charge a customer. Stripe's architecture is a blueprint for consistency-critical systems.

---

## Context and Scale

| Metric | Value |
|---|---|
| Payment volume | $1+ trillion processed annually |
| API requests | Billions per day |
| Availability SLA | 99.999% (5 minutes downtime/year) |
| Uptime concern | A 1-hour outage = ~$100M+ in blocked payments |
| Businesses using Stripe | 3M+ |
| Countries | 46+ countries |

Stripe is the payments infrastructure layer for millions of businesses. When Stripe is down, those businesses can't take money. When Stripe loses a transaction, a business may not deliver a product it got paid for — or charges a customer twice.

**The core constraint:** Money cannot disappear, appear twice, or be in an indeterminate state.

---

## Idempotency: The Foundation

### The Problem

Network calls fail. Clients retry. Without protection, a retry means two charges.

```
Client sends charge request
  → Stripe processes payment
  → Stripe sends response
  → Network drops response
Client doesn't know if charge succeeded
Client retries
  → Stripe charges customer again (double charge)
```

### Idempotency Keys

Every mutating API call must include an `Idempotency-Key` header.

```
POST /v1/charges
Idempotency-Key: 7f9e1234-5678-90ab-cdef-1234567890ab
Body: {
  "amount": 10000,
  "currency": "usd",
  "source": "tok_visa"
}
```

**Server behavior:**
```
First call with key 7f9e...:
  → Process charge
  → Store result: idempotency_key → {charge_id, status, response} with 24hr TTL
  → Return 201 Created with charge details

Retry with same key 7f9e...:
  → Check: have I seen this key before? YES
  → Return same 201 response (from stored result)
  → DO NOT process another charge

Different key:
  → New charge, process normally
```

**Implementation:**
```sql
CREATE TABLE idempotency_keys (
  key VARCHAR(255) PRIMARY KEY,
  request_params TEXT,  -- store params to detect conflicting retries
  response_code INT,
  response_body TEXT,
  created_at TIMESTAMP,
  expires_at TIMESTAMP
);

-- Check before processing:
INSERT INTO idempotency_keys (key, request_params, ...)
VALUES (?, ?, ...)
ON CONFLICT (key) DO NOTHING;

-- If 0 rows inserted: key already exists, return stored response
-- If 1 row inserted: first time, proceed with payment
```

**What if same key but different params?**
```
Call 1: key=abc, amount=100
Call 2: key=abc, amount=200

Stripe returns: 400 Bad Request
"Idempotency key reused with different request parameters"
```
This prevents a class of bugs where clients accidentally reuse keys.

---

## The Payments State Machine

A charge is not a single atomic operation. It's a state machine:

```
CREATED
   ↓
PENDING (card network authorization in-flight)
   ↓
AUTHORIZED (card network approved)
   ↓
CAPTURED (money moved to Stripe)
   ↓
SUCCEEDED
         OR
   ↓
FAILED (card declined, insufficient funds, fraud)
         OR
   ↓
DISPUTED (customer filed chargeback)
   ↓
REFUNDED (fully or partially refunded)
```

**Why event sourcing:**
Each state transition is an event in an immutable log:
```
charge_created: {charge_id, amount, card, timestamp}
charge_authorized: {charge_id, auth_code, timestamp}
charge_captured: {charge_id, capture_id, timestamp}
charge_succeeded: {charge_id, timestamp}
```

**Benefits:**
- Complete audit trail for every payment (required for financial compliance)
- Dispute resolution: "here's exactly what happened at every step"
- Debugging: replay events to understand any charge state
- Multiple consumers: notifications service, accounting service, risk service all consume the same event stream

---

## Database: PostgreSQL

Stripe uses PostgreSQL extensively. Financial transactions require ACID guarantees.

**Why PostgreSQL over distributed databases:**

| Property | PostgreSQL | Cassandra | DynamoDB |
|---|---|---|---|
| ACID transactions | Yes | No (eventual consistency) | Limited |
| Complex queries | Yes | Limited | Limited |
| Joins | Yes | No | No |
| Serializable isolation | Yes | No | No |

For financial data, serializability is non-negotiable. Two concurrent requests to debit the same account must see a consistent state.

**Horizontal scaling via sharding:**
PostgreSQL doesn't scale writes horizontally out of the box. Stripe shards by customer:
```
Customer A's data → Shard 7
Customer B's data → Shard 3
Customer C's data → Shard 7
```

Most queries are within one customer (charge history, subscription management) → no cross-shard queries needed.

**Stripe's approach to sharding:**
Stripe built Vitess (now open source) — a horizontal sharding layer for MySQL. Similar concepts apply: shard by account, avoid cross-shard transactions by design.

---

## The Two-Phase Charge Process

A charge to a card involves two separate network calls to card networks (Visa, Mastercard):

**Authorization:** "Is this card valid, does the user have funds?"
```
Stripe → Visa → Issuing bank: "Authorize $100 for charge ID xyz"
Issuing bank → Visa → Stripe: "Authorized, auth code 12345"
```
Money is not moved. A hold is placed on the user's account.

**Capture:** "Actually move the money."
```
Stripe → Visa → Issuing bank: "Capture $100 for auth code 12345"
Funds move from user's bank → Visa → Stripe → merchant's bank
```

**Why separate:**
- E-commerce: authorize at checkout, capture when item ships
- Hotels: authorize at check-in, capture at check-out (actual charges may differ)
- Marketplaces: authorize from buyer, capture only after seller delivers

**Failure handling:**
Auth succeeds, capture fails (network error):
```
Idempotency key ensures capture retry doesn't double-capture.
If auth expires before capture (7-10 days): void auth, re-authorize.
```

---

## Radar: ML-Based Fraud Detection

Every charge goes through Radar, Stripe's real-time fraud detection:

```
Charge request
  ↓
Feature extraction (< 50ms):
  - Card usage patterns (velocity: how many charges in last hour)
  - Device fingerprint (browser, IP, location)
  - Merchant category and amount (is $10K at a gas station normal?)
  - Network signals (IP reputation, proxy detection)
  - Cardholder behavior (how long on checkout page)

ML model inference:
  → fraud_score: 0.0 (safe) to 1.0 (likely fraud)
  
Decision:
  score < 0.3:  allow
  score 0.3-0.7: 3D Secure challenge (require card auth)
  score > 0.7:  block
```

**Why this is architecturally complex:**
- Fraud detection must run before the charge is authorized (< 100ms latency budget)
- Fraud patterns evolve daily (models must be updated continuously)
- False positives cost merchants money (legitimate charges blocked)
- False negatives cost everyone (fraud succeeds)

**Shared network effect:**
Stripe sees fraud patterns across all 3M merchants. A fraudulent card used at one Stripe merchant is blocked at all others within minutes. This network intelligence is a competitive advantage.

---

## Webhooks: Reliable Async Notifications

When a charge succeeds, is disputed, or refunded, Stripe notifies merchants via webhooks (HTTP POST to the merchant's server).

**The reliability challenge:**
Merchant servers go down, return 5xx, have bugs. Webhook delivery must handle all these cases.

**Stripe's webhook architecture:**
```
Payment event → Kafka
                  ↓
           Webhook delivery worker
             1. POST to merchant URL
             2. Wait for 200 response
             3. If failure: schedule retry with exponential backoff
                1st retry: 1 minute
                2nd retry: 5 minutes
                3rd retry: 30 minutes
                ...up to 72 hours
                After 72 hours: give up, mark as failed

Idempotency for webhooks:
  Every webhook has a unique ID.
  Merchants must deduplicate by event ID.
  "If you see event_id=evt_123 twice, only process it once."
```

**Why not guaranteed delivery:**
Truly guaranteed delivery requires the merchant's system to be always-available. Stripe can't control that. The commitment is best-effort with high retry rate. Merchants are responsible for idempotent webhook handlers.

---

## Multi-Region Architecture

Stripe processes payments globally. A US data center outage cannot stop EU payments.

**Stripe's approach:**
```
Regions: US, EU, Asia-Pacific
  
  Primary: US (most traffic)
  Secondary: EU (EU payment regulations require EU data residency)
  
  Cross-region:
    Read replicas: all regions can read from primary
    Write traffic: routes to nearest region that can serve the request
    
  EU regulatory data:
    EU customer data MUST stay in EU (GDPR)
    EU region is fully independent for EU customer data
```

**Active-active complexity:**
Fully active-active payment processing across regions requires cross-region consensus for some operations (global rate limiting, fraud signals). Stripe uses eventual consistency for non-critical cross-region data and strong consistency for critical financial data.

---

## Developer Experience as a System Design Choice

Stripe's API is widely considered the best developer API ever built. This is not an accident — it's a design decision that shapes the entire architecture.

**Key design principles:**
- **Predictable naming:** every resource follows the same pattern (create/retrieve/update/list)
- **Useful error messages:** `"Your card was declined. Contact your card issuer."` not `"ERR_002"`
- **Test mode:** full Stripe environment with test card numbers, no real money moved
- **Idempotency keys required:** forces good practices, reduces double-charge incidents
- **Versioned API:** your code works forever, even as Stripe adds features
- **Detailed logs:** every API call logged in Stripe dashboard

**Why this matters for architecture:**
Good developer experience is enforced at the API layer, which means the architecture must support it. Test mode requires a completely isolated environment that mirrors production exactly. API versioning requires the backend to maintain multiple API versions simultaneously.

---

## Key Architectural Decisions and Rationale

| Decision | Context | Rationale |
|---|---|---|
| Idempotency keys as first-class | Payments must not duplicate | Network failures and retries are inevitable |
| Event sourcing for charge states | Financial audit requirements | Complete, immutable history of every state change |
| PostgreSQL over NoSQL | ACID required | Financial transactions cannot use eventual consistency |
| Shard by customer | Scale PostgreSQL | Customer data locality avoids cross-shard transactions |
| Two-phase auth+capture | Card network semantics | Matches how card networks actually work; enables delayed capture |
| Webhook retry with backoff | Merchant servers are unreliable | Best-effort delivery with retry is better than drop-on-failure |

---

## Lessons That Generalize

1. **Idempotency keys are non-optional for payment APIs.** Any API that can be retried and has side effects must support idempotency keys.

2. **Event sourcing is worth it for state machines with audit requirements.** Charges, orders, reservations — systems where "what happened and when" matters more than "what is the current state."

3. **Consistency requirements drive storage choice.** If your data absolutely cannot be inconsistent (money, inventory, seat reservations), you must use ACID-compliant storage, not eventually consistent systems.

4. **Network effects compound over time.** Stripe's fraud detection improves with every merchant on the platform. Building data network effects into your system design creates compounding advantages.

5. **Developer experience is a product decision, not an aesthetic one.** APIs that are hard to use get used wrong, causing production incidents. Time spent on DX reduces incidents.

---

## Related Design Challenges

- [Payment Gateway](../03-challenges/3.5.1-payment-gateway/) — Build Stripe from scratch
- [Flash Sale](../03-challenges/3.3.3-flash-sale/) — Similar atomic inventory decrement patterns

## Related Components

- [Idempotency](../01-principles/1.1.7-idempotency.md)
- [Distributed Transactions](../02-components/2.3-messaging-streaming/2.3.4-distributed-transactions-and-idempotency.md)
- [Event Sourcing](../02-components/2.3-messaging-streaming/2.3.9-event-sourcing-deep-dive.md)
- [PostgreSQL Deep Dive](../02-components/2.1-databases/2.1.7-postgresql-deep-dive.md)

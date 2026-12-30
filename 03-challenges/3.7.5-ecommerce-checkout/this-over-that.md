# Design decisions — E-Commerce Checkout System

## Table of Contents

1. [Reservation authority](#reservation-authority)
2. [Workflow coordination](#workflow-coordination)
3. [Cart pricing](#cart-pricing)
4. [Expiry policy](#expiry-policy)
5. [Outbox publication](#outbox-publication)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Reservation authority

Use conditional writes over durable inventory. Store the matching hold in the same transaction.

**Alternative.** An in-memory admission counter can reject excess load early but lost counter updates must not mint stock.

**Decision test.** Race 100,000 attempts for 1,000 units and reconcile free, held and sold counts.

---

## Workflow coordination

Persist a saga step before every external effect. Compensation is an explicit business action, such as releasing a hold or refunding a settled charge.

**Alternative.** A single local transaction works if all affected records share a database. A third-party processor usually cannot join it.

**Decision test.** Terminate the coordinator after each remote success and check that the same operation ID resumes.

---

## Cart pricing

Freeze an accepted quote with currency, tax and quantities and revalidate its expiry at checkout.

**Alternative.** Calculating from current catalog prices at each retry can change what the buyer agreed to pay.

**Decision test.** Change the catalog between two identical submissions. Verify the original amount or an explicit requote.

---

## Expiry policy

Give ordinary holds a deadline and move initiated payments into a separate reconciliation state.

**Alternative.** A blanket timer can release an already charged purchase. Permanent holds strand stock after abandonment.

**Decision test.** Compare aged pending payments with provider records and alert on holds outside the reconciliation objective.

---

## Outbox publication

Persist events with the order, then publish with retries and deduplicate at consumers.

**Alternative.** Calling email and shipping synchronously extends the critical path and couples payment to provider availability.

**Decision test.** Disable the relay, confirm an order and verify eventual delivery once the relay restarts.

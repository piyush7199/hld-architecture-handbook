# Architecture — E-Commerce Checkout System

## Table of Contents

1. [Checkout boundaries](#checkout-boundaries)
2. [Reservation lifecycle](#reservation-lifecycle)
3. [Order publication](#order-publication)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Checkout boundaries

Checkout owns intent and progress. Inventory owns the stock invariant. External settlement is reconciled by payment attempt ID.

```mermaid
flowchart LR
    N0["Buyer"] --> N1["Checkout"] --> N2["Order database"]
    N1 --> N3["Inventory"] --> N4["Stock ledger"]
    N1 --> N5["Payment provider"]
    N2 --> N6["Outbox"] --> N7["Fulfillment"]
```

---

## Reservation lifecycle

Expiry and payment initiation compete for the same state transition. Never return uncertain units to the free pool on a timer alone.

```mermaid
flowchart LR
    N0["Available"] --> N1["Held"] --> N2["Payment pending"] --> N3["Sold"]
    N1 --> N4["Expired"] --> N0
    N2 --> N5["Definitive decline"] --> N0
    N2 --> N6["Reconciliation"]
```

---

## Order publication

Commit a fulfillment intent with the order. Separate inboxes let email recover without releasing a second shipment.

```mermaid
flowchart LR
    N0["Order commit"] --> N1["Event relay"] --> N2["Broker"] --> N3["Shipping inbox"]
    N2 --> N4["Receipt inbox"]
    N2 --> N5["Reporting"]
```

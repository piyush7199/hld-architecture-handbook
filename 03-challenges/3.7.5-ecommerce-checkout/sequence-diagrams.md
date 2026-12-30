# Request and recovery sequences — E-Commerce Checkout System

## Table of Contents

1. [Last unit](#last-unit)
2. [Lost payment response](#lost-payment-response)
3. [Expiry race](#expiry-race)
4. [Redelivered order](#redelivered-order)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Last unit

The affected row count decides the winner. A preflight availability read cannot settle a race.

```mermaid
sequenceDiagram
    autonumber
    BuyerA->>Inventory: Reserve final unit
    BuyerB->>Inventory: Reserve same unit
    Inventory->>Store: Conditional reservation A
    Store->>Inventory: One affected row
    Inventory->>Store: Conditional reservation B
    Store->>Inventory: Zero affected rows
    Inventory->>BuyerB: Out of stock
```

---

## Lost payment response

The worker queries the existing attempt before considering another charge. An unavailable lookup leaves the order pending.

```mermaid
sequenceDiagram
    autonumber
    Checkout->>Inventory: Protect holds for P
    Checkout->>Orders: Record attempt P
    Checkout->>Processor: Submit attempt P
    Processor->>Processor: Commit charge
    Checkout->>Orders: Record unknown outcome
    Worker->>Processor: Look up P
    Processor->>Worker: Captured earlier
    Worker->>Inventory: Convert to sold once
    Worker->>Orders: Confirm and append event
```

---

## Expiry race

If the payment claim wins first, expiry does nothing. A new hold requires an explicit transition.

```mermaid
sequenceDiagram
    autonumber
    Timer->>Inventory: Expire if still held
    Checkout->>Inventory: Begin payment if still held
    Inventory->>Checkout: Rejected because expired
    Checkout->>Orders: Request a new reservation
```

---

## Redelivered order

Record the shipping job and its inbox ID together. Any external carrier call needs its own stable key.

```mermaid
sequenceDiagram
    autonumber
    Relay->>Broker: Publish confirmed order
    Broker->>Shipping: Deliver event
    Shipping->>Store: Insert event and shipping job
    Broker->>Shipping: Redeliver after lost acknowledgment
    Shipping->>Store: Duplicate event ignored
    Shipping->>Broker: Acknowledge
```

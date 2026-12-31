# Stripe and the payment response that never arrived

[← Previous — Twitter](./twitter-timeline.md) · [Case studies](./README.md)

A customer confirms a $49 order. The connection drops. Their order page still says “Pay now,” but a bank notification has already appeared. Should the checkout service try again?

**The decision.** Give each payment operation a durable identity and record what the merchant knows about its outcome. A timeout leaves that outcome unknown. Treating it as a decline can lead to a second payment.

This case uses Stripe's public **API v1** contract for PaymentIntents and webhooks. The order records, workers and fulfillment policy below are an example merchant design. Stripe's internal storage layout is outside the scope of the example.

## Identify what can be repeated

| Identifier | What it represents | What a retry should do |
|---|---|---|
| Merchant order ID | The customer's purchase | Reopen the existing order and recover its payment reference. |
| PaymentIntent ID | The payment lifecycle for that checkout | Retrieve and reuse the intent when an interrupted checkout resumes. |
| Idempotency key | One specific API operation, such as creating the intent | Repeat the same request with the same parameters and key while the key is retained. |
| Webhook event ID | One event that can be delivered repeatedly | Record receipt once and make accepted work recoverable. |
| Fulfillment key | One business effect, such as shipping a particular package | Return the previous shipment result if the worker repeats the action. |

Stripe's [PaymentIntents guide](https://docs.stripe.com/payments/payment-intents) recommends reusing an existing intent when a checkout resumes. A single intent can go through several steps. Creating, confirming and capturing it are distinct operations with separate request keys when initiated by the merchant server.

## Trace a lost confirmation

Assume a server-side confirmation for an existing intent with automatic capture and no further customer action required. The order already stores the intent ID. The server saves the operation key before sending the request.

```mermaid
sequenceDiagram
    participant C as Customer
    participant M as Merchant
    participant S as Stripe
    participant DB as Merchant database
    C->>M: Confirm order 42
    M->>DB: Save confirmation operation K for intent P
    M->>S: Confirm P using K
    S--xM: Success response lost
    M-->>C: Payment pending
    S->>M: Signed payment succeeded event for P
    M->>DB: Commit event receipt and pending work
    M-->>S: Acknowledge receipt
    M->>S: Retrieve P during reconciliation
    S-->>M: Succeeded, 4900 USD minor units
    M->>DB: Mark order paid and enqueue shipment once
```

The webhook might arrive before the timeout, after a retry, or much later. All paths should converge on the same guarded order update. A delayed timeout handler must never overwrite a paid order with pending.

## Decide what to retry

Stripe's [idempotent requests reference](https://docs.stripe.com/api/idempotent_requests) and [error handling guide](https://docs.stripe.com/error-low-level) distinguish several cases for API v1.

| Observation | Safe next step |
|---|---|
| Connection lost during a POST | Recover the stored operation. Retry with the original key and identical parameters within its lifetime, or retrieve the known intent. |
| A repeated request returns the same 500 | Keep the result unresolved. Stripe can replay the original error even if the operation produced side effects. Inspect the intent, request record and events. |
| Request rejected before execution because validation failed | Correct the input. Stripe does not save an execution result for this case. |
| Another request with that key is still executing | Let it finish and resolve the original operation. A concurrent conflict does not establish failure of the first request. |
| An old job resurfaces days later | Check durable order and provider records before issuing a POST. Keys can be pruned once at least 24 hours old. Reusing a pruned key can initiate new work. |

A key prevents certain repeated API operations. The merchant's order history needs to outlive that window. Keep enough information to investigate a lost creation response even when the intent ID never reached the merchant.

## Decide when to ship

For a merchant that requires full capture before shipping, use the [PaymentIntent lifecycle](https://docs.stripe.com/payments/paymentintents/lifecycle) to interpret provider state.

- **`requires_action`** means the customer has another step, such as authentication. Resume that flow.
- **`processing`** means the payment can still be pending. Show the current state and wait for an update.
- **`requires_capture`** means funds were authorized for later capture. Follow the capture policy and check the final result.
- **`succeeded`** allows the worker to check the intended order, account, currency and amount received. For this order, check that `currency` is `usd` and `amount_received` is `4900` cents ($49.00).
- **`requires_payment_method` or `canceled`** needs a recovery or cancellation decision. Neither state permits shipment.

The sequence depends on the payment method and capture settings. Refunds and disputes are subsequent business events with their own records.

## Receive events without shipping twice

Stripe's [webhook guidance](https://docs.stripe.com/webhooks) covers signature verification, repeated deliveries and out-of-order events. A merchant can implement it with two short transactions.

1. **Receive.** Verify the signature using the original request bytes, the endpoint secret and Stripe's library. Commit the event ID and durable work item together. Return a successful HTTP response promptly after that commit. If storage fails, allow redelivery. A duplicate of an accepted event can be acknowledged because its work is recoverable.
2. **Apply.** Resolve the current payment state when necessary. Lock the order, validate the payment against it and record the paid transition with a unique shipment request in the same transaction. Mark the work complete. A second event ID about the same success cannot create another shipment for the same package.

The shipment worker still crosses a network boundary. If the carrier accepts a booking and its reply is lost, retry with the same carrier-supported reference or reconcile the existing booking before creating another one. A local database constraint cannot deduplicate a remote action by itself.

## Interview drill

**You see three webhook deliveries with two event IDs for one successful payment. How many shipments should exist?**

For this single-package order, one. The event ledger can contain two distinct events. The order has one paid transition and one shipment request. Test by stopping the worker immediately after the carrier accepts the booking, then restarting it. Check both the merchant database and the carrier's records.

## Practice in the handbook

Connect [idempotency](../01-principles/1.7-idempotency.md) to the [payment gateway challenge](../03-challenges/3.5.1-payment-gateway/). Then extend the [checkout challenge](../03-challenges/3.7.5-ecommerce-checkout/) with a stock hold that expires while the payment outcome is unknown.

---

[← Previous — Twitter](./twitter-timeline.md) · [Case studies](./README.md)

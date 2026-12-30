# Pseudocode — E-Commerce Checkout System

## Table of Contents

1. [Claim an intent](#claim-an-intent)
2. [Reserve all lines](#reserve-all-lines)
3. [Start the charge](#start-the-charge)
4. [Resolve an attempt](#resolve-an-attempt)
5. [Release expired holds](#release-expired-holds)
6. [Recover unfinished work](#recover-unfinished-work)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Claim an intent

Use a unique buyer and key pair. A conflicting request cannot change the stored cart. The fingerprint covers business fields and excludes retry metadata.

```text
submit(buyer, key, cart):
    quote = verify_quote_and_ownership(buyer, cart)
    transaction orders:
        row = insert_or_get(buyer, key, fingerprint(cart), quote)
        require row.fingerprint == fingerprint(cart)
        if row.created_now: append_job_once(row.id, "reserve")
    return row.id, row.state
```

---

## Reserve all lines

Combine duplicate product IDs first. For k distinct products sorting costs O(k log k). This version assumes one inventory transaction covers the cart.

```text
reserve(order, lines):
    transaction inventory:
        claim order.id uniquely or return its saved outcome
        for sku, qty in sorted(merge_lines(lines)):
            require qty > 0
            changed = increase_reserved_if_available(sku, qty)
            if changed == 0: abort transaction as out_of_stock
            save_hold(order.id, sku, qty, expires_at)
        return hold_group(order.id)
```

---

## Start the charge

Atomically protect the group of holds and bind the payment attempt before sending it. An abandoned protected hold stays visible to reconciliation.

```text
begin_payment(order):
    attempt = stable_id(order.id, "payment")
    inventory.protect_once(order.id, attempt, before_expiry=true)
    orders.record_pending_once(order.id, attempt)
    try:
        result = provider.charge(order.quote, attempt)
        resolve(attempt, result)
    on unknown_outcome:
        schedule_lookup_once(attempt)
```

---

## Resolve an attempt

Callbacks must be authenticated and correlated with the stored attempt. Disagreement between terminal results requires investigation.

```text
resolve(attempt, result):
    verify_identity_amount_and_currency(attempt, result)
    decision = record_terminal_once_or_reconcile(attempt, result)
    if decision == captured:
        inventory.convert_to_sold_once(attempt)
        transaction orders:
            mark_confirmed_once(attempt)
            append_event_once(attempt, "confirmed")
    else if decision == definitively_declined:
        inventory.release_once(attempt)
        mark_failed_once(attempt)
    else:
        schedule_lookup_once(attempt)
```

---

## Release expired holds

Lock the whole group against the payment-start transition. Scanning a due-time index makes work proportional to the due batch after lookup.

```text
expire(batch):
    for group in due_groups(batch):
        transaction inventory:
            current = lock_group(group.id)
            if current.state != held or current.expiry > db_now(): continue
            for item in current.lines: decrement_reserved(item)
            mark_expired(current)
```

---

## Recover unfinished work

Reconcile protected holds as well as order records. A crash can occur between those two writes.

```text
recover():
    for hold in aged_protected_holds():
        order = load_order(hold.order_id)
        result = provider.lookup(hold.attempt)
        if definitive(result): resolve(hold.attempt, result)
        else: queue_review_or_safe_retry(order, hold.attempt)
    for attempt in incomplete_terminal_transitions():
        resume_saved_transition(attempt)
```

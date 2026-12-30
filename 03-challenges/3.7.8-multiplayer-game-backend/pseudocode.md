# Pseudocode — Multiplayer Game Backend

## Table of Contents

1. [Place a party](#place-a-party)
2. [Buffer inputs](#buffer-inputs)
3. [Advance one tick](#advance-one-tick)
4. [Encode visible state](#encode-visible-state)
5. [Reconcile local prediction](#reconcile-local-prediction)
6. [Publish results](#publish-results)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Place a party

Keep latency eligibility separate from the skill band. Widen only the skill constraint over time.

```text
match(ticket):
    regions = intersect_eligible_regions(ticket.players)
    band = min(max_band, initial_band + wait_steps(ticket) * step)
    group = find_compatible_parties(regions, band, mode, seats)
    if incomplete(group): return keep_waiting
    lease = reserve_server_once(group.id, group.region)
    if lease: issue_tickets_once(group, lease)
```

---

## Buffer inputs

Bound memory per player by the reorder window. Use a connection generation as well as a sequence number.

```text
receive(packet, session):
    require authenticated(packet, session)
    if packet.epoch != session.epoch: return stale
    if packet.seq <= session.processed: return duplicate_or_late
    if packet.seq > session.processed + window: return request_resync
    session.buffer.insert_if_absent(packet.seq, packet.input)
```

---

## Advance one tick

Process in stable order. Missing controls eventually receive a documented neutral input.

```text
tick(match):
    for player in stable_order(match.players):
        action = next_input_or_neutral_after_cutoff(player)
        if valid(action, match.state): apply(player, action)
    simulate_fixed_step(match, seconds=1/60)
    if match.tick_number mod 6 == 0: enqueue_snapshot(match)
```

---

## Encode visible state

Choose a baseline acknowledged by this player. Work scales with visible entities after spatial lookup.

```text
snapshot(player):
    view = nearby_entities(player) plus required_global_events()
    base = retained_acknowledged_view(player)
    if base is missing: return bounded_full_snapshot(view)
    return encode_delta(base, view, player.processed)
```

---

## Reconcile local prediction

Avoid replaying a confirmed action twice. Ignore older snapshots after switching sessions.

```text
reconcile(snapshot):
    require snapshot.epoch == active_epoch
    if snapshot.tick <= latest_tick: return
    if missing_base(snapshot): return request_full_snapshot()
    state = reconstruct(snapshot)
    discard_inputs_through(snapshot.processed)
    for input in pending_in_order(): state = predict(state, input)
    latest_tick = snapshot.tick
```

---

## Publish results

Use a unique match record and a conditional owner check. Publish one logical event even if a worker repeats the call.

```text
finish(match, epoch, results):
    transaction:
        require current_owner(match) == epoch
        if result_exists(match): return saved_result(match)
        store_immutable_result(match, results)
        insert_outbox_once(match, "finished")
```

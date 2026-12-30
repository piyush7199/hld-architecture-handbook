# Quick Overview: Real-Time Fraud Detection System

## Interview drill

**Can a chargeback from next week appear in today's training features?**

It can become a label once known. Historical feature joins must exclude information unavailable at the original decision time.

[Full design](./README.md) · [Decision guide](./this-over-that.md)

---

## Core Concept

A layered fraud detection system: blocklist rules catch known fraud instantly (<1ms), velocity rules catch unusual patterns (5ms), ML models detect novel fraud (30-50ms). Decision made in <100ms total. Outcomes feed back to retrain models.

**Key insight:** Rules and ML complement each other. Rules are fast and interpretable. ML catches patterns rules can't express. Neither alone is sufficient.

---

## Requirements at a Glance

| Requirement | Value |
|---|---|
| Peak throughput | 10,000 TPS |
| Decision latency | < 100ms p99 |
| False positive rate | < 0.1% |
| Fraud recall | > 90% |
| Availability | 99.99% |

**Latency budget:**
```
Feature retrieval (Redis + Feature Store): 10ms
Rules engine: 5ms
ML model ensemble: 30ms
Decisioning + response: 5ms
Network: 50ms
Total: ~100ms
```

---

## Key Components

| Component | Technology | Purpose |
|---|---|---|
| Velocity features | Redis INCR + TTL | Count transactions per card/IP/device in rolling windows |
| Feature store | Cassandra / Redis | Pre-computed user/card historical features |
| Rules engine | Drools / custom DSL | Blocklists, velocity rules, pattern rules |
| ML Model 1 | XGBoost/LightGBM | Fast GBT inference, interpretable (SHAP) |
| ML Model 2 | PyTorch neural net | Higher recall, sequence modeling |
| Decision engine | Custom logic | Apply thresholds, return ALLOW/REVIEW/CHALLENGE/BLOCK |
| Case management | Internal tool | Fraud analyst review queue |
| Feedback pipeline | Kafka → training job | Confirmed outcomes retrain models |

---

## Architecture Flow

**Transaction evaluation:**
```
1. Transaction arrives (card_id, amount, merchant, device, location)
2. Feature extraction (parallel, 10ms):
   - Velocity: Redis "how many txns from this card in last 1h?"
   - Historical: Feature store "avg spend, usual merchants, home country"
   - Context: "new merchant? international? device country mismatch?"
3. Rules engine (5ms):
   - Blocklist check → if hit: BLOCK immediately
   - Velocity rules → if threshold exceeded: BLOCK/CHALLENGE
4. ML ensemble (30ms):
   - GBT score (5ms) + NN score (25ms)
   - Weighted average → fraud_probability
5. Decision engine:
   - < 0.3: ALLOW
   - 0.3-0.7: REVIEW (allow + flag for analyst)
   - 0.7-0.9: CHALLENGE (require OTP or 3D Secure)
   - > 0.9: BLOCK
6. Response + async: publish to Kafka for case management + training
```

---

## Critical Design Decisions

**Layered approach (rules → ML):**
Rules catch known patterns in <5ms. ML scores the remainder. If only ML: 30ms minimum for all transactions. If only rules: miss novel fraud patterns.

**Redis for velocity, not DB:**
"Count card's transactions in last 1 hour" via DB = 10-50ms with index. Via Redis INCR+TTL = <1ms. At 100ms budget, this matters.

**Allow REVIEW transactions:**
Score 0.3-0.7 is uncertain. Blocking them has 50% chance of blocking a legitimate transaction (angry customer). Better to allow + investigate. High-value REVIEW: proactive outreach.

**Feedback loop = most important for improvement:**
Models degrade as fraud patterns evolve. Weekly retraining with confirmed outcomes is what keeps recall high. Without it, detection quality decays within weeks.

---

## Feature Engineering (Most Important for ML Quality)

**Velocity (time-window aggregates):**
- Transactions from card in last 1h, 24h
- Amount total from card in last 1h
- Distinct merchants in last 1h
- Failed auth attempts in last 1h

**Historical context (pre-computed):**
- User's average transaction amount (30-day rolling)
- User's usual merchants (set intersection)
- User's home country (most frequent)
- User's typical active hours

**Transaction anomaly signals:**
- Amount / user_avg_amount (is this unusually large?)
- New merchant? (never bought here before)
- International? (card country != merchant country)
- Impossible travel? (location 2 hours ago vs now → 1000km apart)
- Device fingerprint mismatch?

---

## Anti-Patterns

| Anti-Pattern | Problem | Fix |
|---|---|---|
| ❌ Only ML, no rules | ML misses known blocked cards (latency + accuracy) | Rules engine for blocklists + velocity |
| ❌ Blocking all REVIEW cases | High false positive rate = customer frustration | Allow REVIEW, investigate async |
| ❌ No feedback loop | Model performance decays as fraud patterns evolve | Automated retraining with confirmed outcomes |
| ❌ Feature store cold start | New users have no history → model performs poorly | Use global/cohort averages as fallback |
| ❌ Single decision threshold | Fixed 0.5 ignores business cost of FP vs FN | Tune thresholds based on ROC curve and business policy |
| ❌ Fraud detector is single point of failure | All transactions blocked if service goes down | Circuit breaker: fallback to rules-only on ML failure |

---

## Decision Thresholds

| Score | Decision | Action |
|---|---|---|
| 0.0 - 0.3 | ALLOW | Process normally |
| 0.3 - 0.7 | REVIEW | Allow + create analyst case |
| 0.7 - 0.9 | CHALLENGE | Require OTP / 3D Secure |
| > 0.9 | BLOCK | Decline transaction |
| Any hard rule hit | BLOCK | Decline immediately (no ML needed) |

---

## Numbers to Remember

| Metric | Target |
|---|---|
| Total latency | < 100ms p99 |
| ML inference | < 30ms (GBT 5ms + NN 25ms) |
| Velocity feature fetch | < 1ms (Redis) |
| Historical feature fetch | < 10ms (feature store) |
| False positive rate | < 0.1% |
| Fraud recall | > 90% |
| Model retraining frequency | Weekly (or faster during fraud wave) |

---

## Related

- **[Full Design](./README.md)** — Complete guide
- **[HLD Diagrams](./hld-diagram.md)** — System architecture, feature pipeline
- **[Sequence Diagrams](./sequence-diagrams.md)** — Transaction flow, feedback loop
- **[Design Decisions](./this-over-that.md)** — Rules vs ML, GBT vs deep learning
- **[Pseudocode](./pseudocode.md)** — Feature extraction, model ensemble, rule engine

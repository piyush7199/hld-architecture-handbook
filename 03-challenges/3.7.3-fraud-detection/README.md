# 3.7.3 Design a Real-Time Fraud Detection System

[← Previous — 3.7.2 Job Scheduler](../3.7.2-job-scheduler/README.md) · [Challenges](../README.md) · [Next — 3.7.4 Search Engine →](../3.7.4-search-engine/README.md)

> 📚 **Note on Implementation Details**
> The guide covers the architecture and trade-offs. The pseudocode shows how the design handles individual operations.

## 📊 Visual Diagrams & Resources

- [Quick overview](./quick-overview.md) for interview practice
- [High-level design diagrams](./hld-diagram.md) for component boundaries and data flow
- [Sequence diagrams](./sequence-diagrams.md) for request and failure paths
- [Design decisions](./this-over-that.md) for alternatives and trade-offs
- [Pseudocode](./pseudocode.md) for implementation details

---

## 1. Problem Statement

Design a real-time fraud detection system for a payment platform that can:
- Evaluate every transaction in real-time (< 100ms decision)
- Use ML models and rule engines to detect fraud
- Adapt to new fraud patterns without redeployment
- Minimize false positives (legitimate transactions blocked = lost revenue)
- Minimize false negatives (fraud transactions allowed = financial loss)
- Handle 10,000+ transactions per second during peak

### Design review

**What must hold** — Each decision must be reproducible using only information available at its decision time.

**Trace one operation.** Fetch versioned features, apply mandatory rules and model scoring, then log the policy version, reason and disposition using a stable transaction ID.

**Trade-off.** Waiting longer for fresh features may improve quality but consume the latency budget. Define fallback by risk tier.

| Failure to simulate | Evidence of recovery |
|---|---|
| Delay the feature store and replay the transaction after the model has been upgraded. | The original decision remains auditable. Track missing features, fallback use and outcomes by model version after labels mature. |

Related component — [Machine Learning Feature Store & Real-Time ML Pipelines](../../02-components/2.7-ai-ml-systems/2.7.2-machine-learning-feature-store.md)

---

## 2. Requirements and Scale Estimation

### Functional Requirements
- Real-time scoring: evaluate each transaction before authorization
- Multi-layered detection: rules + ML models
- Feedback loop: confirmed fraud/legitimate feeds back to improve models
- Case management: fraud analysts review flagged transactions
- Adaptive rules: update detection rules without code deployment
- Velocity checks: N transactions in M minutes from same card/IP/device

### Non-Functional Requirements
- **Latency:** < 100ms p99 for real-time scoring decision
- **Throughput:** 10,000 TPS peak
- **Availability:** 99.99% — fraud service failure = all payments blocked
- **False Positive Rate:** < 0.1% (1 in 1000 legitimate transactions blocked)
- **Recall:** > 90% (detect 9 out of 10 fraudulent transactions)

### Capacity Estimation

```
Throughput: 10,000 TPS = 864M transactions/day

Feature computation:
  Per transaction: 50-200 features computed
  Velocity features (last 1h): Redis lookups
  Historical features: pre-computed in feature store

Latency budget (100ms total):
  Feature retrieval: 10ms (Redis: 1ms + Feature store: 9ms)
  Rule engine: 5ms
  ML model inference: 30ms
  Decisioning + response: 5ms
  Network overhead: 50ms
  Total: ~100ms
  
Storage:
  Transactions: 864M × 500 bytes = 432GB/day
  Compressed in cold storage: ~100GB/day
  Feature store: 50M active users × 10KB features = 500GB
```

---

## 3. High-Level Architecture

```
Transaction request (card_number, amount, merchant, device, location)
       │
       ▼
[Feature Service]  ← extract 100+ features in parallel
  ├── Velocity features (Redis): count txns/hour from this card
  ├── Historical features (Feature Store): avg spend, usual merchants
  ├── Device features: device fingerprint, geolocation
  └── Network features: IP reputation, proxy detection
       │
       ▼
[Fraud Scoring Service]  ← multi-model ensemble
  ├── Rules Engine: blocklist check, velocity limits, hardcoded rules
  ├── ML Model 1: gradient boosted trees (GBT) — fast, interpretable
  ├── ML Model 2: neural network — higher recall, slower
  └── Score Aggregator: weighted ensemble → final fraud probability
       │
       ▼
[Decision Engine]  ← apply business policy
  ├── ALLOW (score < 0.3): proceed
  ├── REVIEW (score 0.3-0.7): flag for analyst, allow transaction
  ├── CHALLENGE (score > 0.7): request 3D Secure / OTP
  └── BLOCK (score > 0.9 or hard rule): decline transaction
       │
       ▼
[Response] → payment processor
[Async] → Kafka → Case Management, Model Training, Analytics
```

---

## 4. Data Model

```sql
CREATE TABLE transactions (
  txn_id          UUID PRIMARY KEY,
  card_id         UUID NOT NULL,
  user_id         UUID NOT NULL,
  merchant_id     UUID NOT NULL,
  amount_cents    BIGINT NOT NULL,
  currency        CHAR(3) NOT NULL,
  merchant_category VARCHAR(64),
  txn_timestamp   TIMESTAMP NOT NULL,
  
  -- Fraud evaluation
  fraud_score     FLOAT,              -- 0.0 to 1.0
  decision        VARCHAR(32),       -- ALLOW, REVIEW, CHALLENGE, BLOCK
  rule_triggers   JSONB,             -- which rules fired
  
  -- Outcome (delayed feedback)
  outcome         VARCHAR(32),       -- LEGITIMATE, FRAUD, CHARGEBACK (NULL until confirmed)
  outcome_at      TIMESTAMP,
  
  -- Context
  ip_address      INET,
  device_id       VARCHAR(256),
  device_country  CHAR(2),
  
  created_at      TIMESTAMP NOT NULL,
  INDEX (card_id, txn_timestamp DESC)
);

CREATE TABLE fraud_cases (
  case_id         UUID PRIMARY KEY,
  txn_id          UUID NOT NULL REFERENCES transactions(txn_id),
  analyst_id      UUID,
  status          VARCHAR(32),   -- OPEN, CONFIRMED_FRAUD, FALSE_POSITIVE, CLOSED
  notes           TEXT,
  created_at      TIMESTAMP NOT NULL,
  resolved_at     TIMESTAMP
);

CREATE TABLE fraud_rules (
  rule_id         UUID PRIMARY KEY,
  rule_name       VARCHAR(256) UNIQUE NOT NULL,
  rule_type       VARCHAR(32),       -- BLOCKLIST, VELOCITY, AMOUNT, PATTERN
  rule_expression JSONB NOT NULL,    -- the rule definition
  action          VARCHAR(32),       -- BLOCK, CHALLENGE, REVIEW, FLAG
  enabled         BOOLEAN DEFAULT TRUE,
  priority        INT DEFAULT 100,
  created_at      TIMESTAMP NOT NULL,
  updated_at      TIMESTAMP NOT NULL
);
```

---

## 5. Component Design

### Feature Engineering

The quality of features determines model accuracy more than model choice.

**Category 1: Velocity features (Redis, real-time)**
```
card_txn_count_1h:     number of transactions from this card in last 1 hour
card_amount_1h:        total amount from this card in last 1 hour
card_distinct_merch_1h: unique merchants in last 1 hour
user_failed_auth_1h:   failed authentication attempts in last 1 hour
ip_txn_count_1h:       transactions from this IP in last 1 hour
device_txn_count_24h:  transactions from this device fingerprint in 24h
```

Velocity features use Redis INCR + TTL:
```
INCR card:txn_count:{card_id}:{1h_bucket}
EXPIRE card:txn_count:{card_id}:{1h_bucket} 3600
```

**Category 2: Historical features (Feature Store)**
```
user_avg_txn_amount:        average transaction amount for this user (30 days)
user_p90_txn_amount:        90th percentile amount
user_common_merchants:      set of frequently used merchant IDs
user_home_country:          most frequent transaction country
user_typical_hour_range:    hours typically active
card_lifetime_total:        lifetime total spend on this card
```

**Category 3: Transaction context features**
```
amount_vs_user_average:     amount / user_avg_txn_amount (ratio)
is_new_merchant:            has user purchased from this merchant before?
is_international:           transaction country != user home country
time_since_last_txn:        seconds since previous transaction
geolocation_velocity:       distance from previous transaction / time (impossible travel?)
device_country_mismatch:    device country != transaction country
```

**Category 4: Network intelligence**
```
ip_reputation_score:        IP address reputation (blocklist, TOR exit node, proxy)
merchant_fraud_rate:        historical fraud rate at this merchant
bin_country_mismatch:       card BIN (bank identification number) country != transaction country
```

### Rules Engine

Fast, interpretable, updatable without model retraining.

**Rule types:**
```
BLOCKLIST rules (fastest, O(1)):
  - Card number in compromised card list → BLOCK
  - IP address in blocklist → BLOCK
  - Device ID in flagged device list → CHALLENGE

VELOCITY rules (Redis lookup, 1ms):
  - More than 5 transactions in 10 minutes from same card → BLOCK
  - Total amount > $1000 in 1 hour from same card → CHALLENGE
  - More than 3 different countries in 24 hours → BLOCK

AMOUNT rules:
  - Transaction amount > 10× user average → CHALLENGE
  - Transaction amount > $5000 for new merchant → REVIEW

PATTERN rules:
  - Rounded amount (exactly $500, $1000) + international + new device → REVIEW
  - Card first-used in new country → CHALLENGE
```

**Rule execution order:**
```
1. Blocklist rules (< 1ms) → if any BLOCK: return immediately
2. Velocity rules (< 5ms Redis) → if any BLOCK: return immediately
3. Amount rules → if any CHALLENGE: flag
4. Pattern rules → accumulate flags for model scoring
```

### ML Model Serving

**Model 1: Gradient Boosted Trees (XGBoost/LightGBM)**
- Inference time: 2-5ms
- Good for: tabular features, interpretability (SHAP values explain the decision)
- Interpretability: "Why was this blocked? Because: amount=10× average (weight 0.4), new merchant (0.3), international (0.2)"

**Model 2: Neural Network**
- Inference time: 10-30ms
- Good for: complex interactions between features, sequence modeling
- Embedding layers for card IDs and merchant IDs

**Ensemble:**
```
final_score = 0.5 × GBT_score + 0.5 × NN_score
```
Or adaptive weighting based on feature set availability.

### Decision Thresholds

Thresholds are business policy, not technical — determined by the acceptable trade-off between false positives and false negatives:

| Decision | Score Range | Action |
|---|---|---|
| ALLOW | 0.0 - 0.3 | Process transaction normally |
| REVIEW | 0.3 - 0.7 | Allow transaction, create case for analyst review |
| CHALLENGE | 0.7 - 0.9 | Require additional authentication (OTP, 3D Secure) |
| BLOCK | > 0.9 or hard rule | Decline transaction |

Thresholds tuned quarterly using ROC curve analysis on confirmed fraud outcomes.

---

## 6. Feedback Loop

Fraud detection improves when real outcomes (fraud/not-fraud) are fed back to retrain models.

**Feedback channels:**
1. Chargeback dispute: customer reports unauthorized transaction (arrives 1-30 days later)
2. Issuer fraud confirmation: card network confirms fraud pattern
3. Merchant dispute: merchant flags suspicious order
4. Analyst confirmation: fraud analyst reviews REVIEW cases

**Feedback pipeline:**
```
Outcome event (FRAUD confirmed) → Kafka → Training pipeline
  → Label training dataset with confirmed outcomes
  → Retrain model weekly (or daily for fast-moving fraud patterns)
  → A/B test new model against current model on 10% of traffic
  → If new model better: promote to production
```

**Key metric: Model drift detection**
If fraud rate drops but chargebacks increase → model false negative rate increasing → retrain.

---

## 7. Why This Over That?

**Why not use a single ML model and skip the rules engine?**
Rules catch known fraud patterns instantly with zero latency. If a card number is confirmed stolen, a blocklist check blocks all future transactions in <1ms without waiting for ML inference. ML models are better at detecting novel patterns. The combination outperforms either alone.

**Why gradient boosted trees as the primary model, not deep learning?**
- GBT inference is 10x faster (2-5ms vs 20-50ms)
- GBT is interpretable (SHAP values) — required for regulatory compliance
- GBT handles tabular features well and doesn't need as much training data
- Neural networks add value as the second model in an ensemble

**Why Redis for velocity features, not database queries?**
Velocity features require counting events in a sliding window. A database query "count transactions from card X in last 1 hour" with indexes takes 10-50ms. Redis INCR + TTL is <1ms. At 100ms latency budget, this 50ms savings is critical.

**Why allow REVIEW transactions (not block them)?**
Blocking a legitimate transaction angers the customer. For borderline cases (score 0.3-0.7), better to allow the transaction and investigate later. The business accepts some fraud loss in exchange for a better customer experience. High-value REVIEW cases may trigger a call from fraud team to verify.

---

## 8. Monitoring and Observability

**Real-time metrics (dashboard):**
- Fraud score distribution (should be stable; sudden shifts = anomaly)
- Decision breakdown: % ALLOW / REVIEW / CHALLENGE / BLOCK
- Transactions per second by decision
- Model inference latency (p50, p99)
- Rule engine latency

**Lagging metrics (daily):**
- False positive rate (blocked legit transactions confirmed as false positives)
- False negative rate (allowed fraud confirmed via chargebacks)
- Fraud dollar amount prevented
- Chargeback rate (rising = model deteriorating)

**Alerts:**
- Fraud score latency > 100ms p99 → investigate feature service
- False positive rate spike → review recent rule changes
- Chargeback spike (> 2× baseline) → model may need retraining

---

## 9. Trade-offs Summary

| Decision | Choice | Trade-off |
|---|---|---|
| Rules vs ML | Both (layered) | Rules for speed/known patterns; ML for novel patterns |
| Primary model | GBT (XGBoost) | Interpretability + speed vs. higher accuracy of deep learning |
| Velocity features | Redis INCR | <1ms latency vs. consistency (eventual, not perfect) |
| REVIEW policy | Allow + investigate | Better UX vs. higher fraud loss on borderline cases |
| Feedback | Weekly model retraining | Fresh model vs. fast-moving fraud patterns |

---

## 10. Real-World Examples

**Stripe Radar:** Rules + ML ensemble. Users can write custom rules. Network intelligence from thousands of merchants.

**PayPal:** Deep learning models, graph neural networks (fraud rings), real-time features.

**Google Pay:** Federated learning (models trained on-device without sending raw data to server).

**Visa/Mastercard:** Network-level fraud scoring (they see patterns across all cards globally).

---

[← Previous — 3.7.2 Job Scheduler](../3.7.2-job-scheduler/README.md) · [Challenges](../README.md) · [Next — 3.7.4 Search Engine →](../3.7.4-search-engine/README.md)

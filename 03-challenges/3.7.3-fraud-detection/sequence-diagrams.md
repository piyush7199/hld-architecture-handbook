# Sequence Diagrams: Fraud Detection System

## 1. Transaction Scoring (Happy Path)

```mermaid
sequenceDiagram
  participant PP as Payment Processor
  participant FD as Fraud Detection Service
  participant R as Redis Velocity Store
  participant FS as Feature Store
  participant ML as ML Model Server
  participant K as Kafka

  PP->>FD: Evaluate {card_id, amount, merchant_id, ip, device_id, location}

  par Parallel feature extraction (target: 10ms)
    FD->>R: GET card:txn_count:card123:1h
    R-->>FD: 2 (2 transactions in last hour)
    FD->>R: GET card:amount:card123:1h
    R-->>FD: 150 cents

    FD->>FS: GET user_features:user456 {avg_amount, usual_merchants, home_country}
    FS-->>FD: {avg_amount: 4500, home_country: US, usual_merchants: [merch1,merch2]}

    FD->>FD: Compute context: is_international=true, is_new_merchant=true, amount_ratio=2.2
  end

  FD->>FD: Run rules engine (5ms)
  FD->>FD: Check blocklist: card123 not in compromised cards ✓
  FD->>FD: Velocity rule: txn_count=2 < threshold=10 ✓
  FD->>FD: Amount rule: amount_ratio=2.2 < threshold=10 ✓
  FD->>FD: No BLOCK rules triggered

  FD->>ML: Score {features_vector, [100 features]}
  ML->>ML: GBT inference (5ms) → score=0.65
  ML->>ML: NN inference (25ms) → score=0.72
  ML->>ML: Ensemble: 0.6×0.65 + 0.4×0.72 = 0.678
  ML-->>FD: fraud_score=0.678

  FD->>FD: Decision: 0.678 > 0.70 threshold → CHALLENGE

  FD-->>PP: {decision: CHALLENGE, fraud_score: 0.678, action: REQUEST_OTP}

  FD->>R: INCR card:txn_count:card123:1h (update velocity counters)
  FD->>K: Publish {txn_id, decision=CHALLENGE, score=0.678, features}
```

---

## 2. Hard Block (Blocklist Hit)

```mermaid
sequenceDiagram
  participant PP as Payment Processor
  participant FD as Fraud Detection Service
  participant R as Redis Blocklist

  PP->>FD: Evaluate {card_number: 4111111111111111, amount: 999, ...}

  FD->>R: SISMEMBER compromised_cards 4111111111111111
  R-->>FD: 1 (card is on blocklist)

  FD->>FD: Hard BLOCK triggered immediately
  note over FD: Skip all other checks. Return in <2ms.

  FD-->>PP: {decision: BLOCK, reason: CARD_COMPROMISED, fraud_score: 1.0}

  FD->>K: Publish {txn_id, decision=BLOCK, reason=CARD_COMPROMISED}
```

---

## 3. Feedback Loop: Confirmed Fraud

```mermaid
sequenceDiagram
  participant BANK as Issuing Bank
  participant K as Kafka
  participant FP as Feedback Processor
  participant DB as Transaction DB
  participant TS as Training Store
  participant T as Training Pipeline

  BANK->>K: Publish {card_id: card123, txn_id: txn-456, outcome: FRAUD, confirmed_at: ...}

  K-->>FP: Consume outcome event

  FP->>DB: SELECT txn.features FROM transactions WHERE txn_id = 'txn-456'
  DB-->>FP: {txn features at time of transaction, fraud_score: 0.35, decision: ALLOW}

  note over FP: This was a false negative - we allowed a fraud transaction

  FP->>TS: INSERT {txn_id, features, label=FRAUD, model_score=0.35}
  FP->>TS: Flag as false negative for model analysis

  note over T: Weekly training job runs

  T->>TS: Fetch labeled dataset (last 90 days)
  TS-->>T: 1M transactions with FRAUD/LEGITIMATE labels
  T->>T: Train new model
  T->>T: Evaluate: recall improved from 88% to 91%
  T->>T: Register new model v2.3
  T->>T: Deploy to shadow mode (10% traffic)
```

---

## 4. ML Failure Fallback

```mermaid
sequenceDiagram
  participant PP as Payment Processor
  participant FD as Fraud Detection Service
  participant ML as ML Model Server DOWN
  participant R as Redis
  participant K as Kafka

  PP->>FD: Evaluate transaction

  FD->>R: Fetch velocity features
  R-->>FD: velocity data

  FD->>ML: Score {features}
  ML-->>FD: CONNECTION TIMEOUT (30ms)

  FD->>FD: Circuit breaker: ML failures > threshold
  FD->>FD: Switch to rules-only mode

  FD->>FD: Run rules engine only (blocklist, velocity, amount rules)
  FD->>FD: No hard rules triggered
  FD->>FD: Default fallback for no-hard-rule: REVIEW (conservative)

  FD-->>PP: {decision: REVIEW, fraud_score: null, reason: ML_UNAVAILABLE}
  note over PP: Transaction allowed but flagged for review

  FD->>K: Publish {decision: REVIEW, ml_available: false}
  FD->>K: Publish alert: {severity: HIGH, message: "ML scoring unavailable"}
```

---

## 5. Analyst Case Review

```mermaid
sequenceDiagram
  participant K as Kafka
  participant CM as Case Management Service
  participant A as Fraud Analyst
  participant DB as Transaction DB
  participant FD as Fraud Detection Service

  K-->>CM: Consume {txn_id, decision=REVIEW, fraud_score=0.52}

  CM->>DB: CREATE fraud_case {case_id, txn_id, status=OPEN, priority=MEDIUM}
  CM->>A: Notify: "New case to review - Score 0.52, $499 international purchase"

  A->>CM: GET /cases/{case_id}
  CM->>DB: SELECT txn, features, shap_values, velocity_data FROM cases JOIN transactions
  DB-->>CM: Full transaction context + explanations
  CM-->>A: {
    amount: $499,
    merchant: "Electronics Store, UK",
    user_history: "Avg $80, usually buys US merchants",
    shap_top_features: [
      "is_international: +0.21",
      "is_new_merchant: +0.18",
      "amount_ratio (6.2×): +0.15"
    ]
  }

  A->>A: Review: "User profile indicates US resident, unusual UK purchase"
  A->>CM: POST /cases/{case_id}/verdict {outcome: FRAUD}

  CM->>DB: UPDATE fraud_cases SET status=CONFIRMED_FRAUD, analyst_id=?, resolved_at=NOW()
  CM->>K: Publish {txn_id, outcome=FRAUD, confirmed_by=ANALYST}
  note over K: Feedback pipeline picks this up for model retraining
```

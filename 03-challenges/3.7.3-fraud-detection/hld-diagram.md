# HLD Diagrams: Fraud Detection System

## Table of Contents
1. [System Overview](#1-system-overview)
2. [Feature Pipeline Architecture](#2-feature-pipeline-architecture)
3. [ML Model Ensemble Architecture](#3-ml-model-ensemble-architecture)
4. [Feedback and Retraining Pipeline](#4-feedback-and-retraining-pipeline)
5. [Rules Engine Architecture](#5-rules-engine-architecture)
6. [High Availability Architecture](#6-high-availability-architecture)

---

## 1. System Overview

```mermaid
graph TB
  subgraph Ingestion["Transaction Ingestion"]
    TXN[Transaction Request card, amount, merchant, device, location]
  end

  subgraph Feature_Layer["Feature Service 10ms budget"]
    VEL[Velocity Features Redis INCR + TTL]
    HIST[Historical Features Feature Store Cassandra]
    CTX[Context Features Device, IP, Location]
  end

  subgraph Scoring_Layer["Fraud Scoring 35ms budget"]
    RULES[Rules Engine Blocklist, Velocity, Pattern]
    GBT[Gradient Boosted Trees XGBoost, 5ms]
    NN[Neural Network PyTorch, 25ms]
    ENS[Score Ensemble Weighted average]
  end

  subgraph Decision_Layer["Decision Engine 5ms budget"]
    THRESH[Threshold Engine ALLOW/REVIEW/CHALLENGE/BLOCK]
  end

  subgraph Async_Layer["Async Processing"]
    K[Kafka Events]
    CASE[Case Management Analyst review queue]
    TRAIN[Training Pipeline Weekly retraining]
    ANALYTICS[Analytics Dashboard]
  end

  TXN --> VEL
  TXN --> HIST
  TXN --> CTX
  VEL --> RULES
  HIST --> RULES
  CTX --> RULES
  VEL --> GBT
  HIST --> GBT
  CTX --> GBT
  VEL --> NN
  HIST --> NN
  CTX --> NN

  RULES -->|blocklist hit| THRESH
  GBT --> ENS
  NN --> ENS
  ENS --> THRESH

  THRESH -->|decision| Response

  THRESH -->|all events| K
  K --> CASE
  K --> TRAIN
  K --> ANALYTICS
```

---

## 2. Feature Pipeline Architecture

```mermaid
graph LR
  subgraph Online_Features["Online Features real-time"]
    TXN2[Transaction Input]
    REDIS[Redis Cluster]
    
    TXN2 -->|card_id| REDIS
    REDIS -->|card_txn_count_1h, card_amount_1h| FEAT_AGG[Feature Aggregator]
    TXN2 -->|ip_address| REDIS
    REDIS -->|ip_txn_count_1h, ip_failed_auth| FEAT_AGG
    TXN2 -->|device_id| REDIS
    REDIS -->|device_txn_count_24h| FEAT_AGG
  end

  subgraph Offline_Features["Historical Features pre-computed"]
    FEAT_STORE[Feature Store Cassandra]
    TXN2 -->|user_id| FEAT_STORE
    FEAT_STORE -->|avg_amount_30d, p90_amount, usual_merchants, home_country| FEAT_AGG
  end

  subgraph Computed_Features["Derived Features"]
    FEAT_AGG -->|raw features| COMPUTE[Feature Computation]
    COMPUTE -->|amount_ratio = amount / avg_amount| MODEL
    COMPUTE -->|is_new_merchant| MODEL
    COMPUTE -->|distance_from_last_txn / time| MODEL
    COMPUTE -->|device_country_mismatch| MODEL
  end

  MODEL[Model Scoring]
```

**Velocity feature update (async, after decision):**
```
After every transaction (regardless of decision):
  INCR card:txn_count:{card_id}:{1h_bucket} EX 3600
  INCRBY card:amount:{card_id}:{1h_bucket} {amount_cents} EX 3600
  SADD card:merchants:{card_id}:{1h_bucket} {merchant_id} EX 3600
```

---

## 3. ML Model Ensemble Architecture

```mermaid
graph TB
  subgraph Feature_Vector["Feature Vector 100+ features"]
    FV[card_txn_count_1h: 3
amount_ratio: 4.5
is_international: 1
is_new_merchant: 1
ip_reputation: 0.2
...]
  end

  subgraph Model_Ensemble["Model Ensemble"]
    GBT2[GBT Model XGBoost LightGBM - 5ms
Interpretable SHAP values
Best for tabular features]
    
    NN2[Neural Network PyTorch - 25ms
Better for complex interactions
Embedding layers for card/merchant IDs]
    
    FV --> GBT2
    FV --> NN2
  end

  subgraph Aggregation["Score Aggregation"]
    GBT2 -->|GBT_score = 0.72| AGG[Weighted Ensemble
final = 0.6 × GBT_score
       + 0.4 × NN_score]
    NN2 -->|NN_score = 0.65| AGG
    AGG -->|final_score = 0.692| DECISION
  end

  DECISION[Decision Engine
0.692 > 0.7 threshold: CHALLENGE]
```

**SHAP explainability (for analyst review):**
```
Final score: 0.72 (CHALLENGE)

Top contributing features:
  + amount_ratio (4.5× avg): +0.31
  + is_international: +0.18
  + is_new_merchant: +0.12
  - normal_hour_of_day: -0.08
  - card_age_days > 365: -0.05
```

---

## 4. Feedback and Retraining Pipeline

```mermaid
graph LR
  subgraph Outcomes["Outcome Sources delayed 1-30 days"]
    CB[Chargeback Disputed by customer]
    IC[Issuer Confirmation Card network flags fraud]
    AN[Analyst Verdict Case management system]
  end

  subgraph Pipeline["Training Pipeline"]
    K2[Kafka - fraud_outcomes topic]
    JOIN[Join with transaction features Point-in-time features]
    LABEL[Label transactions FRAUD or LEGITIMATE]
    TRAIN2[Model Training Weekly batch job]
    EVAL[Evaluation precision, recall, AUC]
    REG[Model Registry]
  end

  subgraph Deployment["Model Deployment"]
    SHADOW[Shadow Mode 10% traffic, compare vs current]
    AB[A/B Test 50% traffic if shadow passes]
    PROD[Promote to Production]
  end

  CB --> K2
  IC --> K2
  AN --> K2

  K2 --> JOIN
  JOIN --> LABEL
  LABEL --> TRAIN2
  TRAIN2 --> EVAL
  EVAL -->|AUC improved| REG
  REG --> SHADOW
  SHADOW -->|metrics better| AB
  AB -->|winner confirmed| PROD
```

---

## 5. Rules Engine Architecture

```mermaid
graph TB
  subgraph Rule_Types["Rule Types by Speed"]
    B1[1. Blocklist Rules O1 lookup in Redis set
Examples:
  - card_number in compromised_cards
  - ip in known_fraud_ips
  → If hit: BLOCK immediately]

    B2[2. Velocity Rules Redis counter lookup
Examples:
  - card_txn_count_1h > 10 → BLOCK
  - card_amount_1h > 2000 → CHALLENGE
  - distinct_countries_24h > 2 → BLOCK
  → Under 5ms]

    B3[3. Amount Rules Computation
Examples:
  - amount > 10 × user_avg → CHALLENGE
  - amount > 5000 AND is_new_merchant → REVIEW
  → Under 2ms]

    B4[4. Pattern Rules Multi-condition
Examples:
  - is_international AND is_new_merchant AND new_device → REVIEW
  - rounded_amount AND ip_country != card_country → CHALLENGE
  → Under 5ms]
  end

  subgraph Rule_Management["Rule Management admin_api"]
    ADMIN[Admin API]
    PG2[PostgreSQL - fraud_rules]
    CACHE[Rules Cache in-memory Redis copy]
    
    ADMIN -->|create/update/disable rule| PG2
    PG2 -->|push updated rules| CACHE
    CACHE -->|rules loaded on startup + refreshed every 60s| ENGINE
  end

  ENGINE[Rules Engine]
  B1 --> ENGINE
  B2 --> ENGINE
  B3 --> ENGINE
  B4 --> ENGINE
```

---

## 6. High Availability Architecture

```mermaid
graph TB
  subgraph Load_Balancer["Load Balancer"]
    LB[L7 Load Balancer health check every 5s]
  end

  subgraph Scoring_Cluster["Fraud Scoring Service 3+ replicas"]
    FS1[Fraud-Scoring-1]
    FS2[Fraud-Scoring-2]
    FS3[Fraud-Scoring-3]
  end

  subgraph Fallback["Fallback Behavior if ML fails"]
    RULES_ONLY[Rules-Only Mode
If ML service unreachable:
  - Run only rules engine
  - Score = null
  - Decision based on rules only
  - Alert ops team]
  end

  LB --> FS1
  LB --> FS2
  LB --> FS3

  FS1 -->|circuit breaker| RULES_ONLY
  FS2 -->|circuit breaker| RULES_ONLY
  FS3 -->|circuit breaker| RULES_ONLY

  note over RULES_ONLY: Never block ALL transactions due to ML unavailability
  note over RULES_ONLY: Degrade gracefully: rules catch most fraud
```

**Fallback strategy:**
- ML model cluster goes down → circuit breaker opens → score from rules only
- Rules-only catches ~70% of fraud (vs 90% with ML) — acceptable short-term degradation
- Alert: ops team aware, works to restore ML cluster
- Never fail open (allow all transactions) or fail closed (block all)

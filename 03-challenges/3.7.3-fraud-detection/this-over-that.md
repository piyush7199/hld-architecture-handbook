# Design Decisions: Fraud Detection System

## Decision 1: Layered Rules + ML vs ML Only

### Options Considered
| Option | Latency | Accuracy | Interpretability |
|---|---|---|---|
| Rules only | <5ms | Medium (misses novel patterns) | High |
| ML only | 30-50ms | High | Low |
| Rules + ML (layered) | <100ms (budgeted) | Highest | Medium |

### Decision Made
**Rules engine first, then ML for non-obvious cases.**

- Rules catch known fraud patterns in <5ms (blocklists, velocity limits)
- ML scores the remaining transactions for novel patterns
- Combined: highest accuracy with acceptable latency

### Trade-offs Accepted
Maintaining two systems (rules + ML) is more complex. Rules can conflict with ML scores. Need process for updating rules vs retraining models.

---

## Decision 2: GBT (XGBoost) as Primary Model vs Deep Learning

### Options Considered
| Model | Inference Time | Interpretability | Training Data Needed |
|---|---|---|---|
| GBT (XGBoost/LightGBM) | 2-5ms | High (SHAP values) | Medium |
| Deep Learning (MLP) | 20-50ms | Low | High |
| Logistic Regression | <1ms | Very high | Low |
| Transformer/Attention | 50-200ms | Medium | Very high |

### Decision Made
**GBT as primary + neural network as secondary (ensemble).**

- GBT provides interpretability for regulatory compliance and analyst reviews
- SHAP values explain "why this transaction was flagged" in terms the analyst can verify
- Neural network adds higher recall on complex interaction patterns
- Ensemble > either model alone

### Trade-offs Accepted
Ensemble is slower than single model. Complexity of two model types. Must keep both models in sync during retraining.

---

## Decision 3: Redis for Velocity Features vs Database

### Options Considered
| Approach | Latency | Accuracy | Complexity |
|---|---|---|---|
| PostgreSQL count query | 10-50ms | Exact | Low |
| Redis INCR + TTL | <1ms | Approximate | Low |
| Flink sliding window | 1-5ms | Exact | High |

### Decision Made
**Redis INCR with time-bucket TTL.**

```
Key: card:txn_count:CARDID:BUCKET
Where BUCKET = floor(unix_timestamp / 3600)
TTL: 3600 seconds (1 hour)

INCR gives count in current 1-hour bucket
Previous bucket still visible for ~1 more hour (approximate 2-hour window)
```

- Sub-millisecond lookups critical for 100ms latency budget
- Approximate counting acceptable (slight overcount/undercount is fine for fraud detection)
- Simple to implement and reason about

### Trade-offs Accepted
Approximately correct — not exactly a 60-minute sliding window (more like two 1-hour buckets). For fraud detection, this approximation is acceptable.

---

## Decision 4: Allow REVIEW Transactions vs Block Them

### Options Considered
| Policy | False Positive Impact | Fraud Loss | Customer UX |
|---|---|---|---|
| Block all REVIEW (score > 0.3) | Very high | Low | Bad |
| Allow all REVIEW | None | High | Good |
| Allow REVIEW + investigate | Low | Medium | Good |

### Decision Made
**Allow REVIEW transactions, create case for async analyst review.**

- Score 0.3-0.7 is uncertain — blocking means 50%+ false positive rate on borderline cases
- Customer experience: failed legitimate payment = customer leaves, calls bank, negative impression
- Financial loss: false positives cost more than average fraud loss on borderline transactions
- Analyst reviews REVIEW cases: confirms fraud, contacts customer if real fraud

### Trade-offs Accepted
Some fraud in the REVIEW range gets through (false negatives). Offset by analyst identification and chargeback protection from card networks.

---

## Decision 5: Weekly Retraining vs Continuous Learning vs Real-Time

### Options Considered
| Approach | Freshness | Complexity | Risk |
|---|---|---|---|
| Weekly batch retraining | 7 days delay | Low | Low (stable model) |
| Daily retraining | 1 day delay | Medium | Medium |
| Continuous online learning | Hours | Very high | High (model instability) |
| Trigger-based retraining | Hours-days | Medium | Medium |

### Decision Made
**Weekly retraining with drift monitoring for emergency triggers.**

- Fraud patterns evolve, but most patterns are persistent over weeks
- Weekly retraining with confirmed outcomes produces stable, high-quality models
- Drift monitoring: if false negative rate spikes (chargebacks increase), trigger emergency retraining
- Shadow mode + A/B testing before promoting new model

### Trade-offs Accepted
7-day lag means new fraud patterns may succeed for up to 7 days before model catches them. Rules can be updated faster (hourly) for newly identified fraud patterns.

---

## Summary Comparison

| Decision | Choice | Key Reason |
|---|---|---|
| Rules vs ML | Both (layered) | Speed for known patterns, accuracy for novel patterns |
| Primary model | GBT | Interpretability required for compliance and analysts |
| Velocity features | Redis INCR | <1ms vs 10-50ms for database |
| REVIEW policy | Allow + investigate | False positive cost > false negative cost for borderline |
| Retraining | Weekly + drift triggers | Stability vs freshness |

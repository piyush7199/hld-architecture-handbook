# Pseudocode: Fraud Detection System

## Table of Contents
- [Section 1: Feature Extraction](#section-1-feature-extraction)
- [Section 2: Rules Engine](#section-2-rules-engine)
- [Section 3: Model Scoring](#section-3-model-scoring)
- [Section 4: Decision Engine](#section-4-decision-engine)
- [Section 5: Velocity Tracking](#section-5-velocity-tracking)
- [Section 6: Feedback Processing](#section-6-feedback-processing)

---

## Section 1: Feature Extraction

### extract_features()
**Purpose:** Gather all features needed for fraud scoring from multiple sources in parallel

**Parameters:**
- txn: Transaction object

**Returns:** FeatureVector (100+ features)

**Algorithm:**
```
function extract_features(txn):
  // Parallel fetch from multiple sources
  velocity_data, historical_data = parallel_fetch(
    fn1=lambda: get_velocity_features(txn.card_id, txn.ip_address, txn.device_id),
    fn2=lambda: get_historical_features(txn.user_id, txn.card_id)
  )

  // Compute derived features
  amount_ratio = txn.amount_cents / historical_data.avg_amount_cents
  if historical_data.avg_amount_cents == 0:
    amount_ratio = 10.0  // No history = maximum uncertainty

  is_new_merchant = txn.merchant_id not in historical_data.usual_merchants

  is_international = txn.merchant_country != historical_data.home_country

  // Impossible travel check
  impossible_travel = false
  if historical_data.last_txn_location != null:
    distance_km = haversine(txn.location, historical_data.last_txn_location)
    time_elapsed_hours = (txn.timestamp - historical_data.last_txn_timestamp) / 3600
    speed_kmh = distance_km / max(time_elapsed_hours, 0.001)
    impossible_travel = (speed_kmh > 1000)  // Faster than any plane

  return FeatureVector({
    // Velocity features (from Redis)
    card_txn_count_1h: velocity_data.card_txn_count,
    card_amount_1h: velocity_data.card_amount,
    card_distinct_merchants_1h: velocity_data.card_merchant_count,
    ip_txn_count_1h: velocity_data.ip_txn_count,
    device_txn_count_24h: velocity_data.device_txn_count,

    // Historical features (from Feature Store)
    user_avg_amount: historical_data.avg_amount_cents,
    user_p90_amount: historical_data.p90_amount_cents,
    user_home_country: historical_data.home_country,
    card_lifetime_days: historical_data.card_age_days,

    // Derived features
    amount_ratio: amount_ratio,
    is_new_merchant: is_new_merchant,
    is_international: is_international,
    impossible_travel: impossible_travel,
    device_country_mismatch: txn.device_country != txn.merchant_country,

    // Transaction properties
    txn_amount_cents: txn.amount_cents,
    txn_hour_of_day: txn.timestamp.hour,
    txn_day_of_week: txn.timestamp.weekday(),
    is_rounded_amount: txn.amount_cents % 10000 == 0,  // $100, $500, etc.
  })
```

---

## Section 2: Rules Engine

### evaluate_rules()
**Purpose:** Run all enabled rules and return the most severe action triggered

**Parameters:**
- txn: Transaction
- features: FeatureVector
- rules: list[FraudRule]

**Returns:** {action, triggered_rules} or null if no rules fire

**Algorithm:**
```
function evaluate_rules(txn, features, rules):
  triggered_rules = []
  max_severity = ALLOW  // No rules = allow

  // Sort rules by priority (lower number = higher priority)
  sorted_rules = rules.sort(key=rule.priority)

  for rule in sorted_rules:
    if not rule.enabled: continue

    result = evaluate_single_rule(rule, txn, features)
    if result.triggered:
      triggered_rules.append({
        rule_id: rule.rule_id,
        rule_name: rule.rule_name,
        action: rule.action
      })
      max_severity = max_severity_of(max_severity, rule.action)

      // Early return on BLOCK — no need to run remaining rules
      if rule.action == BLOCK:
        return {action: BLOCK, triggered_rules: triggered_rules}

  if len(triggered_rules) == 0:
    return null  // No rules triggered, proceed to ML scoring

  return {action: max_severity, triggered_rules: triggered_rules}


function evaluate_single_rule(rule, txn, features):
  expr = rule.rule_expression  // JSON rule definition

  if expr.type == "BLOCKLIST":
    value = get_field(txn, expr.field)  // e.g., txn.card_number
    is_in_list = redis.sismember(expr.list_key, value)
    return {triggered: is_in_list}

  elif expr.type == "VELOCITY":
    counter_value = get_velocity_counter(features, expr.metric)
    triggered = counter_value > expr.threshold
    return {triggered: triggered}

  elif expr.type == "AMOUNT":
    actual_ratio = features.amount_ratio
    triggered = actual_ratio > expr.ratio_threshold
    return {triggered: triggered}

  elif expr.type == "PATTERN":
    // All conditions must be true
    all_conditions_met = all(
      evaluate_condition(cond, txn, features)
      for cond in expr.conditions
    )
    return {triggered: all_conditions_met}

  else:
    log_warning("Unknown rule type: " + expr.type)
    return {triggered: false}
```

---

## Section 3: Model Scoring

### score_transaction()
**Purpose:** Get ensemble fraud score from multiple ML models

**Parameters:**
- features: FeatureVector

**Returns:** float — fraud probability 0.0 to 1.0

**Algorithm:**
```
function score_transaction(features):
  feature_array = features.to_numpy_array()

  // Run models in parallel
  gbt_score, nn_score = parallel_inference(
    fn1=lambda: gbt_model.predict_proba(feature_array),
    fn2=lambda: nn_model.predict_proba(feature_array),
    timeout_ms=50  // If model hangs, don't wait forever
  )

  if gbt_score == null and nn_score == null:
    // Both models failed — fall back to rules-only decision
    throw ModelUnavailableError("All models unavailable")

  if gbt_score == null:
    // GBT unavailable, use NN score only with higher uncertainty
    return nn_score

  if nn_score == null:
    // NN unavailable, use GBT score only
    return gbt_score

  // Weighted ensemble
  GBT_WEIGHT = 0.6
  NN_WEIGHT = 0.4
  final_score = GBT_WEIGHT × gbt_score + NN_WEIGHT × nn_score

  return final_score
```

---

## Section 4: Decision Engine

### make_decision()
**Purpose:** Apply business thresholds to produce final ALLOW/REVIEW/CHALLENGE/BLOCK decision

**Parameters:**
- fraud_score: float — 0.0 to 1.0
- rule_result: RuleResult or null
- txn: Transaction

**Returns:** {decision, action_details, explanation}

**Algorithm:**
```
function make_decision(fraud_score, rule_result, txn):
  // Rule engine already BLOCKED → no ML score needed
  if rule_result != null and rule_result.action == BLOCK:
    return {
      decision: BLOCK,
      fraud_score: 1.0,
      explanation: rule_result.triggered_rules,
      action_details: {reason: "Hard rule triggered"}
    }

  // Load thresholds from config (tunable without code deploy)
  thresholds = config.get("fraud_thresholds")
  ALLOW_THRESHOLD = thresholds.allow    // e.g., 0.30
  REVIEW_THRESHOLD = thresholds.review  // e.g., 0.70
  BLOCK_THRESHOLD = thresholds.block    // e.g., 0.90

  if fraud_score < ALLOW_THRESHOLD:
    return {decision: ALLOW, fraud_score: fraud_score}

  elif fraud_score < REVIEW_THRESHOLD:
    return {
      decision: REVIEW,
      fraud_score: fraud_score,
      action_details: {
        create_case: true,
        priority: compute_case_priority(fraud_score, txn.amount_cents)
      }
    }

  elif fraud_score < BLOCK_THRESHOLD:
    return {
      decision: CHALLENGE,
      fraud_score: fraud_score,
      action_details: {
        challenge_type: select_challenge_type(txn),  // OTP, 3DS, biometric
        timeout_sec: 120
      }
    }

  else:
    return {
      decision: BLOCK,
      fraud_score: fraud_score,
      action_details: {reason: "Score exceeds block threshold"}
    }


function compute_case_priority(score, amount_cents):
  // Higher score and higher amount = higher analyst priority
  if score > 0.6 or amount_cents > 100000:
    return HIGH
  elif score > 0.4 or amount_cents > 10000:
    return MEDIUM
  else:
    return LOW
```

---

## Section 5: Velocity Tracking

### update_velocity_counters()
**Purpose:** Increment velocity counters after a transaction (regardless of decision)

**Parameters:**
- txn: Transaction

**Returns:** void

**Algorithm:**
```
function update_velocity_counters(txn):
  HOUR_TTL = 3600      // 1 hour
  DAY_TTL = 86400      // 24 hours
  
  hour_bucket = floor(txn.timestamp_unix / 3600)
  day_bucket = floor(txn.timestamp_unix / 86400)

  // All Redis operations sent as a pipeline (single round trip)
  redis.pipeline([
    // Card counters (1 hour window)
    ("INCR", "card:txn_count:{card_id}:{hour_bucket}", HOUR_TTL),
    ("INCRBY", "card:amount:{card_id}:{hour_bucket}", txn.amount_cents, HOUR_TTL),
    ("SADD", "card:merchants:{card_id}:{hour_bucket}", txn.merchant_id),
    ("EXPIRE", "card:merchants:{card_id}:{hour_bucket}", HOUR_TTL),

    // IP counters (1 hour)
    ("INCR", "ip:txn_count:{ip_address}:{hour_bucket}", HOUR_TTL),

    // Device counters (24 hour window)
    ("INCR", "device:txn_count:{device_id}:{day_bucket}", DAY_TTL),
  ])
```

---

## Section 6: Feedback Processing

### process_fraud_outcome()
**Purpose:** Handle confirmed fraud/legitimate outcome, update training data

**Parameters:**
- outcome_event: {txn_id, outcome, confirmed_by, confirmed_at}

**Returns:** void

**Algorithm:**
```
function process_fraud_outcome(outcome_event):
  // Find the original transaction with its features
  txn = db.query_one(
    "SELECT * FROM transactions WHERE txn_id = ?",
    [outcome_event.txn_id]
  )

  if txn == null:
    log_warning("Unknown txn_id in outcome: " + outcome_event.txn_id)
    return

  // Record the outcome
  db.update("transactions", {
    outcome: outcome_event.outcome,  // FRAUD or LEGITIMATE
    outcome_at: outcome_event.confirmed_at
  }, where_txn_id=outcome_event.txn_id)

  // Add to training dataset
  training_record = {
    txn_id: txn.txn_id,
    features: txn.features_at_time,  // Point-in-time features
    label: outcome_event.outcome,     // FRAUD = 1, LEGITIMATE = 0
    model_score: txn.fraud_score,
    decision: txn.decision,
    is_false_negative: (outcome_event.outcome == FRAUD and txn.decision == ALLOW),
    is_false_positive: (outcome_event.outcome == LEGITIMATE and txn.decision == BLOCK)
  }
  training_store.insert(training_record)

  // Update blocklist if confirmed fraud
  if outcome_event.outcome == FRAUD:
    redis.sadd("compromised_cards", txn.card_number)
    redis.sadd("fraud_devices", txn.device_id)
    log("Added card/device to blocklist after confirmed fraud: " + txn.txn_id)

  // Check if false negative rate is spiking (requires model retrain)
  recent_fn_rate = compute_recent_false_negative_rate(window_hours=24)
  if recent_fn_rate > 0.15:  // > 15% false negative rate = model needs attention
    alert_ml_team("False negative rate spike: " + recent_fn_rate)
```

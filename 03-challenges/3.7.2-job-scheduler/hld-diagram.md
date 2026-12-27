# HLD Diagrams: Distributed Job Scheduler

## Table of Contents
1. [System Overview](#1-system-overview)
2. [Job Lifecycle State Machine](#2-job-lifecycle-state-machine)
3. [Scheduler Architecture Detail](#3-scheduler-architecture-detail)
4. [Worker Pool Architecture](#4-worker-pool-architecture)
5. [Priority Queue System](#5-priority-queue-system)
6. [Dependency Resolution](#6-dependency-resolution)
7. [Failure and Retry Flow](#7-failure-and-retry-flow)
8. [Multi-Tenant Architecture](#8-multi-tenant-architecture)

---

## 1. System Overview

```mermaid
graph TB
  subgraph API_Layer["API Layer"]
    API[Job Scheduler API]
  end

  subgraph Control_Plane["Control Plane"]
    LEADER[Scheduler Leader process]
    ETCD[etcd - Leader election]
    TIMEOUT[Timeout Monitor]
  end

  subgraph Data_Layer["Data Layer"]
    PG[PostgreSQL - jobs + job_runs]
    KAFKA[Kafka - job execution queue]
    REDIS[Redis - rate limiting + caching]
  end

  subgraph Execution_Plane["Execution Plane"]
    WH[Worker Pool HIGH priority]
    WS[Worker Pool STANDARD]
    WB[Worker Pool BATCH]
  end

  API -->|CRUD jobs| PG
  LEADER -->|poll due jobs| PG
  LEADER -->|enqueue| KAFKA
  ETCD -->|leader lease| LEADER
  TIMEOUT -->|monitor stale runs| PG
  TIMEOUT -->|re-queue timed out| KAFKA

  KAFKA -->|consume HIGH| WH
  KAFKA -->|consume STANDARD| WS
  KAFKA -->|consume BATCH| WB

  WH -->|update run status| PG
  WS -->|update run status| PG
  WB -->|update run status| PG
```

**Key flow:** API stores jobs → Scheduler polls and enqueues → Workers claim and execute → DB updated with results.

---

## 2. Job Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> SCHEDULED : Job created with future run_at
  [*] --> PENDING : Job created for immediate run

  SCHEDULED --> PENDING : Scheduler enqueues at run_at time
  PENDING --> RUNNING : Worker claims job
  RUNNING --> SUCCEEDED : Handler returns success
  RUNNING --> FAILED : Handler throws exception
  RUNNING --> TIMED_OUT : Exceeds timeout_sec with no heartbeat

  FAILED --> PENDING : Retry scheduled (attempt <= max_retries)
  TIMED_OUT --> PENDING : Retry scheduled (attempt <= max_retries)

  FAILED --> PERMANENTLY_FAILED : No retries remaining
  TIMED_OUT --> PERMANENTLY_FAILED : No retries remaining

  SUCCEEDED --> SCHEDULED : For recurring jobs - compute next_run_at
```

**States:**
- SCHEDULED: Stored in DB, waiting for next_run_at
- PENDING: Enqueued in Kafka, waiting for worker
- RUNNING: Worker claimed it, executing now
- SUCCEEDED/FAILED/TIMED_OUT: Terminal states for this run
- PERMANENTLY_FAILED: Max retries exhausted, alert triggered

---

## 3. Scheduler Architecture Detail

```mermaid
graph TB
  subgraph Scheduler_Cluster["Scheduler Cluster 3 instances"]
    S1[Scheduler-1 LEADER active]
    S2[Scheduler-2 follower standby]
    S3[Scheduler-3 follower standby]
  end

  subgraph Lease_System["Leader Lease etcd"]
    LEASE[etcd lease key: scheduler-leader TTL: 30s]
  end

  subgraph Scheduling_Loop["Scheduling Loop runs every 1s"]
    POLL[Poll DB: next_run_at <= now]
    DEP[Check dependencies satisfied]
    ENQUEUE[Insert job_run, Publish to Kafka]
    UPDATE[Update next_run_at for recurring jobs]
  end

  S1 -->|holds lease| LEASE
  S2 -->|watches lease| LEASE
  S3 -->|watches lease| LEASE

  S1 -->|runs| POLL
  POLL --> DEP
  DEP --> ENQUEUE
  ENQUEUE --> UPDATE

  note over S2,S3: If lease expires, S2 or S3 acquires lease and becomes leader in < 30s
```

---

## 4. Worker Pool Architecture

```mermaid
graph LR
  subgraph Kafka_Topics["Kafka Topics by Priority"]
    KH[Topic: jobs-high 1-3 priority]
    KS[Topic: jobs-standard 4-7]
    KB[Topic: jobs-batch 8-10]
  end

  subgraph High_Pool["High Priority Worker Pool 50 pods"]
    WH1[Worker H1]
    WH2[Worker H2]
    WHN[Worker H...]
  end

  subgraph Standard_Pool["Standard Worker Pool 500 pods"]
    WS1[Worker S1]
    WS2[Worker S2]
    WSN[Worker S...]
  end

  subgraph Batch_Pool["Batch Worker Pool 2000 pods autoscaled"]
    WB1[Worker B1]
    WB2[Worker B2]
    WBN[Worker B...]
  end

  KH --> WH1
  KH --> WH2
  KH --> WHN

  KS --> WS1
  KS --> WS2
  KS --> WSN

  KB --> WB1
  KB --> WB2
  KB --> WBN
```

**Worker execution inside each pod:**
```
1. Pull job_run_id from Kafka
2. Claim via DB: UPDATE job_runs SET status=RUNNING WHERE run_id=? AND status=PENDING
3. If 0 rows affected: skip (already claimed)
4. Load job config from DB
5. Execute handler with timeout
6. Send heartbeats every 30s while running
7. Update job_run with result
8. ACK Kafka message
```

---

## 5. Priority Queue System

```mermaid
graph TB
  subgraph Job_Creation["Job Creation"]
    P1[priority=1 emergency webhook]
    P5[priority=5 weekly report]
    P9[priority=9 analytics batch]
  end

  subgraph Priority_Topics["Kafka Priority Topics"]
    TH[jobs-high 1-3 Low latency dedicated workers]
    TS[jobs-standard 4-7 Main worker pool]
    TB[jobs-batch 8-10 Background workers]
  end

  subgraph Worker_SLAs["Worker SLAs"]
    SH[High: start in < 1 second]
    SS[Standard: start in < 10 seconds]
    SB[Batch: start in < 5 minutes]
  end

  P1 --> TH
  P5 --> TS
  P9 --> TB

  TH --> SH
  TS --> SS
  TB --> SB
```

---

## 6. Dependency Resolution

```mermaid
graph LR
  subgraph Job_DAG["Job dependency graph"]
    A[Job A: Extract data]
    B[Job B: Transform depends on A]
    C[Job C: Load depends on B]
    D[Job D: Notify depends on C]
  end

  subgraph Resolution["Dependency resolution at scheduling time"]
    CHECK[Check: all depends_on jobs SUCCEEDED?]
    WAIT[Wait: re-check after 1 minute]
    ENQUEUE[Enqueue job for execution]
  end

  A -->|completes| CHECK
  CHECK -->|B depends on A: A succeeded| ENQUEUE
  ENQUEUE -->|B runs| B
  B -->|completes| CHECK
  CHECK -->|C depends on B: B succeeded| ENQUEUE
  ENQUEUE -->|C runs| C
  C -->|completes| CHECK
  CHECK -->|D depends on C: C succeeded| ENQUEUE
  ENQUEUE -->|D runs| D
```

**Dependency checking logic:**
```
function check_dependencies(job):
  if job.depends_on is empty: return READY
  
  for dep_job_id in job.depends_on:
    latest_run = get_latest_run(dep_job_id)
    if latest_run == null: return NOT_READY
    if latest_run.status != SUCCEEDED: return NOT_READY
  
  return READY
```

---

## 7. Failure and Retry Flow

```mermaid
sequenceDiagram
  participant K as Kafka
  participant W as Worker
  participant PG as PostgreSQL
  participant S as Scheduler

  W->>K: Pull run_id=abc
  W->>PG: Claim: UPDATE SET status=RUNNING
  PG-->>W: 1 row updated (claimed)
  W->>W: Execute handler...
  W->>W: Handler FAILS (exception)

  W->>PG: UPDATE job_runs SET status=FAILED, error=... attempt_num=1
  W->>PG: SELECT max_retries, retry_backoff FROM jobs WHERE job_id=?
  PG-->>W: max_retries=3, retry_backoff=EXPONENTIAL

  note over W: attempt_num (1) < max_retries (3), so retry

  W->>PG: INSERT job_runs {status=PENDING, attempt_num=2}
  W->>K: Publish to same priority topic with delay=60s

  note over K: Message available after 60s delay

  K-->>W: Deliver run_id=def (attempt 2)
  W->>W: Execute handler...
  W->>W: Handler SUCCEEDS

  W->>PG: UPDATE job_runs SET status=SUCCEEDED
  W->>K: ACK message
```

---

## 8. Multi-Tenant Architecture

```mermaid
graph TB
  subgraph Tenants["Tenants job namespaces"]
    T1[Tenant A: 1M jobs]
    T2[Tenant B: 500K jobs]
    T3[Tenant C: 50M jobs]
  end

  subgraph Isolation["Isolation mechanisms"]
    RL[Rate Limiting: N executions/min per tenant]
    QUOTA[Quota: max N concurrent executions per tenant]
    PG2[PostgreSQL: tenant_id column, row-level security]
  end

  subgraph Scheduling["Fair scheduling"]
    FAIR[Fair queue: round-robin across tenants]
  end

  T1 -->|jobs| RL
  T2 -->|jobs| RL
  T3 -->|jobs| RL

  RL --> QUOTA
  QUOTA --> FAIR
  FAIR --> PG2
```

**Quota enforcement:**
```sql
-- Before enqueueing a tenant's job:
SELECT COUNT(*) FROM job_runs 
WHERE tenant_id = ? AND status = 'RUNNING'

If count >= tenant.max_concurrent:
  delay enqueue by 10 seconds (don't block other tenants)
```

**Fair scheduling:** When multiple tenants have due jobs, alternate between them (round-robin) rather than processing one tenant's entire backlog first.

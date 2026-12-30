# Pseudocode & Algorithms: Enterprise LLM & RAG Copilot

## 1. Reciprocal Rank Fusion (RRF) & Re-Ranking Algorithm

```python
def reciprocal_rank_fusion(dense_results, sparse_results, k=60, top_n=100):
    """
    Combines ranked lists from Vector DB (Dense) and BM25 (Sparse)
    Time Complexity: O(N log N)
    """
    rrf_scores = {}

    # Process Dense Results
    for rank, doc in enumerate(dense_results):
        doc_id = doc['id']
        if doc_id not in rrf_scores:
            rrf_scores[doc_id] = {'doc': doc, 'score': 0.0}
        rrf_scores[doc_id]['score'] += 1.0 / (k + (rank + 1))

    # Process Sparse Results
    for rank, doc in enumerate(sparse_results):
        doc_id = doc['id']
        if doc_id not in rrf_scores:
            rrf_scores[doc_id] = {'doc': doc, 'score': 0.0}
        rrf_scores[doc_id]['score'] += 1.0 / (k + (rank + 1))

    # Sort merged documents by combined RRF score
    sorted_docs = sorted(rrf_scores.values(), key=lambda x: x['score'], reverse=True)
    return [item['doc'] for item in sorted_docs[:top_n]]
```

## 2. ACL Vector Retrieval Pre-Filter Construction

```python
def build_qdrant_rbac_filter(user_groups, tenant_id):
    """
    Constructs a payload pre-filter constraint for Qdrant ANN search
    The caller must also recheck current source permissions before using text.
    """
    return {
        "must": [
            {"key": "tenant_id", "match": {"value": tenant_id}},
            {"key": "allowed_groups", "match": {"any": user_groups}}
        ]
    }
```

## 3. Permission-aware answer assembly

```text
answer(principal, query):
    scope = resolve_current_scope_or_deny(principal)
    key = (scope.tenant, scope.policy_version, scope.group_set, query, model_version)
    cached = lookup(key)
    if cached and current_and_authorized(principal, cached.sources):
        return cached
    dense, sparse = parallel_search(query, mandatory_filter=scope)
    ranked = fuse_and_rerank(dense, sparse)
    passages = load_current_authorized_versions(principal, ranked)
    if insufficient_evidence(passages): return abstain()
    return generate_with_citations(limit_tokens(passages))
```

A permission service outage is a denial, never a signal to skip filtering. For user-specific grants, include the principal in the cache key or disable reuse across users.

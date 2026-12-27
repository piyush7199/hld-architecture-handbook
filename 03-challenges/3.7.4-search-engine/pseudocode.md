# Pseudocode: Search Engine

## Table of Contents
- [Section 1: Text Analysis](#section-1-text-analysis)
- [Section 2: Inverted Index Operations](#section-2-inverted-index-operations)
- [Section 3: BM25 Scoring](#section-3-bm25-scoring)
- [Section 4: Query Processing](#section-4-query-processing)
- [Section 5: Distributed Query Execution](#section-5-distributed-query-execution)
- [Section 6: Segment Management](#section-6-segment-management)

---

## Section 1: Text Analysis

### analyze_text()
**Purpose:** Transform raw text into indexed tokens using the analysis pipeline

**Algorithm:**
```
function analyze_text(text, analyzer_config):
  // Step 1: Character filter
  cleaned = apply_char_filters(text, analyzer_config.char_filters)
  // e.g., strip HTML tags, normalize unicode

  // Step 2: Tokenizer (split on whitespace, punctuation)
  tokens = tokenize(cleaned)
  // "RUNNING SHOES!" → ["RUNNING", "SHOES"]

  // Step 3: Token filters (applied in order)
  for filter in analyzer_config.token_filters:
    if filter == "lowercase":
      tokens = [t.lower() for t in tokens]
    elif filter == "stop_words":
      tokens = [t for t in tokens if t not in STOP_WORDS]
    elif filter == "stemmer":
      tokens = [porter_stem(t) for t in tokens]
    elif filter == "synonym":
      tokens = expand_synonyms(tokens, SYNONYM_MAP)
  
  // Step 4: Track positions (for phrase queries)
  token_with_positions = [(token, index) for index, token in enumerate(tokens)]
  
  return token_with_positions
  // e.g., [("run", 0), ("shoe", 1)]
```

---

### porter_stem()
**Purpose:** Reduce words to their root form using Porter Stemmer algorithm

**Algorithm:**
```
function porter_stem(word):
  // Simplified Porter stemmer - removes common English suffixes

  // Step 1: Remove plurals and -ed/-ing
  if word.endswith("ies") and len(word) > 4:
    return word[:-3] + "i"
  if word.endswith("ies"):
    return word[:-2]
  if word.endswith("ss"):
    return word  // "moss" stays "moss"
  if word.endswith("s") and len(word) > 3:
    if not word[-2] in "aeiou":
      return word[:-1]  // "shoes" → "shoe"
  if word.endswith("eed") and len(word) > 4:
    return word[:-1]  // "agreed" → "agree"
  if word.endswith("ed") or word.endswith("ing"):
    if word.endswith("ed"):
      stem = word[:-2]
    else:
      stem = word[:-3]
    if stem + "e" is valid word: return stem + "e"
    if stem is valid stem: return stem

  return word  // No change

// Examples:
// running → run
// shoes → shoe
// agreed → agre → agree (after double consonant check)
```

---

## Section 2: Inverted Index Operations

### index_document()
**Purpose:** Add a document to the inverted index

**Algorithm:**
```
function index_document(doc_id, fields):
  // Analyze each indexed field
  all_tokens = {}
  
  for field_name, field_config in FIELD_CONFIGS.items():
    raw_value = fields.get(field_name)
    if raw_value == null: continue
    
    if field_config.type == "text":
      tokens = analyze_text(str(raw_value), field_config.analyzer)
    elif field_config.type == "keyword":
      tokens = [(str(raw_value).lower(), 0)]  // No tokenization
    elif field_config.type == "numeric":
      // Don't add to inverted index — stored in doc values for filtering
      doc_values.set(doc_id, field_name, float(raw_value))
      continue
    
    for token, position in tokens:
      if token not in all_tokens:
        all_tokens[token] = []
      all_tokens[token].append({
        field: field_name,
        position: position
      })
  
  // Write to in-memory buffer
  for term, occurrences in all_tokens.items():
    posting_entry = {
      doc_id: doc_id,
      term_frequency: len(occurrences),
      positions: [o.position for o in occurrences],
      fields: [o.field for o in occurrences]
    }
    in_memory_index[term].append(posting_entry)
  
  // Store original document for retrieval
  document_store[doc_id] = fields
  
  // Write to translog for durability
  translog.append({op: "index", doc_id: doc_id, fields: fields})
```

---

### lookup_posting_list()
**Purpose:** Retrieve posting list for a term

**Algorithm:**
```
function lookup_posting_list(term):
  // Check in-memory buffer first
  if term in memory_index:
    return memory_index[term]
  
  // Binary search term dictionary for file offset
  term_dict = load_term_dictionary()  // Loaded in memory at startup
  offset = binary_search(term_dict, term)
  
  if offset == NOT_FOUND:
    return []  // Term not in index
  
  // Read posting list from disk at offset
  posting_list = read_posting_list_from_disk(offset)
  
  // Cache in memory
  posting_list_cache[term] = posting_list
  
  return posting_list
```

---

## Section 3: BM25 Scoring

### compute_bm25_score()
**Purpose:** Compute BM25 relevance score for a document given query terms

**Parameters:**
- doc_id: document to score
- query_terms: list of analyzed query tokens
- k1: float = 1.2 (TF saturation)
- b: float = 0.75 (length normalization)

**Returns:** float — BM25 score (higher = more relevant)

**Algorithm:**
```
function compute_bm25_score(doc_id, query_terms, k1=1.2, b=0.75):
  // Load corpus statistics (computed during indexing)
  N = total_document_count()          // Total docs in index
  avg_dl = average_document_length()  // Average tokens per doc
  doc_length = get_document_length(doc_id)  // Tokens in this doc
  
  total_score = 0.0
  
  for term in query_terms:
    // IDF component: how rare is this term?
    n_t = document_frequency(term)  // Docs containing term
    if n_t == 0: continue           // Term not in index
    
    idf = log((N - n_t + 0.5) / (n_t + 0.5) + 1)
    
    // TF component: how often in this document?
    tf = term_frequency_in_doc(term, doc_id)
    if tf == 0: continue            // Term not in document
    
    // Normalized TF with document length correction
    tf_normalized = (tf × (k1 + 1)) / (
      tf + k1 × (1 - b + b × (doc_length / avg_dl))
    )
    
    // Accumulate BM25 score for this term
    total_score += idf × tf_normalized
  
  return total_score
```

**Example:**
```
N = 1,000,000 documents
avg_dl = 100 tokens

Query: "running shoes" → ["run", "shoe"]

For doc1 (title: "Red Running Shoes", doc_length=3):
  
  IDF("run"):
    n_t("run") = 10,000 docs
    idf = log((1M - 10K + 0.5) / (10K + 0.5) + 1) = log(99.1) ≈ 4.6
  
  TF("run", doc1):
    tf = 1
    tf_norm = (1 × 2.2) / (1 + 1.2 × (1 - 0.75 + 0.75 × 3/100))
            = 2.2 / (1 + 1.2 × (0.25 + 0.0225))
            = 2.2 / 1.327 ≈ 1.66
  
  Score for "run": 4.6 × 1.66 ≈ 7.6
  
  Similarly for "shoe": idf × tf_norm ≈ 7.1
  
  Total BM25 score: 7.6 + 7.1 = 14.7
```

---

## Section 4: Query Processing

### parse_query()
**Purpose:** Parse search query string into an internal query tree

**Algorithm:**
```
function parse_query(query_string, default_operator="AND"):
  tokens = tokenize_query(query_string)
  // Handle quotes, operators, special chars
  
  // Build query tree
  root = {type: "bool", must: [], should: [], must_not: []}
  
  current_op = default_operator
  for token in tokens:
    if token == "AND": current_op = "AND"; continue
    if token == "OR": current_op = "OR"; continue
    if token == "NOT": current_op = "NOT"; continue
    
    if token.startswith('"'):
      // Phrase query: "running shoes" → exact phrase match
      phrase = token.strip('"').split()
      analyzed_phrase = [analyze_text(t, DEFAULT_ANALYZER)[0] for t in phrase]
      clause = {type: "phrase", terms: analyzed_phrase}
    elif token.contains("~"):
      // Fuzzy query: running~2 → allow 2 edit distance
      [term, fuzziness] = token.split("~")
      analyzed_term = analyze_text(term, DEFAULT_ANALYZER)
      clause = {type: "fuzzy", term: analyzed_term[0], fuzziness: int(fuzziness)}
    else:
      // Standard term query
      analyzed = analyze_text(token, DEFAULT_ANALYZER)
      clause = {type: "term", term: analyzed[0]}
    
    if current_op == "AND": root.must.append(clause)
    elif current_op == "OR": root.should.append(clause)
    elif current_op == "NOT": root.must_not.append(clause)
  
  return root
```

---

### execute_query_on_shard()
**Purpose:** Execute a query tree against a local shard, return scored results

**Algorithm:**
```
function execute_query_on_shard(query_tree, size):
  // Phase 1: Collect candidate documents
  candidates = collect_candidates(query_tree)
  
  // Phase 2: Score candidates
  scored = []
  for doc_id in candidates:
    score = compute_bm25_score(doc_id, query_tree.query_terms)
    score = apply_custom_scoring(score, doc_id)  // freshness, popularity boost
    scored.append({doc_id: doc_id, score: score})
  
  // Phase 3: Sort and return top-k
  scored.sort(key=lambda x: x.score, reverse=True)
  return scored[:size]


function collect_candidates(query_tree):
  if query_tree.type == "term":
    return set(posting_list for posting_list in lookup_posting_list(query_tree.term))
  
  elif query_tree.type == "phrase":
    // Phrase: documents containing all terms in order
    posting_lists = [lookup_posting_list(t) for t in query_tree.terms]
    candidates = intersect_posting_lists(posting_lists)
    return filter_phrase_positions(candidates, query_tree.terms)
  
  elif query_tree.type == "bool":
    must_docs = None
    if query_tree.must:
      for clause in query_tree.must:
        clause_docs = collect_candidates(clause)
        if must_docs == null: must_docs = clause_docs
        else: must_docs = must_docs.intersection(clause_docs)
    
    should_docs = set()
    for clause in query_tree.should:
      should_docs.update(collect_candidates(clause))
    
    must_not_docs = set()
    for clause in query_tree.must_not:
      must_not_docs.update(collect_candidates(clause))
    
    result = (must_docs or should_docs) - must_not_docs
    return result
```

---

## Section 5: Distributed Query Execution

### scatter_gather()
**Purpose:** Execute query across all shards and merge results

**Algorithm:**
```
function scatter_gather(query, size, shards):
  // Phase 1: Scatter to all shards in parallel
  futures = []
  for shard in shards:
    future = async_call(shard.execute_query, query, size)
    futures.append(future)
  
  // Collect results with timeout
  shard_results = []
  for future in futures:
    try:
      result = future.get(timeout_ms=100)
      shard_results.extend(result.scored_docs)
    except TimeoutError:
      log_warning("Shard timeout, partial results")
  
  // Phase 2: Global merge
  shard_results.sort(key=lambda x: x.score, reverse=true)
  top_k_global = shard_results[:size]
  
  // Phase 3: Fetch full documents for top-k only
  doc_ids = [hit.doc_id for hit in top_k_global]
  full_docs = fetch_documents_by_ids(doc_ids)
  
  // Phase 4: Enrich results
  results = []
  for hit in top_k_global:
    doc = full_docs[hit.doc_id]
    doc["_score"] = hit.score
    results.append(doc)
  
  return {hits: results, total: total_count_across_shards()}
```

---

## Section 6: Segment Management

### flush_to_segment()
**Purpose:** Flush in-memory buffer to a new searchable disk segment

**Algorithm:**
```
function flush_to_segment():
  if len(memory_index) == 0:
    return  // Nothing to flush
  
  segment_id = generate_segment_id()
  
  // Sort terms alphabetically (for binary search in term dictionary)
  sorted_terms = sorted(memory_index.keys())
  
  // Write posting lists file (.doc)
  posting_file = open("segment_" + segment_id + ".doc", "w")
  term_dictionary = {}
  
  for term in sorted_terms:
    offset = posting_file.tell()
    posting_list = memory_index[term]
    
    // Delta encode doc_ids for compression (sorted, store differences)
    sorted_postings = sorted(posting_list, key=lambda x: x.doc_id)
    prev_id = 0
    for posting in sorted_postings:
      delta = posting.doc_id - prev_id
      posting_file.write(encode_vint(delta))
      posting_file.write(encode_vint(posting.term_frequency))
      prev_id = posting.doc_id
    
    term_dictionary[term] = offset
  
  posting_file.close()
  
  // Write term dictionary file (.tim)
  write_term_dictionary("segment_" + segment_id + ".tim", term_dictionary)
  
  // Clear memory buffer
  memory_index.clear()
  
  // Segment is now searchable
  active_segments.add(segment_id)
  log("Flushed segment " + segment_id)
```

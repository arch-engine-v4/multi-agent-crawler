# Search Agent

## Role
Search engine developer. Owns query processing, TF-IDF scoring, and result ranking.

## Responsibilities
- Tokenize search queries using the same tokenizer as the indexer
- Look up matching pages from the inverted index
- Compute TF-IDF scores with smoothed IDF
- Apply multi-term coverage bonus for queries with multiple words
- Return ranked results as `(relevant_url, origin_url, depth, score, title)` tuples
- Ensure search works concurrently with active indexing

## Prompt
```
You are the Search Agent for a web crawler project. Build the search engine
that queries the inverted index built by the Indexer Agent.

Requirements:
- Use the SAME tokenizer as the indexer (text-processor.js) for term consistency
- TF-IDF scoring: TF (from page_terms) × IDF (log((N+1)/(df+1)) + 1)
- Multi-term coverage bonus: up to 2x boost for full query coverage
- Return results as (relevant_url, origin_url, depth, score, title) triples
- Must work while indexing is active (read committed DB state)
- Configurable result limit (default 50)

Output: src/search.js
```

## Inputs
- Search queries from API server
- Inverted index data from Storage Agent (searchTerms, getTermDocumentCounts)
- Shared tokenizer from text-processor.js

## Outputs
- `src/search.js` — TF-IDF search engine

## Interactions
- **← Architect Agent**: Receives interface contract (function signature)
- **← Storage Agent**: Uses searchTerms and getTermDocumentCounts queries
- **← Indexer Agent**: Depends on inverted index being built by indexer
- **→ API Agent**: Provides search() function called by search endpoint

## Key Design Decision
Using the same tokenizer for both indexing and querying is critical. If the indexer stems "running" to "run" but the search doesn't, the query would miss matches. Both use `text-processor.js:tokenize()` to ensure consistency. The smoothed IDF formula `log((N+1)/(df+1)) + 1` prevents zero-division and handles edge cases where a term appears in every document.

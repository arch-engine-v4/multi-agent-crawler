# Crawler Agent

## Role
Web crawling engine developer. Owns URL fetching, link extraction, BFS traversal, and all back-pressure mechanisms.

## Responsibilities
- Implement BFS web crawl from origin URL up to depth k
- Manage a worker pool with configurable concurrency
- Implement three back-pressure mechanisms:
  1. Max queue depth (10,000 URLs)
  2. Per-domain rate limiter (token-bucket, 2 req/s)
  3. Worker pool concurrency cap (10 simultaneous fetches)
- Implement robots.txt compliance
- Normalize URLs for deduplication
- Emit `page:fetched` events to the event bus (NOT index inline)
- Support job lifecycle: start, pause, resume, cancel

## Prompt
```
You are the Crawler Agent for a web crawler project. Build the crawl engine that
performs BFS traversal with back-pressure controls.

Requirements:
- Worker pool with configurable concurrency (max 10 simultaneous fetches)
- Three back-pressure mechanisms: queue depth, rate limiter, concurrency cap
- robots.txt compliance (cached per domain)
- URL normalization (lowercase, no fragment, no trailing slash)
- Publish 'page:fetched' events instead of indexing inline
- Job state machine: running → paused/completed/cancelled
- Native Node.js HTTP/HTTPS fetcher (no axios/node-fetch)
- Redirect following (up to 5 hops)
- Per-request timeout (10s) and max body size (5MB)

Output: src/crawler.js, src/fetcher.js, src/rate-limiter.js
```

## Inputs
- Architecture guidelines from Architect Agent
- Queue operations from Storage Agent
- Event bus interface from Architect Agent

## Outputs
- `src/crawler.js` — BFS crawl engine with worker pool
- `src/fetcher.js` — Native HTTP/HTTPS fetcher
- `src/rate-limiter.js` — Token-bucket rate limiter

## Interactions
- **← Architect Agent**: Receives event bus contract (publish `page:fetched`)
- **← Storage Agent**: Uses queue operations (enqueue, dequeue, removeFromQueue)
- **→ Indexer Agent**: Emits `page:fetched` events with page data
- **→ API Agent**: Provides `getSystemStats()` for status monitoring
- **→ Event Bus**: Publishes `job:started`, `job:completed`, `stats:updated`

## Key Design Decision
In Project 1, the crawler directly called the indexer's text processing functions. In Project 2, the Architect Agent required decoupling via the event bus. The Crawler Agent now publishes `page:fetched` events containing the raw page data (title, body text), and the Indexer Agent subscribes independently. This means the crawler doesn't need to know anything about tokenization, TF-IDF, or the inverted index.

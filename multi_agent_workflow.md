# Multi-Agent Workflow Documentation

## Overview

This project was built using a **7-agent AI development workflow**. Each agent was assigned a distinct domain of the system, with clear interfaces and responsibilities. The agents collaborated through defined contracts, and a human coordinator (the developer) made final design decisions, resolved conflicts, and integrated outputs.

The multi-agent approach was chosen because the system has natural domain boundaries — crawling, indexing, searching, storage, and presentation are logically independent concerns that benefit from specialized focus.

## Agent Definitions

| # | Agent | Domain | Primary Output |
|---|---|---|---|
| 1 | **Architect** | System design, interfaces, events | `event-bus.js`, architecture |
| 2 | **Storage** | Database schema, persistence | `db.js` |
| 3 | **Crawler** | Web fetching, BFS, back-pressure | `crawler.js`, `fetcher.js`, `rate-limiter.js` |
| 4 | **Indexer** | Text processing, inverted index | `indexer.js`, `text-processor.js` |
| 5 | **Search** | TF-IDF scoring, query processing | `search.js` |
| 6 | **API** | HTTP server, SSE, orchestration | `server.js` |
| 7 | **UI** | Dashboard design, client JS | `index.html`, `styles.css`, `app.js` |

Each agent's full description, prompt, inputs, outputs, and interactions are documented in the [`/agents/`](agents/) directory.

## Workflow Phases

### Phase 1: Architecture Design (Architect Agent)

The Architect Agent was engaged first to define the overall system structure. Its key contribution was the **event bus pattern** — instead of having the crawler directly call the indexer (as in Project 1), modules communicate through a central pub/sub event bus.

**Prompt given:**
> Design a system architecture for a single-machine web crawler with index and search. Decouple the crawler from the indexer using events. Define module boundaries, event contracts, and a boot sequence.

**Output:** Module dependency graph, event contract (`page:fetched`, `page:indexed`, `stats:updated`), boot sequence (DB → Indexer → SSE → Resume → Listen), `event-bus.js` implementation.

**Decision made:** Accepted the event-driven design because it enables independent testing and future replacement of subsystems (e.g., swapping the indexer for Elasticsearch without touching the crawler).

### Phase 2: Storage Layer (Storage Agent)

The Storage Agent designed the SQLite schema based on the Architect's data requirements.

**Prompt given:**
> Design the SQLite persistence layer. Tables: crawl_jobs, pages, queue, page_terms. Support deduplication, priority queueing, and resume after restart.

**Output:** `db.js` with full schema, CRUD operations, queue management, inverted index queries, and checkpoint logic.

**Decision made:** Used `INSERT OR IGNORE` with `UNIQUE(url, job_id)` for deduplication instead of in-memory Sets, ensuring correctness across restarts.

### Phase 3: Core Modules (Crawler + Indexer Agents, in parallel)

The Crawler and Indexer agents worked in parallel since their interface was already defined by the Architect (the `page:fetched` event contract).

**Crawler Agent prompt:**
> Build the BFS crawl engine with a worker pool (10 concurrent), three back-pressure mechanisms, robots.txt compliance, and `page:fetched` event emission.

**Indexer Agent prompt:**
> Build the indexing pipeline. Subscribe to `page:fetched` events, compute term frequencies with title boost, store in the inverted index, emit `page:indexed`.

**Decision made:** The Crawler Agent proposed inline indexing for simplicity, but the coordinator enforced the Architect's event-driven design for better separation of concerns.

### Phase 4: Search Engine (Search Agent)

The Search Agent built the query engine after the Indexer Agent defined the inverted index schema.

**Prompt given:**
> Build a TF-IDF search engine using the same tokenizer as the indexer. Support concurrent search during indexing. Apply smoothed IDF and coverage bonus.

**Output:** `search.js` with TF-IDF scoring, coverage bonus, and configurable limits.

**Decision made:** Used smoothed IDF `log((N+1)/(df+1)) + 1` to prevent zero-division edge cases.

### Phase 5: API Server (API Agent)

The API Agent orchestrated all modules and exposed them via HTTP.

**Prompt given:**
> Build a native node:http server with REST endpoints and SSE. Bridge the event bus to SSE clients. Implement the boot sequence.

**Output:** `server.js` with REST API, SSE endpoint, static file serving, and graceful shutdown.

**Decision made:** Added SSE (instead of P1's polling) for real-time dashboard updates, with automatic fallback to polling.

### Phase 6: Dashboard (UI Agent)

The UI Agent built the frontend last, once all API endpoints were defined.

**Prompt given:**
> Build a premium dark-mode dashboard with glassmorphism, SSE consumer, status bar, index form, search with debounce, and job management.

**Output:** `index.html`, `styles.css`, `app.js` with HSL color palette, Inter font, micro-animations, and responsive layout.

## Agent Interactions

```
Phase 1:  Architect ──────────────────────────────────────────────────┐
              │                                                         │
              ├── event contracts ──→ Crawler, Indexer, API              │
              ├── schema needs ────→ Storage                             │
              └── boot sequence ───→ API                                 │
                                                                        │
Phase 2:  Storage ──────────────────────────────────────────────────┐   │
              │                                                      │   │
              ├── queue API ────────→ Crawler                        │   │
              ├── term API ────────→ Indexer                         │   │
              └── search API ──────→ Search                          │   │
                                                                     │   │
Phase 3:  Crawler ←──── event-bus ────→ Indexer                     │   │
              │              │              │                        │   │
              │         page:fetched        │                        │   │
              │                        page:indexed                  │   │
                                                                     │   │
Phase 4:  Search ←──────── inverted index ──── Indexer              │   │
                                                                     │   │
Phase 5:  API ←── all modules ────→ SSE clients                     │   │
                                                                     │   │
Phase 6:  UI ←──── API endpoints + SSE ────→ Dashboard              │   │
```

## Key Design Decisions

### 1. Event-Driven Decoupling (Architect Agent)
**Problem:** In P1, the crawler directly called indexing functions, creating tight coupling.
**Decision:** Introduce an event bus. The crawler publishes `page:fetched`, the indexer subscribes.
**Rationale:** Independent testing, easier replacement, clearer ownership boundaries.

### 2. Database-Level Deduplication (Storage Agent)
**Problem:** How to prevent crawling the same URL twice, even across restarts.
**Decision:** `UNIQUE(url, job_id)` constraint with `INSERT OR IGNORE`.
**Rationale:** Database constraints survive restarts; in-memory Sets don't.

### 3. SSE Over Polling (API + UI Agents)
**Problem:** P1's 2-second polling creates latency and unnecessary traffic.
**Decision:** Use Server-Sent Events with fallback to polling.
**Rationale:** Instant updates, less network traffic, better UX.

### 4. Separate Indexer Module (Indexer Agent)
**Problem:** Indexing was embedded in the crawler in P1.
**Decision:** Create a new `indexer.js` module that subscribes to events.
**Rationale:** This is the most visible architectural improvement from the multi-agent approach — each agent's ownership naturally led to better separation of concerns.

## Evaluation

### What Worked Well
- **Clear boundaries**: Each agent could work on their module independently once interfaces were defined
- **Event bus**: Enabled parallel development of crawler and indexer
- **Agent specialization**: The Search Agent could focus purely on scoring algorithms without worrying about fetching or parsing

### What Could Be Improved
- **More agents**: A dedicated "Monitoring Agent" could own observability (metrics, logging, alerting)
- **Agent negotiation**: Agents should negotiate interfaces rather than having the Architect dictate them
- **Runtime multi-agent**: The current system could evolve into a true multi-agent runtime with each agent running as a separate process communicating via message queues

# Multi-Agent Web Crawler v2.0

A production-quality web crawler built with Node.js that exposes **index** and **search** capabilities through an HTTP API and a premium web dashboard. Built using a **multi-agent AI development workflow** with 7 specialized agents. Features event-driven architecture, back-pressure controls, persistent state, resume-after-interruption, and real-time SSE updates.

## Architecture

```
┌────────────────────────────────────────────────────────────────┐
│                     Web Dashboard (UI Agent)                    │
│     HTML/CSS/JS, SSE live updates, glassmorphism dark-mode     │
└─────────────────────────┬──────────────────────────────────────┘
                          │ HTTP + SSE
┌─────────────────────────▼──────────────────────────────────────┐
│                 API Server (API Agent)                          │
│  POST /api/index │ GET /api/search │ GET /api/events (SSE)     │
└────────┬─────────┴────────┬────────┴─────────┬─────────────────┘
         │                  │                  │
         │            ┌─────▼─────┐            │
         │            │ Event Bus │            │
         │            │ (Architect │            │
         │            │   Agent)  │            │
         │            └──┬────┬───┘            │
         │               │    │                │
┌────────▼──────┐  ┌─────▼────▼───┐  ┌────────▼─────────┐
│ Crawler Agent │  │ Indexer Agent │  │  Search Agent    │
│ - BFS traverse│  │ - Tokenize   │  │  - TF-IDF score  │
│ - Worker pool │──│ - Term freq  │──│  - Coverage bonus│
│ - Rate limit  │  │ - Inv. index │  │  - Ranked output │
│ - robots.txt  │  │              │  │                  │
└────────┬──────┘  └──────┬───────┘  └────────┬─────────┘
         │  page:fetched  │  page:indexed      │
         ├────────────────┤                    │
         │                │                    │
┌────────▼────────────────▼────────────────────▼────────┐
│              SQLite (Storage Agent)                    │
│  crawl_jobs │ pages │ queue │ page_terms               │
│  Periodic flush │ Resume on restart │ Dedup            │
└───────────────────────────────────────────────────────┘
```

**Event Flow:** `Crawler` fetches page → publishes `page:fetched` → `Indexer` subscribes, builds inverted index → publishes `page:indexed` → `SSE` pushes to dashboard

## Quick Start

### Prerequisites
- **Node.js** ≥ 18.0.0
- **npm**

### Installation
```bash
git clone <repository-url>
cd aia_hw2
npm install
```

### Run
```bash
npm start
```

Open **http://localhost:3600** in your browser.

### Development Mode (auto-restart on changes)
```bash
npm run dev
```

## Features

### Core Capabilities

| Feature | Details |
|---|---|
| **Index** | BFS crawl from a URL to configurable depth (0–10) |
| **Search** | TF-IDF ranked search across all indexed pages |
| **Back-pressure** | Max queue (10K), per-domain rate limit (2 req/s), max concurrency (10) |
| **Persistence** | SQLite-backed queue and index — survives restarts |
| **Resume** | On restart, pending items are restored and crawling resumes |
| **robots.txt** | Fetches and respects per-domain `robots.txt` |
| **Deduplication** | DB unique constraint prevents duplicate crawls |
| **SSE Updates** | Real-time push to dashboard via Server-Sent Events |

### API Endpoints

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/index` | Start a crawl job `{ origin, depth }` |
| `GET` | `/api/search?q=` | Search indexed pages |
| `GET` | `/api/status` | System status (queue, fetches, rate limiter) |
| `GET` | `/api/jobs` | List all crawl jobs |
| `GET` | `/api/jobs/:id` | Get specific job details |
| `POST` | `/api/jobs/:id/pause` | Pause a running job |
| `POST` | `/api/jobs/:id/resume` | Resume a paused job |
| `POST` | `/api/jobs/:id/cancel` | Cancel a job |
| `GET` | `/api/events` | SSE stream for real-time updates |

### Web Dashboard

- **Start Crawl** — URL input + depth selector with +/- buttons
- **Search** — debounced query input with ranked results (score badges)
- **System Status** — live queue depth, active fetches, pages indexed, engine status
- **Jobs List** — progress bars, status badges, pause/resume/cancel
- **Real-time** — SSE-powered live updates with fallback polling

## Multi-Agent Workflow

This project was developed using 7 specialized AI agents:

| Agent | Responsibility | Files |
|---|---|---|
| Architect | System design, event bus | `event-bus.js` |
| Storage | Database schema, persistence | `db.js` |
| Crawler | BFS engine, back-pressure | `crawler.js`, `fetcher.js`, `rate-limiter.js` |
| Indexer | Text processing, inverted index | `indexer.js`, `text-processor.js` |
| Search | TF-IDF scoring | `search.js` |
| API | HTTP server, SSE | `server.js` |
| UI | Dashboard design | `index.html`, `styles.css`, `app.js` |

See [`multi_agent_workflow.md`](multi_agent_workflow.md) for the complete workflow documentation and [`agents/`](agents/) for individual agent descriptions.

## Design Decisions

### Why Event-Driven? (New in v2.0)
In v1, the crawler directly called indexing functions. In v2, the Architect Agent designed an event bus to decouple them. The crawler publishes `page:fetched` events; the indexer subscribes independently. This enables:
- Independent testing of each subsystem
- Parallel development (crawler and indexer work simultaneously)
- Easy replacement (swap indexer for Elasticsearch without touching crawler)

### Search During Active Indexing
The search engine reads the same SQLite database that the indexer writes to. Since `sql.js` runs in-process and operations are synchronous between event loop ticks, search results update in real-time as pages are indexed. SSE pushes notify the dashboard when new pages are indexed.

### Three Back-Pressure Mechanisms
1. **Queue depth limit** (10,000 URLs) — stops enqueuing when frontier grows too large
2. **Per-domain rate limiter** — token-bucket at 2 requests/second per domain
3. **Concurrency cap** (10 simultaneous fetches) — caps in-flight HTTP requests

### Resume After Interruption
On startup: load SQLite from disk → reset stuck `processing` items to `pending` → resume crawl loop.

## Project Structure

```
aia_hw2/
├── agents/                   # Agent description files (7 agents)
│   ├── architect.md
│   ├── storage.md
│   ├── crawler.md
│   ├── indexer.md
│   ├── search.md
│   ├── api.md
│   └── ui.md
├── src/
│   ├── server.js             # API server + SSE (API Agent)
│   ├── crawler.js            # BFS crawl engine (Crawler Agent)
│   ├── indexer.js            # Text indexing pipeline (Indexer Agent)
│   ├── search.js             # TF-IDF search (Search Agent)
│   ├── db.js                 # SQLite persistence (Storage Agent)
│   ├── fetcher.js            # Native HTTP fetcher (Crawler Agent)
│   ├── rate-limiter.js       # Token-bucket limiter (Crawler Agent)
│   ├── text-processor.js     # Tokenization + TF (Indexer Agent)
│   └── event-bus.js          # Pub/sub event bus (Architect Agent)
├── public/
│   ├── index.html            # Dashboard HTML (UI Agent)
│   ├── styles.css            # Premium dark-mode CSS (UI Agent)
│   └── app.js                # Client-side JS + SSE (UI Agent)
├── data/                     # SQLite database (auto-created)
├── package.json
├── product_prd.md            # Product requirements
├── readme.md                 # This file
├── recommendation.md         # Production deployment advice
└── multi_agent_workflow.md   # Multi-agent workflow documentation
```

## Dependencies

Only **two** runtime dependencies (everything else uses native `node:*` modules):

| Package | Purpose | Why Not Native? |
|---|---|---|
| `sql.js` | Pure-JS SQLite | No built-in database in Node.js |
| `cheerio` | HTML parsing + link extraction | DOM parsing from scratch is impractical |

## License

MIT

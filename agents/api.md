# API Agent

## Role
HTTP server developer. Owns the REST API, SSE endpoint, static file serving, and module orchestration at boot time.

## Responsibilities
- Create the HTTP server using native `node:http` (no Express)
- Implement REST endpoints for index, search, status, and job management
- Implement Server-Sent Events (SSE) endpoint for real-time dashboard updates
- Bridge the event bus to SSE clients (forward page:indexed, stats:updated, etc.)
- Serve static files from `public/` directory
- Orchestrate the boot sequence: DB → Indexer → SSE → Resume → Listen
- Handle CORS, JSON parsing, port conflicts, and graceful shutdown

## Prompt
```
You are the API Agent for a web crawler project. Build the HTTP server that
exposes REST endpoints and SSE streams using native Node.js modules.

Requirements:
- Native node:http server (no Express, no Koa)
- REST: POST /api/index, GET /api/search, GET /api/status, GET /api/jobs, job management
- SSE: GET /api/events — stream events from the event bus to connected clients
- Static file server for public/ directory with path traversal protection
- Boot sequence: initDB → initIndexer → initSSE → resumeCrawls → server.listen
- CORS headers on all responses
- Graceful shutdown: stop crawler, save DB, close server

Output: src/server.js
```

## Inputs
- Module APIs from all other agents (startCrawl, search, getSystemStats, etc.)
- Event bus from Architect Agent (subscribe to forward events)
- SSE client management requirements from UI Agent

## Outputs
- `src/server.js` — Complete HTTP server with REST + SSE

## Interactions
- **← Architect Agent**: Receives boot sequence and event bridge design
- **← Crawler Agent**: Calls startCrawl, pauseJob, resumeJob, cancelJob, getSystemStats
- **← Search Agent**: Calls search()
- **← Storage Agent**: Calls getAllJobs, getJob, getPageCount
- **← Indexer Agent**: Calls initIndexer(), getIndexerStats()
- **→ UI Agent**: Serves dashboard files, provides SSE stream
- **→ Event Bus**: Subscribes to events and forwards to SSE clients

## Key Design Decision
Adding SSE (Server-Sent Events) in Project 2 replaces the 2-second polling interval from Project 1. SSE provides real-time push updates to the dashboard — when a page is indexed or a job completes, the client receives the update instantly. The implementation includes automatic reconnection and a fallback to polling if SSE disconnects.

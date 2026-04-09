# Product Requirements Document — Multi-Agent Web Crawler

## Overview

A web crawler system that exposes two core capabilities — **index** and **search** — through an HTTP API and a web dashboard. Built using a **multi-agent AI development workflow** where 7 specialized agents each own a distinct subsystem. Designed for large-scale crawling on a single machine with controlled resource usage, persistent state, real-time search over indexed content, and live dashboard updates via Server-Sent Events.

## Problem Statement

Given a URL, the system must crawl linked pages up to a configurable depth, index their content, and support full-text search across all indexed pages. The system must handle scale gracefully through back-pressure mechanisms and survive interruptions without losing progress. Search must work concurrently with active indexing.

## Core Requirements

### R1: Index (`POST /api/index`)

| Requirement | Details |
|---|---|
| **Input** | `origin` (URL), `depth` (integer k, 0–10) |
| **Behavior** | BFS crawl from origin, discovering links up to k hops away |
| **Deduplication** | Never crawl the same URL twice within a job (DB unique constraint) |
| **Back-pressure** | Max queue depth (10,000), per-domain rate limit (2 req/s), max concurrent fetches (10) |
| **Persistence** | Queue and crawl state stored in SQLite; resume after restart |
| **Compliance** | Respect `robots.txt` per domain |
| **Output** | Job ID, status tracking, progress metrics |
| **Decoupling** | Crawler emits `page:fetched` events; Indexer subscribes independently |

### R2: Search (`GET /api/search`)

| Requirement | Details |
|---|---|
| **Input** | `query` (string), optional `limit` |
| **Behavior** | Tokenize query, search inverted index, rank by TF-IDF score |
| **Output** | List of `(relevant_url, origin_url, depth)` triples with scores |
| **Concurrency** | Must work while indexing is active |
| **Relevancy** | TF-IDF scoring with title boost (3x weight) and multi-term coverage bonus (up to 2x) |

### R3: Web Dashboard

| Requirement | Details |
|---|---|
| **Index panel** | URL input + depth selector to start crawl jobs |
| **Search panel** | Query input with ranked results table |
| **Status bar** | Live queue depth, active fetches, pages indexed, engine status |
| **Job management** | List jobs with progress, pause/resume/cancel controls |
| **Live updates** | Server-Sent Events (SSE) with fallback to polling |

### R4: Persistence & Resume

| Requirement | Details |
|---|---|
| **Storage** | SQLite database at `data/crawler.db` (via sql.js) |
| **Durability** | Periodic flush to disk (every 5s + every 50 pages) |
| **Resume** | On startup, pending queue items are restored and crawling resumes |

### R5: Multi-Agent Architecture

| Requirement | Details |
|---|---|
| **Agents** | 7 specialized agents: Architect, Storage, Crawler, Indexer, Search, API, UI |
| **Communication** | Event bus (pub/sub) decouples crawler from indexer |
| **Documentation** | Each agent has a description file under `/agents/` |
| **Workflow** | Documented in `multi_agent_workflow.md` |

## Non-Functional Requirements

| Category | Requirement |
|---|---|
| **Performance** | 10 concurrent fetches, efficient inverted index queries |
| **Scalability** | Large crawls on single machine; back-pressure prevents overload |
| **Reliability** | Graceful shutdown, persistent state, error recovery per page |
| **Usability** | Premium dark-mode dashboard, sub-second search, SSE live updates |
| **Security** | Path traversal prevention, URL validation |
| **Dependencies** | Minimal — only sql.js + cheerio; native Node.js for everything else |

## User Stories

1. **As a user**, I want to submit a URL and depth to start crawling, so that I can build a searchable index of web content.
2. **As a user**, I want to search indexed pages in real-time, so that I can find relevant content even while crawling is in progress.
3. **As a user**, I want to see system status (queue depth, active fetches), so that I can understand the load and pace of crawling.
4. **As a user**, I want to pause, resume, or cancel crawl jobs, so that I can manage system resources.
5. **As a user**, I want the system to resume crawling after a restart, so that I don't lose progress on large crawls.
6. **As a user**, I want real-time dashboard updates via SSE, so that I see changes instantly without manual refresh.

## Technical Architecture

See [readme.md](readme.md) for detailed architecture diagram, API reference, and design decisions.

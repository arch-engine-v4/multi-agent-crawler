// src/server.js — HTTP API server with SSE support
// Designed by: API Agent
//
// Orchestrates all modules at startup and exposes REST endpoints.
// New in P2: Server-Sent Events (SSE) endpoint at /api/events for
// real-time dashboard updates, replacing the 2s polling from P1.
//
// Boot sequence (designed by Architect Agent):
// 1. Initialize database (Storage Agent)
// 2. Initialize indexer (Indexer Agent) — subscribes to event bus
// 3. Resume pending crawls (Crawler Agent)
// 4. Start HTTP server (API Agent)

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { initDB, closeDB, getAllJobs, getJob, getPageCount, getQueueDepth } from './db.js';
import { startCrawl, resumeCrawls, pauseJob, resumeJob, cancelJob, getSystemStats, stopCrawler } from './crawler.js';
import { initIndexer, getIndexerStats } from './indexer.js';
import { search } from './search.js';
import bus from './event-bus.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '..', 'public');
const PORT = process.env.PORT || 3600;

// ─── SSE Client Management ─────────────────────────────────

const sseClients = new Set();
let sseStatsInterval = null;
let isShuttingDown = false;

function broadcastSSE(event, data) {
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(message);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Subscribe to event bus and forward to SSE clients
function initSSE() {
  bus.subscribe('page:indexed', (data) => {
    broadcastSSE('page:indexed', data);
  });

  bus.subscribe('stats:updated', (data) => {
    broadcastSSE('stats:updated', data);
  });

  bus.subscribe('job:started', (data) => {
    broadcastSSE('job:started', data);
  });

  bus.subscribe('job:completed', (data) => {
    broadcastSSE('job:completed', data);
  });

  bus.subscribe('job:paused', (data) => {
    broadcastSSE('job:paused', data);
  });

  bus.subscribe('job:resumed', (data) => {
    broadcastSSE('job:resumed', data);
  });

  bus.subscribe('job:cancelled', (data) => {
    broadcastSSE('job:cancelled', data);
  });

  // Periodic stats broadcast every 2s for SSE clients
  sseStatsInterval = setInterval(() => {
    if (!isShuttingDown && sseClients.size > 0) {
      try {
        broadcastSSE('stats:updated', getSystemStats());
      } catch { /* DB may be closed */ }
    }
  }, 2000);
}

// ─── Port Conflict Resolution ───────────────────────────────

function killProcessOnPort(port) {
  try {
    if (process.platform === 'win32') {
      const result = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf-8' });
      const lines = result.trim().split('\n');
      const pids = new Set();
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const pid = parts[parts.length - 1];
        if (pid && pid !== '0' && pid !== String(process.pid)) pids.add(pid);
      }
      for (const pid of pids) {
        try { execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' }); } catch {}
      }
    } else {
      execSync(`lsof -ti:${port} | xargs kill -9 2>/dev/null || true`, { stdio: 'ignore' });
    }
    console.log(`[Server] Killed previous process on port ${port}`);
    return true;
  } catch {
    return false;
  }
}

// ─── Static File Serving ────────────────────────────────────

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function serveStatic(res, urlPath) {
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  const filePath = resolve(PUBLIC_DIR, urlPath.slice(1));

  // Security: prevent path traversal
  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  if (!existsSync(filePath)) {
    const indexPath = resolve(PUBLIC_DIR, 'index.html');
    if (existsSync(indexPath)) {
      const content = readFileSync(indexPath, 'utf-8');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(content);
    } else {
      sendJson(res, 404, { error: 'Not found' });
    }
    return;
  }

  const ext = extname(filePath);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': mimeType });
  res.end(content);
}

// ─── JSON Helpers ───────────────────────────────────────────

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(data));
}

// ─── Route Handler ──────────────────────────────────────────

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  try {
    // ── SSE Endpoint ──────────────────────────────────────
    if (method === 'GET' && path === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });

      // Send initial stats
      res.write(`event: stats:updated\ndata: ${JSON.stringify(getSystemStats())}\n\n`);

      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // ── POST /api/index ─────────────────────────────────
    if (method === 'POST' && path === '/api/index') {
      const body = await parseBody(req);
      const { origin, depth } = body;

      if (!origin || typeof origin !== 'string') {
        return sendJson(res, 400, { error: 'Missing required field: origin (URL string)' });
      }

      const maxDepth = parseInt(depth, 10);
      if (isNaN(maxDepth) || maxDepth < 0 || maxDepth > 10) {
        return sendJson(res, 400, { error: 'depth must be an integer between 0 and 10' });
      }

      const jobId = startCrawl(origin, maxDepth);
      return sendJson(res, 201, {
        job_id: jobId,
        message: `Crawl job #${jobId} started`,
        origin,
        depth: maxDepth,
      });
    }

    // ── GET /api/search ─────────────────────────────────
    if (method === 'GET' && path === '/api/search') {
      const query = url.searchParams.get('q') || '';
      const limit = parseInt(url.searchParams.get('limit') || '50', 10);

      if (!query.trim()) {
        return sendJson(res, 400, { error: 'Missing required query parameter: q' });
      }

      const results = search(query, limit);
      return sendJson(res, 200, {
        query,
        total: results.length,
        results,
      });
    }

    // ── GET /api/status ─────────────────────────────────
    if (method === 'GET' && path === '/api/status') {
      const stats = getSystemStats();
      const indexerStats = getIndexerStats();
      return sendJson(res, 200, { ...stats, indexer: indexerStats });
    }

    // ── GET /api/jobs ───────────────────────────────────
    if (method === 'GET' && path === '/api/jobs') {
      const jobs = getAllJobs();
      const enriched = jobs.map(job => ({
        ...job,
        queue_depth: getQueueDepth(job.id),
      }));
      return sendJson(res, 200, { jobs: enriched });
    }

    // ── GET /api/jobs/:id ───────────────────────────────
    if (method === 'GET' && path.match(/^\/api\/jobs\/\d+$/)) {
      const id = parseInt(path.split('/').pop(), 10);
      const job = getJob(id);
      if (!job) return sendJson(res, 404, { error: 'Job not found' });
      job.queue_depth = getQueueDepth(id);
      job.page_counts = getPageCount(id);
      return sendJson(res, 200, job);
    }

    // ── POST /api/jobs/:id/pause ────────────────────────
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/pause$/)) {
      const id = parseInt(path.split('/')[3], 10);
      pauseJob(id);
      return sendJson(res, 200, { message: `Job #${id} paused` });
    }

    // ── POST /api/jobs/:id/resume ───────────────────────
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/resume$/)) {
      const id = parseInt(path.split('/')[3], 10);
      resumeJob(id);
      return sendJson(res, 200, { message: `Job #${id} resumed` });
    }

    // ── POST /api/jobs/:id/cancel ───────────────────────
    if (method === 'POST' && path.match(/^\/api\/jobs\/\d+\/cancel$/)) {
      const id = parseInt(path.split('/')[3], 10);
      cancelJob(id);
      return sendJson(res, 200, { message: `Job #${id} cancelled` });
    }

    // ── Static Files ────────────────────────────────────
    if (method === 'GET') {
      return serveStatic(res, path);
    }

    sendJson(res, 404, { error: 'Not found' });

  } catch (err) {
    console.error('[Server] Error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
}

// ─── Server Bootstrap ───────────────────────────────────────

async function main() {
  console.log('═══════════════════════════════════════════');
  console.log('  Multi-Agent Web Crawler v2.0 — Starting');
  console.log('═══════════════════════════════════════════');

  // 1. Initialize database (Storage Agent)
  await initDB();

  // 2. Initialize indexer (Indexer Agent) — subscribes to event bus
  initIndexer();

  // 3. Initialize SSE bridge (API Agent → event bus → SSE clients)
  initSSE();

  // 4. Resume any pending crawls from previous session (Crawler Agent)
  resumeCrawls();

  // 5. Create HTTP server
  const server = http.createServer(handleRequest);

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`\n[Server] Port ${PORT} is already in use. Killing old process...`);
      if (killProcessOnPort(PORT)) {
        setTimeout(() => {
          console.log('[Server] Retrying...');
          server.listen(PORT);
        }, 1500);
      } else {
        console.error(`[Server] Could not free port ${PORT}. Try: npx kill-port ${PORT}`);
        process.exit(1);
      }
    } else {
      console.error('[Server] Error:', err);
      process.exit(1);
    }
  });

  server.listen(PORT, () => {
    console.log(`\n  🌐 Dashboard: http://localhost:${PORT}`);
    console.log(`  📡 API:       http://localhost:${PORT}/api`);
    console.log(`  📺 SSE:       http://localhost:${PORT}/api/events`);
    console.log(`\n  API Endpoints:`);
    console.log(`    POST /api/index      — Start crawling`);
    console.log(`    GET  /api/search?q=  — Search pages`);
    console.log(`    GET  /api/status     — System status`);
    console.log(`    GET  /api/jobs       — List all jobs`);
    console.log(`    GET  /api/events     — SSE live stream`);
    console.log('═══════════════════════════════════════════\n');
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('\n[Server] Shutting down gracefully...');
    isShuttingDown = true;
    if (sseStatsInterval) clearInterval(sseStatsInterval);
    // Close all SSE connections
    for (const client of sseClients) {
      try { client.end(); } catch {}
    }
    sseClients.clear();
    stopCrawler();
    closeDB();
    server.close(() => {
      console.log('[Server] Done');
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});

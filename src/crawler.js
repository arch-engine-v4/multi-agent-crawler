// src/crawler.js — Core crawling engine with BFS, worker pool, and back-pressure
// Designed by: Crawler Agent
//
// Key architectural difference from Project 1:
// In P1, the crawler directly parsed HTML and built the inverted index.
// In P2 (multi-agent), the crawler ONLY fetches pages and extracts links,
// then publishes a 'page:fetched' event via the event bus. The Indexer Agent's
// module (indexer.js) subscribes to this event and handles text processing
// independently. This decoupling was designed by the Architect Agent.
//
// Back-pressure mechanisms (3 levels):
// 1. Max queue depth (10,000) — stops enqueuing when frontier too large
// 2. Per-domain rate limiter — token-bucket at 2 req/s per domain
// 3. Worker pool concurrency cap — max 10 simultaneous fetches

import * as cheerio from 'cheerio';
import { URL } from 'node:url';
import { fetchUrl, fetchRobotsTxt } from './fetcher.js';
import { RateLimiter } from './rate-limiter.js';
import bus from './event-bus.js';
import {
  createJob, updateJobStatus, updateJobProgress,
  insertPage, markPageFailed,
  enqueue, dequeue, removeFromQueue, getQueueDepth,
  getProcessingCount, getPageCount,
  isPageCrawled, resetProcessingToQueue, clearJobQueue, getDB, saveToDisk
} from './db.js';

// ─── Configuration ──────────────────────────────────────────

const CONFIG = {
  maxConcurrency: 10,        // Max simultaneous fetches (worker pool size)
  maxQueueDepth: 10_000,     // Back-pressure: max items in queue
  tokensPerSecond: 2,        // Per-domain rate limit
  maxBurst: 5,               // Token bucket burst capacity
  fetchTimeout: 10_000,      // 10s per-request timeout
  saveInterval: 50,          // Save DB to disk every N pages crawled
};

// ─── Crawler State ──────────────────────────────────────────

const rateLimiter = new RateLimiter(CONFIG.tokensPerSecond, CONFIG.maxBurst);
const robotsCache = new Map();   // domain → Set<disallowedPaths>
let activeFetches = 0;
let isRunning = false;
let crawlLoop = null;
let totalCrawledSinceLastSave = 0;

// ─── Public API ─────────────────────────────────────────────

/**
 * Start a new crawl job.
 * @param {string} origin - Starting URL
 * @param {number} maxDepth - Maximum crawl depth (hops from origin)
 * @returns {number} - Job ID
 */
export function startCrawl(origin, maxDepth) {
  let normalizedOrigin;
  try {
    normalizedOrigin = normalizeUrl(origin);
  } catch {
    throw new Error(`Invalid URL: ${origin}`);
  }

  const jobId = createJob(normalizedOrigin, maxDepth);
  const domain = extractDomain(normalizedOrigin);

  // Seed the queue with the origin URL
  enqueue(normalizedOrigin, jobId, 0, domain);
  insertPage(normalizedOrigin, jobId, 0);

  console.log(`[Crawler] Job #${jobId} started: ${normalizedOrigin} (depth: ${maxDepth})`);

  // Publish event for other agents to react
  bus.publish('job:started', { jobId, origin: normalizedOrigin, maxDepth });

  // Start the crawl loop if not already running
  if (!isRunning) {
    startCrawlLoop();
  }

  return jobId;
}

/**
 * Resume crawls on startup (for pending queue items from previous session).
 */
export function resumeCrawls() {
  resetProcessingToQueue();
  const pendingCount = getQueueDepth();
  if (pendingCount > 0) {
    console.log(`[Crawler] Resuming with ${pendingCount} pending URLs in queue`);
    startCrawlLoop();
  }
}

/**
 * Pause a specific crawl job.
 */
export function pauseJob(jobId) {
  updateJobStatus(jobId, 'paused');
  console.log(`[Crawler] Job #${jobId} paused`);
  bus.publish('job:paused', { jobId });
}

/**
 * Resume a paused crawl job.
 */
export function resumeJob(jobId) {
  updateJobStatus(jobId, 'running');
  console.log(`[Crawler] Job #${jobId} resumed`);
  bus.publish('job:resumed', { jobId });
  if (!isRunning) {
    startCrawlLoop();
  }
}

/**
 * Cancel a crawl job and clear its queue.
 */
export function cancelJob(jobId) {
  updateJobStatus(jobId, 'cancelled');
  clearJobQueue(jobId);
  console.log(`[Crawler] Job #${jobId} cancelled`);
  bus.publish('job:cancelled', { jobId });
}

/**
 * Get current system stats for monitoring.
 */
export function getSystemStats() {
  return {
    isRunning,
    activeFetches,
    maxConcurrency: CONFIG.maxConcurrency,
    queueDepth: getQueueDepth(),
    processingCount: getProcessingCount(),
    maxQueueDepth: CONFIG.maxQueueDepth,
    rateLimitWaiters: rateLimiter.getTotalWaiters(),
    rateLimiter: rateLimiter.getStats(),
    config: { ...CONFIG },
  };
}

/**
 * Graceful shutdown — stop the crawl loop.
 */
export function stopCrawler() {
  isRunning = false;
  if (crawlLoop) {
    clearTimeout(crawlLoop);
    crawlLoop = null;
  }
  console.log('[Crawler] Stopped');
}

// ─── Worker Pool / Crawl Loop ───────────────────────────────

function startCrawlLoop() {
  isRunning = true;
  processTick();
}

function processTick() {
  if (!isRunning) return;

  // Dequeue items up to available concurrency slots
  const available = CONFIG.maxConcurrency - activeFetches;
  if (available <= 0) {
    crawlLoop = setTimeout(processTick, 100);
    return;
  }

  const items = dequeue(available);

  if (items.length === 0) {
    if (activeFetches === 0) {
      const remaining = getQueueDepth();
      if (remaining === 0) {
        finishCompletedJobs();
        isRunning = false;
        console.log('[Crawler] All jobs complete');
        bus.publish('stats:updated', getSystemStats());
        return;
      }
    }
    crawlLoop = setTimeout(processTick, 200);
    return;
  }

  // Dispatch each item to a worker (async fetch)
  for (const item of items) {
    processQueueItem(item).catch(err => {
      console.error(`[Crawler] Error processing ${item.url}:`, err.message);
    });
  }

  // Continue the tick loop
  crawlLoop = setTimeout(processTick, 50);
}

async function processQueueItem(item) {
  const { id, url, job_id: jobId, depth, domain } = item;
  activeFetches++;

  try {
    // Dedup check
    if (isPageCrawled(url, jobId)) {
      removeFromQueue(id);
      return;
    }

    // Check job status (might be paused or cancelled)
    const db = getDB();
    const jobResult = db.exec(`SELECT status, max_depth FROM crawl_jobs WHERE id = ?`, [jobId]);
    if (jobResult.length === 0) { removeFromQueue(id); return; }

    const jobStatus = jobResult[0].values[0][0];
    const maxDepth = jobResult[0].values[0][1];

    if (jobStatus === 'paused') {
      db.run(`UPDATE queue SET status = 'pending' WHERE id = ?`, [id]);
      return;
    }
    if (jobStatus === 'cancelled') {
      removeFromQueue(id);
      return;
    }

    // Rate limit per domain
    await rateLimiter.acquire(domain);

    // Check robots.txt
    if (!(await isAllowedByRobots(url, domain))) {
      removeFromQueue(id);
      const pageId = insertPage(url, jobId, depth);
      markPageFailed(pageId);
      return;
    }

    // Fetch the page
    const response = await fetchUrl(url, { timeout: CONFIG.fetchTimeout });

    if (response.statusCode !== 200) {
      removeFromQueue(id);
      const pageId = insertPage(url, jobId, depth);
      markPageFailed(pageId);
      return;
    }

    // Only process HTML
    const contentType = response.headers['content-type'] || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      removeFromQueue(id);
      return;
    }

    // Parse HTML
    const $ = cheerio.load(response.body);

    // Extract title and text
    const title = $('title').first().text().trim() || '';
    $('script, style, nav, footer, header').remove();
    const bodyText = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 10_000);

    // Store page content
    const pageId = insertPage(url, jobId, depth);
    if (pageId) {
      // ★ KEY CHANGE from P1: publish event instead of indexing inline
      bus.publish('page:fetched', {
        pageId,
        url,
        jobId,
        depth,
        title,
        bodyText,
      });
    }

    // Extract and enqueue links (if within depth limit)
    if (depth < maxDepth) {
      const links = extractLinks($, url);
      const currentQueueDepth = getQueueDepth();

      for (const link of links) {
        // Back-pressure check
        if (currentQueueDepth + links.length > CONFIG.maxQueueDepth) {
          console.log(`[Crawler] Queue depth limit reached (${CONFIG.maxQueueDepth}), skipping further links`);
          break;
        }
        const linkDomain = extractDomain(link);
        enqueue(link, jobId, depth + 1, linkDomain);
        insertPage(link, jobId, depth + 1);
      }
    }

    // Update job progress
    const counts = getPageCount(jobId);
    updateJobProgress(jobId, counts.total, counts.crawled);

    // Periodic save to disk
    totalCrawledSinceLastSave++;
    if (totalCrawledSinceLastSave >= CONFIG.saveInterval) {
      saveToDisk();
      totalCrawledSinceLastSave = 0;
    }

    removeFromQueue(id);

    // Publish stats update
    bus.publish('stats:updated', getSystemStats());

  } catch (err) {
    console.error(`[Crawler] Failed to fetch ${url}:`, err.message);
    removeFromQueue(id);
    const pageId = insertPage(url, jobId, depth);
    markPageFailed(pageId);
  } finally {
    activeFetches--;
  }
}

// ─── Helpers ────────────────────────────────────────────────

function finishCompletedJobs() {
  const db = getDB();
  db.run(`
    UPDATE crawl_jobs SET status = 'completed', updated_at = datetime('now')
    WHERE status = 'running'
    AND id NOT IN (SELECT DISTINCT job_id FROM queue WHERE status IN ('pending', 'processing'))
  `);
  saveToDisk();

  // Notify about completed jobs
  bus.publish('job:completed', {});
}

/**
 * Normalize a URL: lowercase scheme + host, remove fragment, trailing slash.
 */
export function normalizeUrl(urlStr) {
  const u = new URL(urlStr);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${u.protocol}`);
  }
  u.hash = '';
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
    u.pathname = u.pathname.slice(0, -1);
  }
  return u.toString();
}

function extractDomain(urlStr) {
  try {
    return new URL(urlStr).origin;
  } catch {
    return urlStr;
  }
}

function extractLinks($, baseUrl) {
  const links = new Set();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    if (href.startsWith('javascript:') || href.startsWith('mailto:') ||
        href.startsWith('tel:') || href.startsWith('#') ||
        href.startsWith('data:')) return;

    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
      resolved.hash = '';
      if (resolved.pathname.length > 1 && resolved.pathname.endsWith('/')) {
        resolved.pathname = resolved.pathname.slice(0, -1);
      }
      links.add(resolved.toString());
    } catch {
      // Invalid URL — skip
    }
  });
  return [...links];
}

async function isAllowedByRobots(url, domain) {
  if (!robotsCache.has(domain)) {
    const disallowed = await fetchRobotsTxt(domain);
    robotsCache.set(domain, disallowed);
  }
  const disallowed = robotsCache.get(domain);
  const parsedUrl = new URL(url);
  for (const path of disallowed) {
    if (parsedUrl.pathname.startsWith(path)) {
      return false;
    }
  }
  return true;
}

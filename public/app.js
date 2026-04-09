// public/app.js — Dashboard client-side logic with SSE support
// Designed by: UI Agent
//
// Key improvement over Project 1:
// P1 used setInterval polling every 2 seconds.
// P2 uses Server-Sent Events (SSE) for real-time push from the server,
// with a fallback to polling if SSE disconnects.

const API = '';

// ─── SSE Connection ─────────────────────────────────────────

let eventSource = null;
let pollInterval = null;

function initSSE() {
  const statusEl = document.getElementById('connection-status');
  const statusText = statusEl.querySelector('.status-text');

  try {
    eventSource = new EventSource(`${API}/api/events`);

    eventSource.onopen = () => {
      statusEl.className = 'connection-status connected';
      statusText.textContent = 'Live';
      // Stop fallback polling if active
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
    };

    eventSource.addEventListener('stats:updated', (e) => {
      const stats = JSON.parse(e.data);
      updateStatusBar(stats);
    });

    eventSource.addEventListener('page:indexed', () => {
      // Refresh stats on each indexed page
    });

    eventSource.addEventListener('job:started', () => {
      refreshJobs();
    });

    eventSource.addEventListener('job:completed', () => {
      refreshJobs();
    });

    eventSource.addEventListener('job:paused', () => {
      refreshJobs();
    });

    eventSource.addEventListener('job:resumed', () => {
      refreshJobs();
    });

    eventSource.addEventListener('job:cancelled', () => {
      refreshJobs();
    });

    eventSource.onerror = () => {
      statusEl.className = 'connection-status disconnected';
      statusText.textContent = 'Reconnecting…';
      // Start fallback polling
      if (!pollInterval) {
        pollInterval = setInterval(pollStatus, 3000);
      }
    };
  } catch {
    // SSE not supported — use polling
    statusEl.className = 'connection-status disconnected';
    statusText.textContent = 'Polling';
    pollInterval = setInterval(pollStatus, 2000);
  }
}

async function pollStatus() {
  try {
    const res = await fetch(`${API}/api/status`);
    const stats = await res.json();
    updateStatusBar(stats);
  } catch {
    // Server not reachable
  }
}

// ─── Status Bar Updates ─────────────────────────────────────

function updateStatusBar(stats) {
  // Queue depth
  const queueEl = document.getElementById('queue-depth');
  const queueBar = document.getElementById('queue-bar');
  queueEl.textContent = formatNumber(stats.queueDepth || 0);
  const queuePct = Math.min(100, ((stats.queueDepth || 0) / (stats.maxQueueDepth || 10000)) * 100);
  queueBar.style.width = queuePct + '%';

  // Active fetches
  const fetchEl = document.getElementById('active-fetches');
  const fetchBar = document.getElementById('fetch-bar');
  fetchEl.innerHTML = `${stats.activeFetches || 0}<span class="stat-max">/ ${stats.maxConcurrency || 10}</span>`;
  const fetchPct = ((stats.activeFetches || 0) / (stats.maxConcurrency || 10)) * 100;
  fetchBar.style.width = fetchPct + '%';

  // Pages indexed
  const indexedEl = document.getElementById('pages-indexed');
  if (stats.indexer) {
    indexedEl.textContent = formatNumber(stats.indexer.totalIndexed || 0);
  }

  // Engine status
  const engineEl = document.getElementById('engine-status');
  if (stats.isRunning) {
    engineEl.textContent = 'Running';
    engineEl.className = 'stat-value status-label running';
  } else {
    engineEl.textContent = 'Idle';
    engineEl.className = 'stat-value status-label idle';
  }

  // Rate limit info
  const rateEl = document.getElementById('rate-limit-info');
  const domainCount = stats.rateLimiter ? Object.keys(stats.rateLimiter).length : 0;
  const waiters = stats.rateLimitWaiters || 0;
  rateEl.textContent = `${domainCount} domain${domainCount !== 1 ? 's' : ''} tracked · ${waiters} waiting`;
}

// ─── Index Form ─────────────────────────────────────────────

document.getElementById('index-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const feedback = document.getElementById('index-feedback');
  const urlInput = document.getElementById('url-input');
  const depthInput = document.getElementById('depth-input');
  const btn = document.getElementById('start-crawl-btn');

  const origin = urlInput.value.trim();
  const depth = parseInt(depthInput.value, 10);

  if (!origin) {
    feedback.textContent = 'Please enter a URL';
    feedback.className = 'feedback error';
    return;
  }

  btn.disabled = true;
  btn.querySelector('.btn-text').textContent = 'Starting…';

  try {
    const res = await fetch(`${API}/api/index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin, depth }),
    });
    const data = await res.json();

    if (res.ok) {
      feedback.textContent = `✓ ${data.message}`;
      feedback.className = 'feedback success';
      urlInput.value = '';
      refreshJobs();
    } else {
      feedback.textContent = `✗ ${data.error}`;
      feedback.className = 'feedback error';
    }
  } catch (err) {
    feedback.textContent = `✗ ${err.message}`;
    feedback.className = 'feedback error';
  } finally {
    btn.disabled = false;
    btn.querySelector('.btn-text').textContent = 'Start Crawling';
  }
});

// Depth +/- buttons
document.getElementById('depth-minus').addEventListener('click', () => {
  const input = document.getElementById('depth-input');
  input.value = Math.max(0, parseInt(input.value) - 1);
});

document.getElementById('depth-plus').addEventListener('click', () => {
  const input = document.getElementById('depth-input');
  input.value = Math.min(10, parseInt(input.value) + 1);
});

// ─── Search ─────────────────────────────────────────────────

let searchDebounce = null;

document.getElementById('search-btn').addEventListener('click', doSearch);
document.getElementById('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doSearch();
});
document.getElementById('search-input').addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(doSearch, 400);
});

async function doSearch() {
  const query = document.getElementById('search-input').value.trim();
  const resultsEl = document.getElementById('search-results');
  const infoEl = document.getElementById('search-info');

  if (!query) {
    resultsEl.innerHTML = '';
    infoEl.textContent = '';
    return;
  }

  try {
    const res = await fetch(`${API}/api/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();

    infoEl.textContent = `${data.total} result${data.total !== 1 ? 's' : ''} for "${data.query}"`;

    if (data.results.length === 0) {
      resultsEl.innerHTML = '<div class="empty-state">No results found. Try a different query or wait for more pages to be indexed.</div>';
      return;
    }

    resultsEl.innerHTML = data.results.map((r, i) => `
      <div class="result-item" style="animation-delay: ${i * 0.04}s">
        <div class="result-title">${escapeHtml(r.title || 'Untitled Page')}</div>
        <div class="result-url"><a href="${escapeHtml(r.relevant_url)}" target="_blank" rel="noopener">${escapeHtml(r.relevant_url)}</a></div>
        <div class="result-meta">
          <span class="score-badge">Score: ${r.score}</span>
          <span>Depth: ${r.depth}</span>
          <span>Origin: ${truncateUrl(r.origin_url)}</span>
        </div>
      </div>
    `).join('');
  } catch (err) {
    resultsEl.innerHTML = `<div class="empty-state">Search error: ${err.message}</div>`;
  }
}

// ─── Jobs List ──────────────────────────────────────────────

document.getElementById('refresh-jobs-btn').addEventListener('click', refreshJobs);

async function refreshJobs() {
  const listEl = document.getElementById('jobs-list');

  try {
    const res = await fetch(`${API}/api/jobs`);
    const data = await res.json();

    if (!data.jobs || data.jobs.length === 0) {
      listEl.innerHTML = '<div class="empty-state">No crawl jobs yet. Start one above!</div>';
      return;
    }

    listEl.innerHTML = data.jobs.map(job => {
      const progress = job.pages_found > 0
        ? Math.round((job.pages_crawled / job.pages_found) * 100)
        : 0;

      let actions = '';
      if (job.status === 'running') {
        actions = `
          <button class="btn-ghost btn-sm btn-warning" onclick="pauseJob(${job.id})">Pause</button>
          <button class="btn-ghost btn-sm btn-danger" onclick="cancelJob(${job.id})">Cancel</button>
        `;
      } else if (job.status === 'paused') {
        actions = `
          <button class="btn-ghost btn-sm btn-success" onclick="resumeJobAction(${job.id})">Resume</button>
          <button class="btn-ghost btn-sm btn-danger" onclick="cancelJob(${job.id})">Cancel</button>
        `;
      }

      return `
        <div class="job-item">
          <div class="job-info">
            <div class="job-origin">
              <span class="job-badge ${job.status}">${job.status}</span>
              ${escapeHtml(job.origin)}
            </div>
            <div class="job-stats">
              <span>Depth: ${job.max_depth}</span>
              <span>Pages: ${job.pages_crawled}/${job.pages_found}</span>
              <span>Queue: ${job.queue_depth || 0}</span>
              <span>${progress}%</span>
            </div>
            <div class="job-progress">
              <div class="job-progress-fill" style="width: ${progress}%"></div>
            </div>
          </div>
          <div class="job-actions">${actions}</div>
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">Error loading jobs: ${err.message}</div>`;
  }
}

// Job actions (global for onclick)
window.pauseJob = async function(id) {
  await fetch(`${API}/api/jobs/${id}/pause`, { method: 'POST' });
  refreshJobs();
};

window.resumeJobAction = async function(id) {
  await fetch(`${API}/api/jobs/${id}/resume`, { method: 'POST' });
  refreshJobs();
};

window.cancelJob = async function(id) {
  await fetch(`${API}/api/jobs/${id}/cancel`, { method: 'POST' });
  refreshJobs();
};

// ─── Utilities ──────────────────────────────────────────────

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function truncateUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname + (u.pathname.length > 30 ? u.pathname.substring(0, 30) + '…' : u.pathname);
  } catch {
    return url;
  }
}

function formatNumber(n) {
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

// ─── Init ───────────────────────────────────────────────────

initSSE();
refreshJobs();
// Refresh jobs periodically as backup
setInterval(refreshJobs, 5000);

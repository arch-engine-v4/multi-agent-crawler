// src/indexer.js — Text extraction, tokenization, and inverted index builder
// Designed by: Indexer Agent
//
// ★ NEW MODULE in Project 2 (did not exist in Project 1)
//
// In P1, indexing was done inline inside the crawler's processQueueItem().
// The Architect Agent identified this as tight coupling and designed the
// event-bus pattern to separate concerns:
//
//   Crawler fetches page → publishes 'page:fetched' event
//   Indexer subscribes  → processes text → stores terms → publishes 'page:indexed'
//
// This means:
// - The Crawler Agent can focus purely on fetching and link extraction
// - The Indexer Agent owns the entire text processing pipeline
// - Search results update in real time as pages are indexed
// - The indexer could theoretically be swapped for a different implementation

import { computeTermFrequencies } from './text-processor.js';
import { updatePageContent, insertTerms } from './db.js';
import bus from './event-bus.js';

let totalIndexed = 0;

/**
 * Initialize the indexer by subscribing to crawler events.
 * Called once during server startup.
 */
export function initIndexer() {
  bus.subscribe('page:fetched', handlePageFetched);
  console.log('[Indexer] Initialized — listening for page:fetched events');
}

/**
 * Handle a page:fetched event from the crawler.
 * Processes the page content and builds the inverted index.
 *
 * @param {object} data - Page data from the crawler
 * @param {number} data.pageId - Database page ID
 * @param {string} data.url - Page URL
 * @param {number} data.jobId - Crawl job ID
 * @param {number} data.depth - Crawl depth
 * @param {string} data.title - Page title
 * @param {string} data.bodyText - Extracted body text
 */
function handlePageFetched(data) {
  const { pageId, url, jobId, depth, title, bodyText } = data;

  try {
    // Store raw page content in the database
    updatePageContent(pageId, title, bodyText);

    // Build inverted index: title gets 3x weight by repetition
    const textToIndex = (title + ' ' + title + ' ' + title + ' ' + bodyText);
    const termFreqs = computeTermFrequencies(textToIndex);

    // Store term frequencies in the page_terms table
    insertTerms(pageId, termFreqs);

    totalIndexed++;

    // Publish event for search and SSE consumers
    bus.publish('page:indexed', {
      pageId,
      url,
      jobId,
      depth,
      title,
      termCount: Object.keys(termFreqs).length,
      totalIndexed,
    });

  } catch (err) {
    console.error(`[Indexer] Error indexing page ${url}:`, err.message);
  }
}

/**
 * Get indexer statistics.
 */
export function getIndexerStats() {
  return {
    totalIndexed,
  };
}

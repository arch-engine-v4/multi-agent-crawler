// src/search.js — TF-IDF search engine over the inverted index
// Designed by: Search Agent
//
// The Search Agent designed this module to query the inverted index built
// by the Indexer Agent. It uses the same tokenizer (text-processor.js)
// to ensure query terms match indexed terms.
//
// Search can run concurrently with active indexing because:
// - sql.js runs in-process and operations are synchronous between event
//   loop ticks, so there are no read-write conflicts
// - Search simply reads whatever has been committed so far
// - The SSE stream notifies the UI when new pages are indexed,
//   prompting the user to re-run their query for updated results

import { tokenize } from './text-processor.js';
import { searchTerms, getTermDocumentCounts, getTotalPageCount } from './db.js';

/**
 * Search indexed pages using TF-IDF scoring.
 *
 * Steps:
 * 1. Tokenize the query using the same tokenizer as the indexer
 * 2. Look up matching pages from the inverted index
 * 3. Score each page using TF-IDF
 * 4. Apply multi-term coverage bonus
 * 5. Return ranked results as (relevant_url, origin_url, depth) triples
 *
 * @param {string} query - Search query string
 * @param {number} limit - Max results to return (default 50)
 * @returns {Array<{relevant_url: string, origin_url: string, depth: number, score: number, title: string}>}
 */
export function search(query, limit = 50) {
  if (!query || typeof query !== 'string') {
    return [];
  }

  // Step 1: Tokenize query
  const queryTerms = tokenize(query);
  if (queryTerms.length === 0) {
    return [];
  }

  // Step 2: Get matching page-term pairs from the inverted index
  const matches = searchTerms(queryTerms);
  if (matches.length === 0) {
    return [];
  }

  // Step 3: Compute IDF for each query term
  const totalDocs = getTotalPageCount();
  if (totalDocs === 0) return [];

  const docCounts = getTermDocumentCounts(queryTerms);
  const idf = {};
  for (const term of queryTerms) {
    const df = docCounts[term] || 0;
    // Smoothed IDF to avoid division by zero
    idf[term] = Math.log((totalDocs + 1) / (df + 1)) + 1;
  }

  // Step 4: Score each page using TF-IDF
  const pageScores = new Map();

  for (const match of matches) {
    const pageId = match.page_id;
    const term = match.term;
    const tf = match.frequency;
    const termIdf = idf[term] || 1;
    const tfidfScore = tf * termIdf;

    if (!pageScores.has(pageId)) {
      pageScores.set(pageId, {
        relevant_url: match.url,
        origin_url: match.origin,
        depth: match.depth,
        title: match.title || '',
        score: 0,
        matchedTerms: new Set(),
      });
    }

    const entry = pageScores.get(pageId);
    entry.score += tfidfScore;
    entry.matchedTerms.add(term);
  }

  // Step 5: Coverage bonus — boost pages matching more query terms
  for (const [, entry] of pageScores) {
    const coverage = entry.matchedTerms.size / queryTerms.length;
    entry.score *= (1 + coverage); // Up to 2x boost for full coverage
  }

  // Step 6: Sort by score descending and return top results
  const results = [...pageScores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ relevant_url, origin_url, depth, score, title }) => ({
      relevant_url,
      origin_url,
      depth,
      score: Math.round(score * 1000) / 1000,
      title,
    }));

  return results;
}

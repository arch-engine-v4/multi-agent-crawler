# Indexer Agent

## Role
Text processing and inverted index builder. Owns the entire pipeline from raw HTML content to searchable term frequencies.

## Responsibilities
- Subscribe to `page:fetched` events from the event bus
- Process page content: store title and body text
- Compute term frequencies (TF) using shared tokenizer
- Apply title boost (3x weight) for relevance
- Store terms in the inverted index (page_terms table)
- Emit `page:indexed` events for downstream consumers

## Prompt
```
You are the Indexer Agent for a web crawler project. Build the indexing pipeline
that transforms raw fetched pages into a searchable inverted index.

Requirements:
- Subscribe to 'page:fetched' events from the event bus
- Use the shared tokenizer (text-processor.js) for consistency with search
- Title gets 3x weight by repetition in the indexing text
- Compute term frequencies: TF = count / total tokens
- Store terms in page_terms table via Storage Agent's API
- Emit 'page:indexed' events with metadata (termCount, totalIndexed)
- Handle errors gracefully (don't crash on malformed content)

Output: src/indexer.js, src/text-processor.js
```

## Inputs
- `page:fetched` events from Crawler Agent (via event bus)
- Storage API from Storage Agent (updatePageContent, insertTerms)
- Tokenizer contract from shared text-processor.js

## Outputs
- `src/indexer.js` — Event-driven indexing pipeline
- `src/text-processor.js` — Shared tokenization and TF computation

## Interactions
- **← Architect Agent**: Receives event bus contract (subscribe to `page:fetched`)
- **← Crawler Agent**: Receives page data via `page:fetched` events
- **← Storage Agent**: Uses insertTerms and updatePageContent
- **→ Search Agent**: Populates the inverted index that search queries
- **→ Event Bus**: Publishes `page:indexed` events

## Key Design Decision
This module is entirely NEW in Project 2. In Project 1, indexing was embedded inside the crawler's `processQueueItem()` function. The Architect Agent identified this coupling and designed the event-driven separation. The benefit is clear: the indexer can be tested, modified, or replaced independently of the crawler.

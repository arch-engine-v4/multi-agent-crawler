// src/event-bus.js — Central event bus for inter-module communication
// Designed by: Architect Agent
//
// This module decouples the crawler, indexer, and search components.
// Instead of the crawler directly calling the indexer (as in Project 1),
// modules communicate through events:
//
//   crawler  →  'page:fetched'   →  indexer
//   indexer  →  'page:indexed'   →  search / SSE
//   crawler  →  'job:started'    →  API / SSE
//   crawler  →  'job:completed'  →  API / SSE
//   *        →  'stats:updated'  →  API / SSE
//
// This is the "glue" that the Architect Agent designed to enable
// independent development of each subsystem.

import { EventEmitter } from 'node:events';

class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50); // Allow many subscribers
    this._eventLog = [];
    this._logEnabled = false;
  }

  /**
   * Enable event logging for debugging.
   */
  enableLogging() {
    this._logEnabled = true;
  }

  /**
   * Emit an event with logging support.
   * @param {string} event - Event name
   * @param  {...any} args - Event data
   */
  publish(event, ...args) {
    if (this._logEnabled) {
      this._eventLog.push({
        event,
        timestamp: Date.now(),
        argSummary: args.length > 0 ? typeof args[0] : 'none',
      });
      // Keep log bounded
      if (this._eventLog.length > 1000) {
        this._eventLog = this._eventLog.slice(-500);
      }
    }
    this.emit(event, ...args);
  }

  /**
   * Subscribe to an event.
   * @param {string} event - Event name
   * @param {Function} handler - Event handler
   */
  subscribe(event, handler) {
    this.on(event, handler);
  }

  /**
   * Get recent event log for debugging.
   */
  getEventLog() {
    return this._eventLog.slice(-100);
  }
}

// Singleton instance — all modules share the same bus
const bus = new EventBus();
export default bus;

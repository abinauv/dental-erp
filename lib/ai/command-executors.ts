/**
 * Shared command executor functions.
 * Used by both the /api/ai/command route (single-shot) and
 * the /api/ai/chat route (conversational action execution).
 *
 * The implementations moved into ./commands, grouped by domain, and the intent
 * dispatch is now a table in ./commands/index.ts instead of a 35-branch switch.
 * This module stays as the public entry point so existing imports keep working.
 */

export * from './commands'

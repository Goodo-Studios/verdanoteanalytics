// Time budgets shared by the sync function and its callers.

/**
 * How long the sync function runs Phase 1 (ads metadata) before it saves a cursor and hands off.
 * POST /sync runs the first phase inline, so its reply can take this long.
 * Must stay under the platform's ~150s hard wall-clock limit.
 */
export const PHASE_1_BUDGET_MS = 100 * 1000;

/**
 * How long a caller waits for POST /sync. Above the Phase 1 budget plus room to save state and
 * answer, so a healthy inline Phase 1 is not cut off and mistaken for a failed trigger.
 */
export const SYNC_TRIGGER_TIMEOUT_MS = PHASE_1_BUDGET_MS + 40 * 1000;

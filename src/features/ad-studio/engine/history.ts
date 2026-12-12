/**
 * Undo/redo over composition snapshots (app.js L167-204). Snapshots are stored as JSON so later
 * edits can't mutate them and identical consecutive pushes are ignored. Capped at HISTORY_CAP.
 */
import type { Composition } from "./types";

export const HISTORY_CAP = 40;

export interface History {
  readonly entries: readonly string[];
  /** Index of the current snapshot, -1 when empty. */
  readonly index: number;
}

export function createHistory<T = Composition>(initial?: T): History {
  return initial === undefined ? { entries: [], index: -1 } : { entries: [JSON.stringify(initial)], index: 0 };
}

/** Record a snapshot after the current one, dropping any redo entries. */
export function pushHistory<T = Composition>(history: History, snapshot: T): History {
  const json = JSON.stringify(snapshot);
  if (history.entries[history.index] === json) return history;
  const entries = [...history.entries.slice(0, history.index + 1), json];
  while (entries.length > HISTORY_CAP) entries.shift();
  return { entries, index: entries.length - 1 };
}

export function canUndo(history: History): boolean {
  return history.index > 0;
}

export function canRedo(history: History): boolean {
  return history.index >= 0 && history.index < history.entries.length - 1;
}

/** Step back; snapshot is null when there's nothing to undo. */
export function undo<T = Composition>(history: History): { history: History; snapshot: T | null } {
  if (!canUndo(history)) return { history, snapshot: null };
  const index = history.index - 1;
  return { history: { ...history, index }, snapshot: JSON.parse(history.entries[index]) as T };
}

/** Step forward; snapshot is null when there's nothing to redo. */
export function redo<T = Composition>(history: History): { history: History; snapshot: T | null } {
  if (!canRedo(history)) return { history, snapshot: null };
  const index = history.index + 1;
  return { history: { ...history, index }, snapshot: JSON.parse(history.entries[index]) as T };
}

/** The current snapshot, or null when the history is empty. */
export function currentSnapshot<T = Composition>(history: History): T | null {
  const json = history.entries[history.index];
  return json === undefined ? null : (JSON.parse(json) as T);
}

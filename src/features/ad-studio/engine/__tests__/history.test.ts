import { describe, expect, it } from "vitest";
import {
  HISTORY_CAP,
  canRedo,
  canUndo,
  createHistory,
  currentSnapshot,
  pushHistory,
  redo,
  undo,
} from "../history";
import type { Composition } from "../types";

function snap(n: number): Composition {
  return { aspect: "1:1", bgDataUrl: null, bgFallbackColor: `#${String(n).padStart(6, "0")}`, layers: [], nativeSvgDefs: "" };
}

describe("history", () => {
  it("undoes and redoes snapshots", () => {
    let h = createHistory(snap(0));
    h = pushHistory(h, snap(1));
    h = pushHistory(h, snap(2));
    expect(canUndo(h)).toBe(true);
    expect(canRedo(h)).toBe(false);

    const u1 = undo(h);
    expect(u1.snapshot).toEqual(snap(1));
    const u2 = undo(u1.history);
    expect(u2.snapshot).toEqual(snap(0));
    expect(canUndo(u2.history)).toBe(false);
    expect(undo(u2.history).snapshot).toBeNull();

    const r1 = redo(u2.history);
    expect(r1.snapshot).toEqual(snap(1));
    expect(currentSnapshot(r1.history)).toEqual(snap(1));
  });

  it("drops the redo branch on a new push", () => {
    let h = createHistory(snap(0));
    h = pushHistory(h, snap(1));
    h = undo(h).history;
    h = pushHistory(h, snap(5));
    expect(canRedo(h)).toBe(false);
    expect(h.entries.length).toBe(2);
    expect(currentSnapshot(h)).toEqual(snap(5));
  });

  it("ignores an identical consecutive push", () => {
    const h = pushHistory(createHistory(snap(0)), snap(0));
    expect(h.entries.length).toBe(1);
  });

  it(`keeps at most ${HISTORY_CAP} entries, dropping the oldest`, () => {
    let h = createHistory<Composition>();
    for (let i = 0; i < HISTORY_CAP + 10; i++) h = pushHistory(h, snap(i));
    expect(HISTORY_CAP).toBe(40);
    expect(h.entries.length).toBe(HISTORY_CAP);
    expect(h.index).toBe(HISTORY_CAP - 1);
    expect(currentSnapshot(h)).toEqual(snap(HISTORY_CAP + 9));
    let steps = 0;
    let s: Composition | null = null;
    while (canUndo(h)) {
      const r = undo(h);
      h = r.history;
      s = r.snapshot;
      steps++;
    }
    expect(steps).toBe(HISTORY_CAP - 1);
    expect(s).toEqual(snap(10));
  });

  it("snapshots are copies", () => {
    const c = snap(1);
    const h = createHistory(c);
    c.bgFallbackColor = "#FFFFFF";
    expect(currentSnapshot(h)?.bgFallbackColor).toBe("#000001");
  });
});

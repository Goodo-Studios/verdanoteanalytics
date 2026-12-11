/**
 * The artboard: the composition at canvas size inside a real <svg>, scaled to fit its column, with
 * a selection box. Drag a layer to move it (snaps to the centre lines), drag the corner handle to
 * resize.
 *
 * The SVG lives in a shadow root. Model-made SVG often carries its own <style> rules (.hl {...},
 * text {...}); in a shadow root they stay inside the canvas instead of restyling the page, and the
 * page's stylesheet cannot restyle the ad.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { buildCompositionSvg } from "./engine/render";
import { getLayerLocalBox } from "./engine/text";
import { ASPECTS, type Composition, type Layer } from "./engine/types";

const SNAP = 14;
const MAX_W = 560;
const MAX_H = 640;

interface Props {
  composition: Composition;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Live change while dragging (no history). */
  onChange: (id: string, patch: Partial<Layer>) => void;
  /** Called once when a drag ends, to record history. */
  onCommit: () => void;
  /** After each draw: the shadow root and the screen pixels per canvas pixel. */
  onRendered?: (root: ShadowRoot, scale: number) => void;
}

type Drag =
  | { mode: "move"; id: string; startX: number; startY: number; layerX: number; layerY: number }
  | { mode: "resize"; id: string; cx: number; cy: number; startDist: number; startScale: number };

/** The layer id under the pointer, looking through the shadow root. */
function layerIdFromEvent(e: { nativeEvent: Event }): string | null {
  for (const node of e.nativeEvent.composedPath()) {
    if (node instanceof Element) {
      const id = node.getAttribute("data-layer-id");
      if (id) return id;
      if (node.getAttribute("data-testid") === "ad-canvas") break;
    }
  }
  return null;
}

export function AdCanvas({ composition, selectedId, onSelect, onChange, onCommit, onRendered }: Props) {
  const dim = ASPECTS[composition.aspect];
  const wrapRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(MAX_W);
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setAvailable(Math.max(200, Math.min(MAX_W, el.clientWidth || MAX_W)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = Math.min(available / dim.width, MAX_H / dim.height);
  const viewW = Math.round(dim.width * scale);
  const viewH = Math.round(dim.height * scale);
  const boxRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false });

  const markup = useMemo(() => buildCompositionSvg(composition), [composition]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    // The engine XML-escapes text, and model SVG is sanitized when it is imported.
    root.innerHTML =
      `<style>:host{display:block;width:100%;height:100%}svg{display:block;width:100%;height:100%}</style>` +
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim.width} ${dim.height}" preserveAspectRatio="xMidYMid meet">${markup}</svg>`;
    onRendered?.(root, viewW / dim.width);
  }, [markup, dim.width, dim.height, viewW, onRendered]);

  const selected = composition.layers.find((l) => l.id === selectedId) ?? null;

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: ((e.clientX - r.left) / r.width) * dim.width, y: ((e.clientY - r.top) / r.height) * dim.height };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (target.closest?.("[data-handle]") && selected) {
      const p = toCanvas(e);
      drag.current = { mode: "resize", id: selected.id, cx: selected.x, cy: selected.y, startDist: Math.max(1, Math.hypot(p.x - selected.x, p.y - selected.y)), startScale: selected.scale };
      boxRef.current?.setPointerCapture(e.pointerId);
      return;
    }
    const hit = layerIdFromEvent(e);
    onSelect(hit);
    const layer = composition.layers.find((l) => l.id === hit);
    if (!layer) return;
    const p = toCanvas(e);
    drag.current = { mode: "move", id: layer.id, startX: p.x, startY: p.y, layerX: layer.x, layerY: layer.y };
    boxRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = toCanvas(e);
    if (d.mode === "move") {
      let x = Math.round(d.layerX + p.x - d.startX);
      let y = Math.round(d.layerY + p.y - d.startY);
      const v = Math.abs(x - dim.width / 2) < SNAP;
      const h = Math.abs(y - dim.height / 2) < SNAP;
      if (v) x = dim.width / 2;
      if (h) y = dim.height / 2;
      setGuides({ v, h });
      onChange(d.id, { x, y });
    } else {
      const dist = Math.hypot(p.x - d.cx, p.y - d.cy);
      const next = Math.min(2.5, Math.max(0.15, (d.startScale * dist) / d.startDist));
      onChange(d.id, { scale: Math.round(next * 1000) / 1000 });
    }
  };

  const endDrag = () => {
    if (drag.current) onCommit();
    drag.current = null;
    setGuides({ v: false, h: false });
  };

  let box: { left: number; top: number; width: number; height: number } | null = null;
  if (selected && selected.visible) {
    const b = getLayerLocalBox(selected);
    box = {
      left: (selected.x + b.x * selected.scale) * scale,
      top: (selected.y + b.y * selected.scale) * scale,
      width: b.width * selected.scale * scale,
      height: b.height * selected.scale * scale,
    };
  }

  return (
    <div ref={wrapRef} className="flex w-full min-w-0 justify-center">
      <div
        ref={boxRef}
        data-testid="ad-canvas"
        data-aspect={composition.aspect}
        className="relative shrink-0 select-none overflow-hidden rounded-md border bg-white shadow-sm touch-none"
        style={{ width: viewW, height: viewH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div ref={hostRef} data-testid="ad-canvas-svg" className="absolute inset-0" />
        {guides.v && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-fuchsia-500" />}
        {guides.h && <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-fuchsia-500" />}
        {box && (
          <div
            data-testid="ad-selection"
            className="pointer-events-none absolute border-2 border-sky-500"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          >
            <span
              data-handle="resize"
              aria-label="Resize"
              className="pointer-events-auto absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-sky-500"
            />
          </div>
        )}
      </div>
    </div>
  );
}

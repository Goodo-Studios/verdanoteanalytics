/**
 * The artboard: the composition SVG at canvas size, scaled to fit, with a selection box.
 * Drag a layer to move it (snaps to the centre lines), drag the corner handle to resize.
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { buildCompositionSvg } from "./engine/render";
import { getLayerLocalBox } from "./engine/text";
import { ASPECTS, type Composition, type Layer } from "./engine/types";

const SNAP = 14;

interface Props {
  composition: Composition;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Live change while dragging (no history). */
  onChange: (id: string, patch: Partial<Layer>) => void;
  /** Called once when a drag ends, to record history. */
  onCommit: () => void;
  maxWidth?: number;
}

type Drag =
  | { mode: "move"; id: string; startX: number; startY: number; layerX: number; layerY: number }
  | { mode: "resize"; id: string; cx: number; cy: number; startDist: number; startScale: number };

export function AdCanvas({ composition, selectedId, onSelect, onChange, onCommit, maxWidth = 560 }: Props) {
  const dim = ASPECTS[composition.aspect];
  const scale = Math.min(maxWidth / dim.width, 640 / dim.height);
  const viewW = Math.round(dim.width * scale);
  const viewH = Math.round(dim.height * scale);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ v: boolean; h: boolean }>({ v: false, h: false });

  const svg = useMemo(() => buildCompositionSvg(composition), [composition]);
  const selected = composition.layers.find((l) => l.id === selectedId) ?? null;

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r) return { x: 0, y: 0 };
    return { x: ((e.clientX - r.left) / r.width) * dim.width, y: ((e.clientY - r.top) / r.height) * dim.height };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (target.closest("[data-handle]") && selected) {
      const p = toCanvas(e);
      drag.current = { mode: "resize", id: selected.id, cx: selected.x, cy: selected.y, startDist: Math.max(1, Math.hypot(p.x - selected.x, p.y - selected.y)), startScale: selected.scale };
      boxRef.current?.setPointerCapture(e.pointerId);
      return;
    }
    const hit = target.closest("[data-layer-id]")?.getAttribute("data-layer-id") ?? null;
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
    <div
      ref={boxRef}
      data-testid="ad-canvas"
      data-aspect={composition.aspect}
      className="relative select-none overflow-hidden rounded-md border bg-white shadow-sm touch-none"
      style={{ width: viewW, height: viewH }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div
        className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full"
        // The SVG is built by the engine: text is XML-escaped and model SVG is sanitized on import.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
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
  );
}

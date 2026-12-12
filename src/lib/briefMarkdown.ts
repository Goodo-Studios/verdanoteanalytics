// The brief of a task as blocks the task modal can lay out. ClickUp stores a task description as
// markdown with pipe tables, and breaks inside a table cell come through as <br> tags. Briefs are
// often made from a template, so they carry headings with nothing under them and table rows with a
// label but no script or visuals. Those are dropped here so the modal shows only what was written.
// Pure: no React, no network.

export type BriefBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string }
  | { kind: "rule" };

/** <br> tags (any spelling) become line breaks; other simple HTML tags are removed. */
export function cleanInline(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:p|div|span|u)(?:\s[^>]*)?>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isDividerLine = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** The cells of one pipe-table line. "| a | b |" gives ["a", "b"]; an escaped \| stays in its cell. */
export function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  return body.split(/(?<!\\)\|/).map((c) => cleanInline(c.replace(/\\\|/g, "|")));
}

/**
 * A table without the rows that hold nothing but a label (the first cell), and without columns that
 * are empty in the header and every row (the empty first column ClickUp templates often have).
 * Null when no row has content.
 */
function tidyTable(header: string[], rows: string[][]): { header: string[]; rows: string[][] } | null {
  const width = Math.max(header.length, ...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? "");
  let h = pad(header);
  let body = rows.map(pad);
  // A row is content when a cell other than its label cell has text. A one-column table keeps
  // every non-empty row.
  body = body.filter((r) => (width === 1 ? r[0] !== "" : r.slice(1).some((c) => c !== "")));
  if (body.length === 0) return null;
  const keep = h.map((_, i) => h[i] !== "" || body.some((r) => r[i] !== ""));
  h = h.filter((_, i) => keep[i]);
  body = body.map((r) => r.filter((_, i) => keep[i]));
  // A column with no title that follows a titled one is that column's overflow: in a script table
  // it is the on-screen text an editor typed into an extra cell after Visual. Fold it into the
  // titled column before it, on its own line, so every column on screen has a title.
  if (header.length > 0) {
    for (let i = h.length - 1; i >= 1; i--) {
      if (h[i] !== "" || h[i - 1] === "") continue;
      body = body.map((r) => {
        const merged = [r[i - 1], r[i]].filter(Boolean).join("\n\n");
        return [...r.slice(0, i - 1), merged, ...r.slice(i + 1)];
      });
      h = [...h.slice(0, i), ...h.slice(i + 1)];
    }
  }
  // A table with no divider line has no header row at all.
  return { header: header.length === 0 ? [] : h, rows: body };
}

/** The brief as blocks, with empty template headings and empty table rows removed. */
export function parseBrief(text: string | null | undefined): BriefBlock[] {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const raw: BriefBlock[] = [];
  let para: string[] = [];
  const flushPara = () => {
    const t = cleanInline(para.join("\n"));
    if (t) raw.push({ kind: "paragraph", text: t });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      continue;
    }
    const heading = /^(#{1,6})\s*(.*)$/.exec(trimmed);
    if (heading) {
      flushPara();
      raw.push({ kind: "heading", level: heading[1].length, text: cleanInline(heading[2].replace(/\s#+$/, "")) });
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      raw.push({ kind: "rule" });
      continue;
    }
    if (isTableLine(line)) {
      flushPara();
      const block: string[] = [];
      while (i < lines.length && isTableLine(lines[i])) block.push(lines[i++]);
      i--;
      const dividerAt = block.findIndex(isDividerLine);
      const cells = block.filter((_, k) => k !== dividerAt).map(splitRow);
      const [header, ...rows] = dividerAt === 1 ? cells : [[], ...cells];
      const table = tidyTable(header, rows);
      if (table) raw.push({ kind: "table", ...table });
      continue;
    }
    const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushPara();
      const ordered = !!item[2];
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(lines[i]);
        if (!m || !!m[2] !== ordered) break;
        // A ClickUp tick box ("- [ ] Wide shot") shows as an empty or ticked box.
        const t = cleanInline(m[3].replace(/^\[ \]\s*/, "☐ ").replace(/^\[[xX]\]\s*/, "☑ "));
        if (t) items.push(t);
        i++;
      }
      i--;
      if (items.length) raw.push({ kind: "list", ordered, items });
      continue;
    }
    para.push(line);
  }
  flushPara();

  // Drop a heading when nothing comes before the next heading of the same or a higher level (or
  // the end), and drop rules left next to each other or at the edges.
  const out: BriefBlock[] = [];
  for (let k = 0; k < raw.length; k++) {
    const b = raw[k];
    if (b.kind === "heading") {
      if (!b.text) continue;
      let hasContent = false;
      for (let j = k + 1; j < raw.length; j++) {
        const n = raw[j];
        if (n.kind === "heading" && n.level <= b.level) break;
        if (n.kind !== "heading" && n.kind !== "rule") {
          hasContent = true;
          break;
        }
      }
      if (!hasContent) continue;
    }
    if (b.kind === "rule" && (out.length === 0 || out[out.length - 1].kind === "rule")) continue;
    out.push(b);
  }
  while (out.length && out[out.length - 1].kind === "rule") out.pop();
  return out;
}

export type InlinePart = { kind: "text" | "bold" | "italic" | "code"; text: string } | { kind: "link"; text: string; href: string };

/** **bold**, _italic_ / *italic*, `code`, [text](url) and bare web links in one line of brief text. */
export function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  const re = /\*\*(.+?)\*\*|__(.+?)__|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ kind: "text", text: text.slice(last, at) });
    if (m[1] !== undefined || m[2] !== undefined) parts.push({ kind: "bold", text: m[1] ?? m[2] });
    else if (m[3] !== undefined) parts.push({ kind: "code", text: m[3] });
    else if (m[4] !== undefined) parts.push({ kind: "link", text: m[4], href: m[5] });
    else if (m[6] !== undefined) parts.push({ kind: "link", text: m[6], href: m[6] });
    else parts.push({ kind: "italic", text: m[7] ?? m[8] });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

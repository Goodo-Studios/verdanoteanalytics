/**
 * The brief of a ClickUp task is markdown with pipe tables and <br> tags inside cells, usually made
 * from a template. The task modal shows it laid out, with the empty template parts left out.
 */
import { describe, expect, it } from "vitest";
import { cleanInline, parseBrief, parseInline, splitRow } from "@/lib/briefMarkdown";

// The shape of a real Pretty Tasty brief: a filled script table, then the empty template below it.
const BRIEF = [
  "The angle: Enemy (the abandoned powder tub), reinforced with Unique Mechanism.",
  "",
  "| | Script | Visual |",
  "| --- | --- | --- |",
  "| Hook | If you've got a half-used tub sitting in your cabinet.<br> | B-roll: Cabinet door opens.<br><br> | ",
  "| Body | I've got four of them myself.<br><br> | Four tubs on the counter. |",
  "| Body | | |",
  "| CTA | | |",
  "",
  "### Goal / Angle",
  "",
  "### Examples",
  "",
  "### Brief",
  "",
  "| | Script | Visual |",
  "| ---| ---| --- |",
  "| Hook | | |",
  "| Body | | |",
  "| CTA | | |",
  "",
  "| | Copy |",
  "| ---| --- |",
  "| Headline | |",
  "| Subheader | |",
  "",
  "###",
].join("\n");

describe("parseBrief", () => {
  it("lays out a filled script table and drops the empty template around it", () => {
    expect(parseBrief(BRIEF)).toEqual([
      { kind: "paragraph", text: "The angle: Enemy (the abandoned powder tub), reinforced with Unique Mechanism." },
      {
        kind: "table",
        header: ["", "Script", "Visual"],
        rows: [
          ["Hook", "If you've got a half-used tub sitting in your cabinet.", "B-roll: Cabinet door opens."],
          ["Body", "I've got four of them myself.", "Four tubs on the counter."],
        ],
      },
    ]);
  });

  it("turns <br> inside a cell into a line break", () => {
    const blocks = parseBrief("| | Script |\n| --- | --- |\n| Hook | Line one<br>Line two<br/>Line three |");
    expect(blocks).toEqual([{ kind: "table", header: ["", "Script"], rows: [["Hook", "Line one\nLine two\nLine three"]] }]);
  });

  it("keeps a heading that has content under it, including a sub-heading with content", () => {
    expect(parseBrief("## Goal / Angle\nSell the ritual.\n\n## Examples\n\n## Notes\n### Shots\n- Wide\n- [ ] Close-up\n- [x] Setup")).toEqual([
      { kind: "heading", level: 2, text: "Goal / Angle" },
      { kind: "paragraph", text: "Sell the ritual." },
      { kind: "heading", level: 2, text: "Notes" },
      { kind: "heading", level: 3, text: "Shots" },
      { kind: "list", ordered: false, items: ["Wide", "☐ Close-up", "☑ Setup"] },
    ]);
  });

  it("folds an untitled column after Visual into Visual, so every column has a title", () => {
    const text = [
      "|  | Script | Visual |  |",
      "| --- | --- | --- | --- |",
      '| Hook | Half-used tub?<br> | Cabinet opens.<br><br> | "4 tubs bought. 0 finished." |',
      "| Body | Four of them. | Tubs on the counter. |  |",
    ].join("\n");
    expect(parseBrief(text)).toEqual([
      {
        kind: "table",
        header: ["", "Script", "Visual"],
        rows: [
          ["Hook", "Half-used tub?", 'Cabinet opens.\n\n"4 tubs bought. 0 finished."'],
          ["Body", "Four of them.", "Tubs on the counter."],
        ],
      },
    ]);
  });

  it("drops an empty first column but keeps a column with content", () => {
    expect(parseBrief("| | Headline |\n|---|---|\n| | Drink your collagen |")).toEqual([
      { kind: "table", header: ["Headline"], rows: [["Drink your collagen"]] },
    ]);
  });

  it("reads a table with no divider line as rows with no header", () => {
    expect(parseBrief("| Hook | Open on the tub |\n| CTA | Shop now |")).toEqual([
      { kind: "table", header: [], rows: [["Hook", "Open on the tub"], ["CTA", "Shop now"]] },
    ]);
  });

  it("keeps an escaped pipe inside a cell", () => {
    expect(splitRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
  });

  it("gives nothing for an empty or missing brief", () => {
    expect(parseBrief("")).toEqual([]);
    expect(parseBrief(null)).toEqual([]);
    expect(parseBrief("### Goal / Angle\n\n### Brief\n\n| | Script | Visual |\n| --- | --- | --- |\n| Hook | | |")).toEqual([]);
  });

  it("reads numbered lists and drops rules at the edges", () => {
    expect(parseBrief("---\n1. One\n2. Two\n---")).toEqual([{ kind: "list", ordered: true, items: ["One", "Two"] }]);
  });
});

describe("cleanInline and parseInline", () => {
  it("removes simple tags and spaces", () => {
    expect(cleanInline("a&nbsp;b<br><p>c</p>")).toBe("a b\nc");
  });

  it("finds bold, italic, code and links", () => {
    expect(parseInline("**Hook** in _cold_ open, see [ref](https://x.test/a) or https://air.test/b.")).toEqual([
      { kind: "bold", text: "Hook" },
      { kind: "text", text: " in " },
      { kind: "italic", text: "cold" },
      { kind: "text", text: " open, see " },
      { kind: "link", text: "ref", href: "https://x.test/a" },
      { kind: "text", text: " or " },
      { kind: "link", text: "https://air.test/b", href: "https://air.test/b" },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves snake_case words and lone asterisks alone", () => {
    expect(parseInline("GS296178_Video_NoTalent and 5 * 3")).toEqual([{ kind: "text", text: "GS296178_Video_NoTalent and 5 * 3" }]);
  });
});

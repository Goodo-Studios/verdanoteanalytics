/**
 * Model-made SVG (native layers and their defs) is shown inline in the editor, so strip anything
 * that can run code or load from elsewhere before it reaches the page. The CSP already blocks
 * inline scripts and handlers; this is the second lock.
 */
export function sanitizeSvgFragment(svg: string): string {
  return svg
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*\/?>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, "")
    .replace(/<(iframe|embed|object)\b[\s\S]*?(<\/\1\s*>|\/>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|xlink:href)\s*=\s*("|')\s*(javascript|vbscript):[^"']*\2/gi, "")
    .replace(/\s(href|xlink:href)\s*=\s*("|')\s*https?:[^"']*\2/gi, "");
}

// Pure rules for push-brief-to-clickup.
//
// No network and no database here, so every rule is covered by plain Deno tests.

import { isAssetTask } from "./clickup-pipeline.ts";

/** The status a brief is pushed into. ClickUp status names are lowercase. */
export const BRIEF_STATUS = "brief creation";

/** Statuses of asset tasks offered in the picker (empty description required too). */
export const PICKER_STATUSES = new Set(["assigned", BRIEF_STATUS]);

/** Goodo works on US Pacific time; "the current month" is the month there. */
export const GOODO_TIME_ZONE = "America/Los_Angeles";

export const MAX_TITLE_CHARS = 120;
export const MAX_BODY_CHARS = 50_000;

/** ClickUp task ids are short lowercase alphanumerics (for example 86bcpukvk). */
export const SAFE_TASK_ID = /^[a-z0-9]{4,20}$/i;
export const SAFE_CLIENT_SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
export const SAFE_ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const SAFE_AD_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ClickUpBriefTask {
  id: string;
  name?: string;
  url?: string;
  status?: { status?: string };
  list?: { id?: string };
  description?: string | null;
  text_content?: string | null;
  markdown_description?: string | null;
}

/** True when the task holds no description in any of the forms ClickUp returns. */
export function isDescriptionEmpty(task: ClickUpBriefTask): boolean {
  return [task.description, task.text_content, task.markdown_description].every(
    (v) => typeof v !== "string" || v.trim() === "",
  );
}

export function taskStatus(task: ClickUpBriefTask): string {
  return (task.status?.status ?? "").trim().toLowerCase();
}

/** An asset task that may receive a brief from the picker. */
export function isPickable(task: ClickUpBriefTask): boolean {
  return isAssetTask(task.name) && isDescriptionEmpty(task) && PICKER_STATUSES.has(taskStatus(task));
}

export function taskUrl(task: ClickUpBriefTask): string {
  return typeof task.url === "string" && task.url.startsWith("https://")
    ? task.url
    : `https://app.clickup.com/t/${task.id}`;
}

/** Asset number in a task name ("November Asset 12 - Hook" -> 12), or null. */
export function assetNumber(name: string | null | undefined): number | null {
  const m = /\basset\s*(\d+)/i.exec(name ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * Next asset number in a list. Numbering runs on across months in a client
 * list (a list read on 2026-11-09 had "November Asset 38"), so this is the
 * highest asset number of any month plus one.
 */
export function nextAssetNumber(taskNames: (string | null | undefined)[]): number {
  let max = 0;
  for (const name of taskNames) {
    if (!isAssetTask(name)) continue;
    const n = assetNumber(name);
    if (n !== null && n > max) max = n;
  }
  return max + 1;
}

export function currentMonthName(now: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", timeZone: GOODO_TIME_ZONE }).format(now);
}

/**
 * Plain markdown only. ClickUp stores HTML tags in a markdown description as raw
 * text (company rule: never write an HTML sub tag). A sub-tag note becomes an
 * italic line; any other tag is removed and its text kept.
 */
export function toPlainMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    // Markdown autolinks (<https://...>) become the bare URL, which ClickUp links.
    .replace(/<(https?:\/\/[^>\s]+)>/gi, "$1")
    .replace(/<sub\b[^>]*>([\s\S]*?)<\/sub\s*>/gi, (_m, inner: string) => {
      const t = inner.replace(/<\/?[a-z][^>]*>/gi, "").trim();
      return t ? `*${t}*` : "";
    })
    // Anything else that looks like a tag goes; its inner text stays.
    .replace(/<\/?[a-z][^>]*>/gi, "");
}

/** One line, no tags, no surrounding space, at most MAX_TITLE_CHARS. */
export function cleanTitle(title: string): string {
  return toPlainMarkdown(title).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS).trim();
}

export function newTaskName(month: string, n: number, title: string): string {
  return `${month} Asset ${n} - ${title}`;
}

export interface CreativeReference {
  ad_id: string;
  ad_name?: string | null;
}

/** The Meta Ad Library link put in the brief note. */
export function adLibraryUrl(adId: string): string {
  return `https://www.facebook.com/ads/library/?id=${encodeURIComponent(adId)}`;
}

/** The markdown written into the task description. */
export function buildBriefDescription(body: string, creative?: CreativeReference | null): string {
  const parts = [toPlainMarkdown(body).trim()];
  if (creative) {
    const label = cleanTitle(creative.ad_name || "") || creative.ad_id;
    parts.push(`**Reference creative:** ${label}\n${adLibraryUrl(creative.ad_id)}`);
  }
  parts.push("*Pushed from Verdanote.*");
  return parts.filter(Boolean).join("\n\n");
}

/** Matches any HTML-like tag. Used by tests and as a last check before sending. */
export const HTML_TAG = /<\/?[a-z][^>]*>/i;

// ── Vault items (US-042) ────────────────────────────────────────────────────

export const SAFE_ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Each analysis is cut to this many characters in a task description. */
export const MAX_VAULT_ANALYSIS_CHARS = 6_000;

export interface VaultItemForClickUp {
  id: string;
  title?: string | null;
  source_url?: string | null;
  platform?: string | null;
  brand_name?: string | null;
  creator_handle?: string | null;
  script_analysis?: string | null;
  visual_analysis?: string | null;
}

/** The item's link, only when it is an http(s) URL. */
export function vaultItemLink(item: VaultItemForClickUp): string | null {
  const url = (item.source_url ?? "").trim();
  return /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/** A one-line label for the item: its title, else the brand, else its link. */
export function vaultItemLabel(item: VaultItemForClickUp): string {
  return cleanTitle(item.title || "") || cleanTitle(item.brand_name || "") || vaultItemLink(item) || "Vault item";
}

function cut(text: string, max: number): string {
  const t = toPlainMarkdown(text).trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()}...` : t;
}

/** The Verdanote page of a vault item. */
export function vaultItemPageUrl(itemId: string): string {
  return `https://www.verdanote.com/builder/ad-library/${itemId}`;
}

/** Markdown for a new task made from a vault item: title, link and analysis. */
export function buildVaultItemDescription(item: VaultItemForClickUp): string {
  const parts: string[] = [`**Reference:** ${vaultItemLabel(item)}`];
  const meta = [
    item.brand_name ? `Brand: ${cleanTitle(item.brand_name)}` : null,
    item.platform ? `Platform: ${cleanTitle(item.platform)}` : null,
    item.creator_handle ? `Creator: @${cleanTitle(item.creator_handle).replace(/^@/, "")}` : null,
  ].filter(Boolean);
  if (meta.length) parts.push(meta.join("\n"));
  const link = vaultItemLink(item);
  if (link) parts.push(`**Link:** ${link}`);
  if (item.script_analysis?.trim()) {
    parts.push(`**Script analysis**\n${cut(item.script_analysis, MAX_VAULT_ANALYSIS_CHARS)}`);
  }
  if (item.visual_analysis?.trim()) {
    parts.push(`**Visual analysis**\n${cut(item.visual_analysis, MAX_VAULT_ANALYSIS_CHARS)}`);
  }
  parts.push(`*Sent from the Verdanote vault: ${vaultItemPageUrl(item.id)}*`);
  return parts.join("\n\n");
}

/** Plain-text comment that adds a vault item's link to an existing task. */
export function buildVaultItemComment(item: VaultItemForClickUp): string {
  const link = vaultItemLink(item);
  return [
    `Reference from the Verdanote vault: ${vaultItemLabel(item)}`,
    link ? `Link: ${link}` : null,
    `Vault: ${vaultItemPageUrl(item.id)}`,
  ].filter(Boolean).join("\n");
}

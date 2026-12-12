// Text embeddings for Ad Studio reference search (US-011), used by ad-studio-reference-describe
// (embed a row after its description is saved) and ad-studio-reference-search (embed the query).
//
// Same request as vault-embed and vault-search: OpenRouter's embeddings endpoint, model
// openai/text-embedding-3-small with dimensions 512, so a reference query vector can also be
// matched against the Vault's item_embeddings. EMBED_MODEL is the only place this file names the
// model; a Deno test checks the Vault functions still ask for the same model and size.
//
// No network access of its own: callers pass fetch in.

import type { FetchLike } from "./ad-studio-references.ts";

export const OPENROUTER_EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";
/** The embedding model, shared with the Vault (item_embeddings.model default). */
export const EMBED_MODEL = "openai/text-embedding-3-small";
/** Vector size; the database columns are vector(512). */
export const EMBED_DIMENSIONS = 512;
/** Longest text sent to the model (vault-search cuts queries at 4000, vault-embed items at 8000). */
export const MAX_EMBED_CHARS = 8000;

export class EmbedError extends Error {}

export interface EmbeddableReference {
  label: string | null;
  kind: string | null;
  description: string | null;
  tags: string[] | null;
}

/** The text embedded for a reference row: label, kind, description and tags. */
export function referenceEmbeddingText(row: EmbeddableReference): string {
  const parts = [
    row.label?.trim() ?? "",
    row.kind ? `Kind: ${row.kind}` : "",
    row.description?.trim() ?? "",
    row.tags && row.tags.length ? `Tags: ${row.tags.join(", ")}` : "",
  ].filter(Boolean);
  return parts.join("\n");
}

/** A vector as pgvector text, "[0.1,0.2,...]". */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

/**
 * Embed one text. Returns EMBED_DIMENSIONS finite numbers or throws EmbedError with a readable
 * message (the key is never in it).
 */
export async function embedText(fetcher: FetchLike, key: string, text: string): Promise<number[]> {
  if (!key) throw new EmbedError("Search is not set up on this server (no OpenRouter key).");
  const input = text.trim().slice(0, MAX_EMBED_CHARS);
  if (!input) throw new EmbedError("There is no text to index.");
  let res: Response;
  try {
    res = await fetcher(OPENROUTER_EMBEDDINGS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Verdanote Ad Studio" },
      body: JSON.stringify({ model: EMBED_MODEL, input, dimensions: EMBED_DIMENSIONS }),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new EmbedError(`The embedding service could not be reached: ${message.split(key).join("[key]")}`.slice(0, 300));
  }
  const body = await res.text();
  if (!res.ok) throw new EmbedError(`The embedding service answered ${res.status}.`);
  let parsed: { data?: Array<{ embedding?: unknown }> };
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new EmbedError("The embedding service sent an answer that is not JSON.");
  }
  const vector = parsed.data?.[0]?.embedding;
  if (
    !Array.isArray(vector) || vector.length !== EMBED_DIMENSIONS ||
    !vector.every((n) => typeof n === "number" && Number.isFinite(n))
  ) {
    throw new EmbedError(`The embedding service did not return ${EMBED_DIMENSIONS} numbers.`);
  }
  return vector as number[];
}

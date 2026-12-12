import type { FetchLike } from "./meeting-recaps.ts";

export const CHECKLIST_MODEL = "gemini-3.8-flash";
export const CHECKLIST_MODEL_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

export class ChecklistModelError extends Error {
  constructor(public readonly code: "auth_failed" | "provider_error" | "invalid_output") {
    super(code);
  }
}

interface ChecklistResponse {
  status?: string;
  steps?: ({ type?: string; content?: ({ type?: string; text?: string } | null)[] } | null)[];
}

export async function requestChecklist({
  apiKey, system, input, schema, listKey, fetcher = fetch,
}: {
  apiKey: string;
  system: string;
  input: string;
  schema: object;
  listKey: "props" | "gear";
  fetcher?: FetchLike;
}): Promise<unknown[]> {
  const response = await fetcher(CHECKLIST_MODEL_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: CHECKLIST_MODEL,
      store: false,
      system_instruction: system,
      input,
      generation_config: { max_output_tokens: 8_000 },
      response_format: { type: "text", mime_type: "application/json", schema },
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new ChecklistModelError(response.status === 401 || response.status === 403 ? "auth_failed" : "provider_error");
  }

  let body: ChecklistResponse;
  try {
    body = await response.json();
  } catch {
    throw new ChecklistModelError("invalid_output");
  }
  if (body?.status !== "completed" || !Array.isArray(body.steps)) {
    throw new ChecklistModelError("invalid_output");
  }
  const text = body.steps
    .flatMap((step) => step?.type === "model_output" && Array.isArray(step.content) ? step.content : [])
    .flatMap((part) => part?.type === "text" && typeof part.text === "string" ? [part.text] : [])
    .join("");
  let list: unknown;
  try {
    list = JSON.parse(text)?.[listKey];
  } catch {
    throw new ChecklistModelError("invalid_output");
  }
  if (!Array.isArray(list)) throw new ChecklistModelError("invalid_output");
  return list;
}

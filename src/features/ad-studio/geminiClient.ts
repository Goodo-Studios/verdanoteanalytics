/**
 * GeminiCall for the editor: every request goes to the ad-studio-generate edge function, which
 * adds the company Gemini key on the server and logs the call. No key ever exists in the browser.
 */
import { supabase } from "@/integrations/supabase/client";
import { GeminiCallError, type GeminiCall, type GeminiResponse } from "./engine/types";

/** One GeminiCall per Generate click: runId groups its calls so usage counts one generation. */
export function makeGeminiCall(accountId: string | null, runId: string | null = null, briefId?: string): GeminiCall {
  return async ({ kind, model, aspect, request }) => {
    const { data, error } = await supabase.functions.invoke("ad-studio-generate", {
      body: { account_id: accountId, kind, model, aspect_ratio: aspect ?? null, run_id: runId, ...(briefId ? { brief_id: briefId } : {}), request },
    });
    if (error) {
      const context = (error as { context?: unknown }).context;
      let message = error.message || "Generation failed";
      let status = 500;
      let upstream: number | undefined;
      if (context instanceof Response) {
        status = context.status;
        try {
          const body = await context.clone().json();
          if (body && typeof body.error === "string") message = body.error;
          if (body && typeof body.upstream_status === "number") upstream = body.upstream_status;
        } catch {
          // not JSON
        }
      }
      throw new GeminiCallError(message, status, upstream);
    }
    return data as GeminiResponse;
  };
}

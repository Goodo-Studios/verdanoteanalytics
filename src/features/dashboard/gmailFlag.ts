// The Google consent screen sends the browser back with ?gmail=connected|declined|error (the
// gmail-drafts callback adds it). The page reads it once, says what happened and removes it, so a
// reload does not repeat the message and a later connect never carries an old flag along.

export type GmailFlag = "connected" | "declined" | "error";

export function gmailFlagFrom(search: string): GmailFlag | null {
  const v = new URLSearchParams(search).get("gmail");
  return v === "connected" || v === "declined" || v === "error" ? v : null;
}

/** The query string with the gmail flag removed ("" or "?a=b"). */
export function withoutGmailFlag(search: string): string {
  const p = new URLSearchParams(search);
  p.delete("gmail");
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const GMAIL_FLAG_TEXT: Record<GmailFlag, string> = {
  connected: "Gmail connected.",
  declined: "Gmail was not connected: you declined on the Google screen.",
  error: "Gmail could not be connected. Try again.",
};

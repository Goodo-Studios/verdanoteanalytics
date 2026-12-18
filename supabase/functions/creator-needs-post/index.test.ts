// The creator-needs-post function: the monthly Slack post as plain text behind a header secret.
// Run: deno test --allow-all supabase/functions/creator-needs-post/
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { laYearMonth, nextMonth, sameSecret, slackPostText } from "../_shared/creator-needs-post.ts";

Deno.env.set("CREATOR_NEEDS_POST_NO_SERVE", "1");
const { handler } = await import("./index.ts");

const KEY = "test-post-key";
const LINKS = [
  { client_slug: "bearaby", client_name: "Bearaby", token: "tokB" },
  { client_slug: "glow", client_name: "Glow Co", token: "tokG" },
];
const NOW = () => Date.parse("2026-12-21T17:00:00Z");
const deps = (over: Record<string, unknown> = {}) => ({
  env: (n: string) => ({ CREATOR_NEEDS_POST_KEY: KEY, SITE_URL: "https://www.example.test/" } as Record<string, string>)[n],
  now: NOW,
  links: () => Promise.resolve(LINKS),
  ...over,
});
const req = (headers: Record<string, string> = {}, path = "") => new Request(`https://x/functions/v1/creator-needs-post${path}`, { headers });

Deno.test("with the key it returns next month's post with every client's link as plain text", async () => {
  const res = await handler(req({ "x-creator-needs-key": KEY }), deps());
  assertEquals(res.status, 200);
  assert((res.headers.get("content-type") ?? "").startsWith("text/plain"));
  const body = await res.text();
  assert(body.startsWith("Creator needs for January 2027."));
  assert(body.includes("- Bearaby: https://www.example.test/creator-needs/tokB?month=2027-01"));
  assert(body.includes("- Glow Co: https://www.example.test/creator-needs/tokG?month=2027-01"));
});

Deno.test("a missing or wrong key is refused and reads nothing", async () => {
  let read = 0;
  const d = deps({ links: () => { read++; return Promise.resolve(LINKS); } });
  assertEquals((await handler(req(), d)).status, 401);
  assertEquals((await handler(req({ "x-creator-needs-key": "nope" }), d)).status, 401);
  assertEquals(read, 0);
});

Deno.test("with no secret set the function is off", async () => {
  const res = await handler(req({ "x-creator-needs-key": KEY }), deps({ env: () => undefined }));
  assertEquals(res.status, 503);
});

Deno.test("a month can be asked for, and a bad one is refused", async () => {
  const ok = await handler(req({ "x-creator-needs-key": KEY }, "?month=2027-03"), deps());
  assert((await ok.text()).startsWith("Creator needs for March 2027."));
  assertEquals((await handler(req({ "x-creator-needs-key": KEY }, "?month=soon"), deps())).status, 400);
});

Deno.test("only GET and POST", async () => {
  assertEquals((await handler(new Request("https://x/", { method: "DELETE", headers: { "x-creator-needs-key": KEY } }), deps())).status, 405);
  assertEquals((await handler(new Request("https://x/", { method: "POST", headers: { "x-creator-needs-key": KEY } }), deps())).status, 200);
});

Deno.test("month helpers: December rolls into the next year, Los Angeles date decides the month", () => {
  assertEquals(nextMonth(2026, 11), "2027-01");
  assertEquals(nextMonth(2027, 0), "2027-02");
  assertEquals(laYearMonth(Date.parse("2027-01-01T05:00:00Z")), [2026, 11]);
  assertEquals(sameSecret("abc", "abc"), true);
  assertEquals(sameSecret("abc", "abd"), false);
  assertEquals(sameSecret("abc", "abcd"), false);
});

Deno.test("the text matches the panel's wording", () => {
  assertEquals(
    slackPostText("2027-01", [{ name: "A", token: "t" }], "https://o"),
    "Creator needs for January 2027. Strategists, please fill in the short form for your client (how many creators, type, must-haves, and any disclosures like kids on camera or alcohol):\n- A: https://o/creator-needs/t?month=2027-01",
  );
});

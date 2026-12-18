import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSlackWebApi } from "./slack-web-api.ts";
import { decodePhoto, inert, parseAsk, pickReply, shotCheckConfig, slackMessage } from "./shot-check.ts";

const SHOT = "11111111-1111-4111-8111-111111111111";
const CHECK = "22222222-2222-4222-8222-222222222222";
const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3));

Deno.test("decodePhoto: a small real JPEG passes; scripts, empty text and oversize do not", () => {
  assertEquals(decodePhoto(JPEG)?.length, 7);
  assertEquals(decodePhoto(`data:image/jpeg;base64,${JPEG}`)?.length, 7);
  assertEquals(decodePhoto(btoa("<html></html>")), null);
  assertEquals(decodePhoto(""), null);
  assertEquals(decodePhoto(42), null);
  assertEquals(decodePhoto("!!!!"), null);
  assertEquals(decodePhoto(btoa(String.fromCharCode(0xff, 0xd8, 0xff) + "x".repeat(300 * 1024))), null);
});

Deno.test("parseAsk: needs two ids and a question of 1 to 500 characters; a bad photo fails the whole ask", () => {
  const base = { shot_id: SHOT, check_id: CHECK, question: "  Is it ok?  " };
  const ok = parseAsk(base);
  assert(ok.ok && ok.value.question === "Is it ok?" && ok.value.photo === null);
  assert(parseAsk({ ...base, photo: JPEG }).ok);
  assert(!parseAsk({ ...base, photo: "garbage" }).ok);
  assert(!parseAsk({ ...base, question: "   " }).ok);
  assert(!parseAsk({ ...base, question: "x".repeat(501) }).ok);
  assert(!parseAsk({ ...base, shot_id: "1" }).ok);
  assert(!parseAsk({ ...base, check_id: undefined }).ok);
});

Deno.test("slackMessage: user text cannot ping the channel or make a link", () => {
  assertEquals(inert("hi @channel & <!here> @everyone"), "hi @\u200bchannel &amp; &lt;!here&gt; @\u200beveryone");
  const text = slackMessage({ clientName: "Acme", shootDate: "2026-12-20", assetName: "A", shotText: "S", question: "@here look <http://evil.example|x>", photoUrl: null });
  assert(!text.includes("<http"));
  assert(!text.includes("@here"));
  assert(!text.includes("Photo:"));
  assert(text.startsWith("Shot check from set (Acme, 2026-12-20)"));
});

Deno.test("pickReply: first person's message after the opener; bots and system lines are skipped", () => {
  const parent = "1.0";
  assertEquals(pickReply([{ ts: "1.0", text: "opener" }], parent), null);
  assertEquals(pickReply([{ ts: "1.0", text: "opener" }, { ts: "2.0", text: "x", bot_id: "B" }, { ts: "3.0", text: "joined", subtype: "channel_join" }], parent), null);
  assertEquals(pickReply([{ ts: "1.0", text: "opener" }, { ts: "2.0", text: "   " }, { ts: "3.0", text: " Use the 35 " }, { ts: "4.0", text: "later" }], parent), "Use the 35");
  assertEquals(pickReply("nope", parent), null);
  assertEquals(pickReply([null, 3, { ts: "5.0", text: "ok" }], parent), "ok");
});

Deno.test("shotCheckConfig: needs a token and a channel id; a guess is not a channel", () => {
  const env = (m: Record<string, string>) => (n: string) => m[n];
  assertEquals(shotCheckConfig(env({ SLACK_BOT_TOKEN: "t", SLACK_SHOT_CHECK_CHANNEL_ID: "C0123456789" })), { token: "t", channel: "C0123456789" });
  assertEquals(shotCheckConfig(env({ SLACK_BOT_TOKEN: "t" })), null);
  assertEquals(shotCheckConfig(env({ SLACK_SHOT_CHECK_CHANNEL_ID: "C0123456789" })), null);
  assertEquals(shotCheckConfig(env({ SLACK_BOT_TOKEN: "t", SLACK_SHOT_CHECK_CHANNEL_ID: "#general" })), null);
  assertEquals(shotCheckConfig(env({ SLACK_BOT_TOKEN: "  ", SLACK_SHOT_CHECK_CHANNEL_ID: "C0123456789" })), null);
});

Deno.test("slack client: replies asks conversations.replies with the thread, and never carries the token in the result", async () => {
  const seen: { url: string; body: string }[] = [];
  const api = createSlackWebApi({
    token: "fake-bot-credential-for-tests",
    fetch: (url, init) => {
      seen.push({ url, body: String(init.body) });
      return Promise.resolve(new Response(JSON.stringify({ ok: true, messages: [{ ts: "1.0", text: "a" }] }), { status: 200 }));
    },
  });
  const out = await api.replies("C0123456789", "1.0");
  assertEquals(out.kind, "ok");
  assertEquals(seen[0].url, "https://slack.com/api/conversations.replies");
  assertEquals(new URLSearchParams(seen[0].body).get("channel"), "C0123456789");
  assertEquals(new URLSearchParams(seen[0].body).get("ts"), "1.0");
  assert(!JSON.stringify(out).includes("fake-bot-credential"));
});

import { handlePending, prepareDraft } from "./handler.ts";
import { assertEquals, assertMatch, fail } from "https://deno.land/std@0.224.0/assert/mod.ts";

const first = { creator_name: "Test One", creator_email: "one@example.test", client_slug: "sample",
  contract_start: "2026-10-01", contract_link: "https://example.test/contract" };
const second = { ...first, creator_name: "Test Two", creator_email: "two@example.test" };
const request = new Request("https://example.test/");
Deno.test("a staff read key gets one draft with one line per creator across pages", async () => {
  const response = await handlePending(request, ["read"], () => Promise.resolve("employee"),
    (from) => Promise.resolve([first, first, second].slice(from, from + 1)));
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assertEquals(result.count, 3);
  assertEquals(result.rows, undefined);
  assertEquals(Object.keys(result.draft).sort(), ["body", "subject"]);
  assertEquals(result.draft.body.split("\n").length, 2);
  assertMatch(result.draft.body, /two@example.test/);
});
Deno.test("incomplete or empty results never produce a draft", () => {
  assertEquals(prepareDraft([]).draft, null);
  const result = prepareDraft([first, { ...second, contract_link: "contract.pdf" }]);
  assertEquals(result.incomplete, 1);
  assertEquals(result.draft, null);
});
Deno.test("client keys, missing scope and writes never read the table", async () => {
  const page = () => fail("unexpected table read");
  assertEquals((await handlePending(request, ["read"], () => Promise.resolve("client"), page)).status, 403);
  assertEquals((await handlePending(request, [], () => Promise.resolve("builder"), page)).status, 403);
  const post = new Request(request, { method: "POST" });
  assertEquals((await handlePending(post, ["read"], () => Promise.resolve("builder"), page)).status, 405);
});
Deno.test("a failed later page never yields a partial draft", async () => {
  const response = await handlePending(request, ["read"], () => Promise.resolve("builder"), (from) => {
    if (from) return Promise.reject(new Error("read failed"));
    return Promise.resolve([first]);
  });
  assertEquals(response.status, 503);
  assertEquals((await response.json()).draft, undefined);
});

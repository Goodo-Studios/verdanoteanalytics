import { handlePending, prepareDraft } from "./handler.ts";
import { strict as assert } from "node:assert";

const first = { creator_name: "Test One", creator_email: "one@example.test", client_slug: "sample",
  contract_start: "2026-10-01", contract_link: "https://example.test/contract" };
const second = { ...first, creator_name: "Test Two", creator_email: "two@example.test" };
const request = new Request("https://example.test/");
Deno.test("a staff read key gets one draft with one line per creator across pages", async () => {
  const response = await handlePending(request, ["read"], () => Promise.resolve("employee"),
    (from) => Promise.resolve([first, first, second].slice(from, from + 1)));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.equal(result.count, 3);
  assert.equal(result.rows, undefined);
  assert.deepEqual(Object.keys(result.draft).sort(), ["body", "subject"]);
  assert.equal(result.draft.body.split("\n").length, 2);
  assert.match(result.draft.body, /two@example.test/);
});
Deno.test("incomplete or empty results never produce a draft", () => {
  assert.equal(prepareDraft([]).draft, null);
  const result = prepareDraft([first, { ...second, contract_link: "contract.pdf" }]);
  assert.equal(result.incomplete, 1);
  assert.equal(result.draft, null);
});
Deno.test("client keys, missing scope and writes never read the table", async () => {
  const page = () => assert.fail("unexpected table read");
  assert.equal((await handlePending(request, ["read"], () => Promise.resolve("client"), page)).status, 403);
  assert.equal((await handlePending(request, [], () => Promise.resolve("builder"), page)).status, 403);
  const post = new Request(request, { method: "POST" });
  assert.equal((await handlePending(post, ["read"], () => Promise.resolve("builder"), page)).status, 405);
});
Deno.test("a failed later page never yields a partial draft", async () => {
  const response = await handlePending(request, ["read"], () => Promise.resolve("builder"), (from) => {
    if (from) return Promise.reject(new Error("read failed"));
    return Promise.resolve([first]);
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).draft, undefined);
});

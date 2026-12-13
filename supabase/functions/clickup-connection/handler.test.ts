import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { type ConnectionDeps, handler } from "./handler.ts";

const token = "pk_fixture-example";
const metadata = { clickup_user_id: "123", clickup_username: "Ada", connected_at: "2026-12-12T00:00:00Z" };
const unused = () => Promise.reject(new Error("Unexpected call"));
const deps: ConnectionDeps = {
  userId: (jwt) => Promise.resolve(jwt === "fixture-jwt" ? "current-user" : jwt === "client-jwt" ? "client-user" : null),
  isStaff: (userId) => Promise.resolve(userId === "current-user"),
  status: unused,
  connect: unused,
  disconnect: unused,
  fetch: unused,
};

function request(body: object, jwt = "fixture-jwt") {
  return new Request("https://example.test/clickup-connection", {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.test("connection preflight is public but management requires a verified user", async () => {
  const res = await handler(new Request("https://example.test", { method: "OPTIONS" }), deps);
  assertEquals(res.status, 200);
  assert(res.headers.has("Access-Control-Allow-Origin"));
  const denied = await handler(request({ action: "connect", token }, "invalid"), deps);
  assertEquals(denied.status, 401);
});

Deno.test("connect verifies the personal token, uses the authenticated login, and returns metadata", async () => {
  const res = await handler(request({ action: "connect", token, userId: "someone-else" }), {
    ...deps,
    fetch: (url, init) => {
      assertEquals(url, "https://api.clickup.com/api/v2/user");
      assertEquals(init?.method ?? "GET", "GET");
      assertEquals(init?.redirect, "error");
      assertEquals(new Headers(init?.headers).get("authorization"), token);
      return Promise.resolve(Response.json({ user: { id: 123, username: "Ada" } }));
    },
    connect: (userId, supplied, account) => {
      assertEquals(userId, "current-user");
      assertEquals(supplied, token);
      assertEquals(account, { id: "123", username: "Ada" });
      return Promise.resolve(metadata);
    },
  });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { connection: metadata });
});

Deno.test("invalid credentials and upstream bodies cannot reach storage or be echoed", async () => {
  const res = await handler(request({ action: "connect", token }), {
    ...deps,
    fetch: () => Promise.resolve(new Response(token, { status: 401 })),
  });
  assertEquals(res.status, 400);
  assert(!(await res.text()).includes(token));
});

Deno.test("a client (non-staff) login cannot connect a ClickUp token or read status, but can disconnect", async () => {
  // deps.fetch and deps.connect reject: reaching either would fail the test.
  const connect = await handler(request({ action: "connect", token }, "client-jwt"), deps);
  assertEquals(connect.status, 403);
  assert(!(await connect.text()).includes(token));
  const status = await handler(request({ action: "status" }, "client-jwt"), deps);
  assertEquals(status.status, 403);
  const removed = await handler(request({ action: "disconnect" }, "client-jwt"), {
    ...deps,
    disconnect: (userId) => {
      assertEquals(userId, "client-user");
      return Promise.resolve();
    },
  });
  assertEquals(removed.status, 200);
});

Deno.test("status and disconnect operate on the authenticated login", async () => {
  const response = await handler(request({ action: "status", userId: "other" }), {
    ...deps,
    status: (userId) => {
      assertEquals(userId, "current-user");
      return Promise.resolve(metadata);
    },
  });
  assertEquals(await response.json(), { connection: metadata });
  const removed = await handler(request({ action: "disconnect", userId: "other" }), {
    ...deps,
    disconnect: (userId) => {
      assertEquals(userId, "current-user");
      return Promise.resolve();
    },
  });
  assertEquals(await removed.json(), { connection: null });
});

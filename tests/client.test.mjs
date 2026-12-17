import { strict as assert } from "node:assert";
import { test } from "node:test";
import { InicontentClient } from "../dist/client.js";

function stubFetch(handler) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), init });
    const { status = 200, body } = handler(String(url), init);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchFn };
}

test("listRows builds Inison options/where params and sends the Bearer session", async () => {
  const { calls, fetchFn } = stubFetch(() => ({
    body: {
      result: [{ id: 1, title: "Hello" }],
      code: 202,
      options: { page: 1, perPage: 2, total: 1, totalPages: 1 },
    },
  }));
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    database: "blog",
    sessionId: "sid-env",
    fetch: fetchFn,
  });

  const envelope = await client.listRows("blog", "posts", {
    where: { status: "published" },
    page: 1,
    perPage: 2,
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, "https://api.test/blog/posts");
  const options = url.searchParams.get("options") ?? "";
  assert.ok(options.includes("page:1"), options);
  assert.ok(options.includes("perPage:2"), options);
  const where = url.searchParams.get("where") ?? "";
  assert.ok(where.includes("status"), where);
  assert.ok(where.includes("published"), where);
  assert.equal(calls[0].init.headers.Authorization, "Bearer sid-env");
  assert.equal(envelope.result.length, 1);
  assert.deepEqual(envelope.options.total, 1);
});

test("envelope with result null throws with server message and code", async () => {
  const { fetchFn } = stubFetch(() => ({
    body: { result: null, message: "accessDenied", code: 403 },
  }));
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    database: "blog",
    sessionId: "sid-env",
    fetch: fetchFn,
  });
  await assert.rejects(client.listRows("blog", "posts"), /accessDenied/);
});

test("username/password sign-in bootstraps once and caches per database", async () => {
  const { calls, fetchFn } = stubFetch((url) =>
    url.includes("/auth/signin")
      ? { body: { result: { sessionID: "sid-1" }, code: "loginSuccess" } }
      : { body: { result: [], code: 202 } },
  );
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    database: "blog",
    username: "admin",
    password: "secret",
    fetch: fetchFn,
  });

  await client.listRows("blog", "posts");
  await client.listRows("blog", "posts");

  const signins = calls.filter((c) => c.url.includes("/auth/signin"));
  assert.equal(signins.length, 1);
  assert.equal(signins[0].init.method, "PUT");
  assert.deepEqual(JSON.parse(signins[0].init.body), {
    username: "admin",
    password: "secret",
  });
  const dataCalls = calls.filter((c) => !c.url.includes("/auth/signin"));
  assert.equal(dataCalls.length, 2);
  assert.equal(dataCalls[0].init.headers.Authorization, "Bearer sid-1");
  assert.equal(dataCalls[1].init.headers.Authorization, "Bearer sid-1");
});

test("missing session configuration fails before any data request", async () => {
  let fetchCalls = 0;
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    database: "blog",
    fetch: async () => {
      fetchCalls++;
      throw new Error("must not be called");
    },
  });
  await assert.rejects(
    client.listRows("blog", "posts"),
    /No session configured/,
  );
  assert.equal(fetchCalls, 0);
});

test("create/update/delete use the documented methods, paths and bodies", async () => {
  const { calls, fetchFn } = stubFetch(() => ({
    body: { result: { id: 7 }, code: 201 },
  }));
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    sessionId: "sid-env",
    fetch: fetchFn,
  });

  await client.createRow("blog", "posts", { title: "New" });
  assert.equal(calls[0].init.method, "POST");
  assert.ok(calls[0].url.endsWith("/blog/posts"), calls[0].url);
  assert.deepEqual(JSON.parse(calls[0].init.body), { title: "New" });

  await client.updateRow("blog", "posts", 42, { title: "Edited" });
  assert.equal(calls[1].init.method, "PUT");
  assert.ok(calls[1].url.endsWith("/blog/posts/42"), calls[1].url);

  await client.deleteRow("blog", "posts", 42);
  assert.equal(calls[2].init.method, "DELETE");
  assert.ok(calls[2].url.endsWith("/blog/posts/42"), calls[2].url);
});

test("sumRows sends columns and Inison where as query params", async () => {
  const { calls, fetchFn } = stubFetch(() => ({
    body: { result: { total: 4250 }, code: 200 },
  }));
  const client = new InicontentClient({
    apiBase: "https://api.test/",
    sessionId: "sid-env",
    fetch: fetchFn,
  });
  const envelope = await client.sumRows("blog", "orders", {
    columns: ["total"],
    where: { status: "paid" },
  });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/blog/orders/sum");
  assert.equal(url.searchParams.get("columns"), "total");
  assert.ok((url.searchParams.get("where") ?? "").includes("paid"));
  assert.deepEqual(envelope.result, { total: 4250 });
});

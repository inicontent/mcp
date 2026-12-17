/**
 * Agent-path dry run (offline).
 *
 * Spawns the built MCP server over stdio and drives it with the SDK client
 * against a tiny in-memory stub of the documented REST contract (envelope,
 * Bearer auth, Inison list params). This proves the agent flow — discover,
 * describe, query, create, update, aggregate, delete — without touching
 * any real database. Run: npm run example:dry-run
 */

import http from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SCHEMA = [
  { key: "title", type: "string", required: true },
  { key: "slug", type: "string", required: true, unique: true },
  { key: "status", type: "string" },
  { key: "views", type: "number" },
];

const posts = [];
let nextId = 1;

function send(res, result, code = 200, options) {
  const body = { result, message: "", code, ...(options ? { options } : {}) };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const authorized = req.headers.authorization === "Bearer dry-run-session";

  if (req.method === "PUT" && segments[2] === "auth") {
    return send(res, { sessionID: "dry-run-session" }, "loginSuccess");
  }
  if (req.method === "GET" && segments[0] === "inicontent" && segments[1] === "regions") {
    return send(res, [{ code: "eu", name: "Europe (Paris)", apiUrl: "https://api.inicontent.com/" }], 202);
  }
  if (!authorized) return send(res, null, 403);
  if (req.method === "GET" && segments[0] === "inicontent" && segments[1] === "databases") {
    return send(res, { slug: segments[2], tables: [{ slug: "posts", allowedMethods: "crud", schema: SCHEMA }] }, 202);
  }

  const [db, table, tail] = segments;
  if (db !== "dryrun" || table !== "posts") return send(res, null, 404);

  if (req.method === "GET" && tail === "sum") {
    const total = posts.reduce((sum, p) => sum + (p.views ?? 0), 0);
    return send(res, total, 200);
  }
  if (req.method === "GET" && !tail) {
    const where = url.searchParams.get("where") ?? "";
    const perPage = Number(/perPage:(-?\d+)/.exec(url.searchParams.get("options") ?? "")?.[1] ?? 15);
    const page = Number(/page:(\d+)/.exec(url.searchParams.get("options") ?? "")?.[1] ?? 1);
    let rows = posts;
    const statusMatch = /status:([A-Za-z]+)/.exec(where);
    if (statusMatch) rows = rows.filter((p) => p.status === statusMatch[1]);
    const total = rows.length;
    const sliced = perPage === -1 ? rows : rows.slice((page - 1) * perPage, page * perPage);
    return send(res, sliced, 202, { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) });
  }
  if (req.method === "GET" && tail) {
    const row = posts.find((p) => String(p.id) === tail);
    return row ? send(res, row, 202) : send(res, null, 404);
  }
  if (req.method === "POST" && !tail) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const data = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    const row = { id: nextId++, ...data };
    posts.push(row);
    return send(res, row, 201);
  }
  if (req.method === "PUT" && tail) {
    const row = posts.find((p) => String(p.id) === tail);
    if (!row) return send(res, null, 404);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    Object.assign(row, JSON.parse(Buffer.concat(chunks).toString() || "{}"));
    return send(res, row, 200);
  }
  if (req.method === "DELETE" && tail) {
    const idx = posts.findIndex((p) => String(p.id) === tail);
    if (idx === -1) return send(res, null, 404);
    posts.splice(idx, 1);
    return send(res, true, 200);
  }
  return send(res, null, 404);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

function toolText(result) {
  if (result.isError) throw new Error(result.content?.[0]?.text ?? "tool error");
  return JSON.parse(result.content[0].text);
}

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  env: {
    ...process.env,
    INICONTENT_API_BASE: `http://127.0.0.1:${port}/`,
    INICONTENT_DATABASE: "dryrun",
    INICONTENT_SESSION_ID: "dry-run-session",
  },
});
const client = new Client({ name: "dry-run", version: "0.0.0" });
await client.connect(transport);

try {
  const regions = toolText(await client.callTool({ name: "inicontent_list_regions", arguments: {} }));
  console.log(`PASS list_regions -> ${regions.result.length} region(s)`);

  const described = toolText(await client.callTool({ name: "inicontent_describe_table", arguments: { table: "posts" } }));
  console.log(`PASS describe_table -> fields: ${described.schema.map((f) => f.key).join(",")}`);

  const created = toolText(await client.callTool({
    name: "inicontent_create_row",
    arguments: { table: "posts", data: { title: "Dry run post", slug: "dry-run-post", status: "published", views: 41 } },
  }));
  console.log(`PASS create_row -> id=${created.result.id} code=${created.code}`);

  const listed = toolText(await client.callTool({
    name: "inicontent_list_rows",
    arguments: { table: "posts", where: { status: "published" }, perPage: 10 },
  }));
  console.log(`PASS list_rows(where published) -> ${listed.result.length} row(s), total=${listed.options.total}`);

  const updated = toolText(await client.callTool({
    name: "inicontent_update_row",
    arguments: { table: "posts", id: created.result.id, data: { views: 42 } },
  }));
  console.log(`PASS update_row -> views=${updated.result.views}`);

  const sum = toolText(await client.callTool({
    name: "inicontent_sum_rows",
    arguments: { table: "posts", columns: "views" },
  }));
  console.log(`PASS sum_rows -> ${sum.result}`);

  const deleted = toolText(await client.callTool({
    name: "inicontent_delete_row",
    arguments: { table: "posts", id: created.result.id },
  }));
  console.log(`PASS delete_row -> ${deleted.result}`);

  const after = toolText(await client.callTool({
    name: "inicontent_list_rows",
    arguments: { table: "posts" },
  }));
  console.log(`PASS list_rows after delete -> ${after.result.length} row(s)`);
  console.log("AGENT DRY RUN: ALL STEPS PASSED");
} finally {
  await client.close();
  server.close();
}

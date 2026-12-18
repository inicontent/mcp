import { strict as assert } from "node:assert";
import { after, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inmemory.js";
import { createMcpServer } from "../dist/server.js";

function fakeClient() {
  const calls = [];
  const record = (method) => async (...args) => {
    calls.push({ method, args });
    if (method === "describeDatabase") {
      return {
        result: {
          slug: args[0],
          tables: [
            { slug: "posts", allowedMethods: "crud", schema: [] },
            { slug: "pages", allowedMethods: "r", schema: [] },
          ],
        },
        code: 202,
      };
    }
    if (method === "listRegions") {
      return { result: [{ code: "eu", apiUrl: "https://eu-api.inicontent.com/" }] };
    }
    return { result: { ok: true }, code: 200 };
  };
  return {
    calls,
    resolveDatabase(database) {
      return database?.trim() || "blog";
    },
    listRegions: record("listRegions"),
    describeDatabase: record("describeDatabase"),
    listDatabases: record("listDatabases"),
    listRows: record("listRows"),
    getRow: record("getRow"),
    createRow: record("createRow"),
    updateRow: record("updateRow"),
    deleteRow: record("deleteRow"),
    sumRows: record("sumRows"),
  };
}

const fake = fakeClient();
const server = createMcpServer(fake);
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "test", version: "0.0.0" });
await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

after(async () => {
  await client.close();
  await server.close();
});

function toolJson(result) {
  assert.equal(result.isError, undefined);
  const text = result.content?.[0]?.text;
  assert.equal(typeof text, "string");
  return JSON.parse(text);
}

test("server lists the v1 tool set", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "inicontent_create_row",
    "inicontent_delete_row",
    "inicontent_describe_database",
    "inicontent_describe_table",
    "inicontent_get_row",
    "inicontent_list_databases",
    "inicontent_list_regions",
    "inicontent_list_rows",
    "inicontent_sum_rows",
    "inicontent_update_row",
  ]);
});

test("describe_table resolves the default database and returns one table", async () => {
  fake.calls.length = 0;
  const result = await client.callTool({
    name: "inicontent_describe_table",
    arguments: { table: "posts" },
  });
  const table = toolJson(result);
  assert.equal(table.slug, "posts");
  assert.deepEqual(fake.calls, [{ method: "describeDatabase", args: ["blog"] }]);
});

test("describe_table errors clearly for an unknown table", async () => {
  const result = await client.callTool({
    name: "inicontent_describe_table",
    arguments: { table: "nope" },
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Table not found/);
});

test("list_rows forwards filters and pagination options", async () => {
  fake.calls.length = 0;
  const result = await client.callTool({
    name: "inicontent_list_rows",
    arguments: {
      table: "posts",
      where: { status: "published" },
      perPage: 2,
      page: 1,
    },
  });
  toolJson(result);
  assert.deepEqual(fake.calls, [
    {
      method: "listRows",
      args: [
        "blog",
        "posts",
        {
          where: { status: "published" },
          page: 1,
          perPage: 2,
          columns: undefined,
          sort: undefined,
          locale: undefined,
        },
      ],
    },
  ]);
});

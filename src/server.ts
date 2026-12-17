/**
 * MCP server exposing Inicontent database tools over a scoped session.
 *
 * This is a relay, not a second authority: every call goes to the REST API
 * with the configured Bearer session, so table flows (`onRequest` /
 * `onResponse`), role visibility, computed fields and `allowedMethods`
 * stay enforced server-side exactly as for direct REST calls.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { InicontentClientLike } from "./client.js";

function jsonContent(value: unknown) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(value, null, 2) },
    ],
  };
}

const databaseField = z
  .string()
  .optional()
  .describe(
    "Database slug. Defaults to INICONTENT_DATABASE when not provided.",
  );

export function createMcpServer(client: InicontentClientLike): McpServer {
  const server = new McpServer(
    { name: "inicontent", version: "0.1.0" },
    {
      instructions: [
        "Inicontent tools operate on one database with a scoped Bearer session (never a query-string SID).",
        "Flows, roles, computed fields and allowedMethods are enforced server-side.",
        "Never send computed-field keys in create/update bodies; read describe output first.",
        "Aggregates go through inicontent_sum_rows, never by summing paged rows locally.",
      ].join(" "),
    },
  );

  server.registerTool(
    "inicontent_list_regions",
    {
      description:
        "List the API regions that host Inicontent databases, with each region's API base URL. Public; no session needed.",
      inputSchema: {},
    },
    async () => jsonContent(await client.listRegions()),
  );

  server.registerTool(
    "inicontent_describe_database",
    {
      description:
        "Get full metadata for one database: slug, languages, roles, domains and every table with its schema, allowedMethods and config.",
      inputSchema: { database: databaseField },
    },
    async ({ database }) =>
      jsonContent(
        await client.describeDatabase(client.resolveDatabase(database)),
      ),
  );

  server.registerTool(
    "inicontent_describe_table",
    {
      description:
        "Get one table's metadata (schema fields, allowedMethods, columns, flows) from the database description. Read this before writing rows.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug, e.g. \"posts\""),
      },
    },
    async ({ database, table }) => {
      const db = client.resolveDatabase(database);
      const envelope = await client.describeDatabase(db);
      const result = envelope.result as {
        tables?: Array<Record<string, unknown>>;
      } | null;
      const found = result?.tables?.find((t) => t.slug === table);
      if (!found) {
        throw new Error(`Table not found in database ${db}: ${table}`);
      }
      return jsonContent(found);
    },
  );

  server.registerTool(
    "inicontent_list_databases",
    {
      description:
        "List databases visible to the platform session (requires a platform-scoped session in INICONTENT_SESSION_ID).",
      inputSchema: {},
    },
    async () => jsonContent(await client.listDatabases()),
  );

  server.registerTool(
    "inicontent_list_rows",
    {
      description:
        "List rows from a table with optional where filters (Inibase operators as plain values, e.g. {status:\"published\"}, {age:\">18\"}, {and:{...}}), pagination, column projection and sorting. Returns rows plus pagination options.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        where: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Filter object, e.g. { status: \"published\" }"),
        page: z.number().int().positive().optional().describe("1-based page (default 1)"),
        perPage: z
          .number()
          .int()
          .optional()
          .describe("Rows per page (default 15; -1 returns all)"),
        columns: z
          .array(z.string())
          .optional()
          .describe("Projection; prefix \"!\" to exclude a column"),
        sort: z
          .union([
            z.string(),
            z.array(z.string()),
            z.record(z.string(), z.number()),
          ])
          .optional()
          .describe("Sort by field name, list, or { field: 1 | -1 }"),
        locale: z
          .enum(["ar", "en", "fr", "es"])
          .optional()
          .describe("Translation locale for localized fields"),
      },
    },
    async ({ database, table, where, page, perPage, columns, sort, locale }) =>
      jsonContent(
        await client.listRows(client.resolveDatabase(database), table, {
          where,
          page,
          perPage,
          columns,
          sort,
          locale,
        }),
      ),
  );

  server.registerTool(
    "inicontent_get_row",
    {
      description: "Get a single row by id from a table.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        id: z.union([z.string(), z.number()]).describe("Row id"),
        locale: z.enum(["ar", "en", "fr", "es"]).optional(),
      },
    },
    async ({ database, table, id, locale }) =>
      jsonContent(
        await client.getRow(
          client.resolveDatabase(database),
          table,
          id,
          locale,
        ),
      ),
  );

  server.registerTool(
    "inicontent_create_row",
    {
      description:
        "Create one row (object) or bulk-create rows (array) in a table. Never include computed fields or a client-assigned id.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        data: z
          .unknown()
          .describe("Row object, or array of row objects for bulk create"),
      },
    },
    async ({ database, table, data }) =>
      jsonContent(
        await client.createRow(client.resolveDatabase(database), table, data),
      ),
  );

  server.registerTool(
    "inicontent_update_row",
    {
      description:
        "Update one row by id. Never include computed fields in the patch.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        id: z.union([z.string(), z.number()]).describe("Row id"),
        data: z
          .record(z.string(), z.unknown())
          .describe("Fields to change"),
      },
    },
    async ({ database, table, id, data }) =>
      jsonContent(
        await client.updateRow(
          client.resolveDatabase(database),
          table,
          id,
          data,
        ),
      ),
  );

  server.registerTool(
    "inicontent_delete_row",
    {
      description: "Delete one row by id.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        id: z.union([z.string(), z.number()]).describe("Row id"),
      },
    },
    async ({ database, table, id }) =>
      jsonContent(
        await client.deleteRow(client.resolveDatabase(database), table, id),
      ),
  );

  server.registerTool(
    "inicontent_sum_rows",
    {
      description:
        "Server-side aggregate: sum one or more numeric columns over rows matching an optional where filter. Never sum paged rows locally.",
      inputSchema: {
        database: databaseField,
        table: z.string().describe("Table slug"),
        columns: z
          .union([z.string(), z.array(z.string())])
          .describe("Column name or list of column names to sum"),
        where: z.record(z.string(), z.unknown()).optional(),
        nested: z
          .boolean()
          .optional()
          .describe("True to aggregate per element of array-of-objects columns"),
        locale: z.enum(["ar", "en", "fr", "es"]).optional(),
      },
    },
    async ({ database, table, columns, where, nested, locale }) =>
      jsonContent(
        await client.sumRows(client.resolveDatabase(database), table, {
          columns,
          where,
          nested,
          locale,
        }),
      ),
  );

  return server;
}

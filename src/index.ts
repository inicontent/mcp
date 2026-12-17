#!/usr/bin/env node
/**
 * Inicontent MCP server entrypoint (stdio transport).
 *
 * Configuration (env):
 *   INICONTENT_API_BASE    API origin (default https://api.inicontent.com/)
 *   INICONTENT_DATABASE    default database slug for tool calls
 *   INICONTENT_SESSION_ID  scoped agent session (Bearer) — preferred
 *   INICONTENT_USERNAME / INICONTENT_PASSWORD
 *                          fallback: sign in per database when no SID set
 *   INICONTENT_LOCALE      sign-in locale (default en)
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { InicontentClient } from "./client.js";
import { createMcpServer } from "./server.js";

const client = InicontentClient.fromEnv();
const server = createMcpServer(client);
await server.connect(new StdioServerTransport());

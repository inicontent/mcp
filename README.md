# @inicontent/mcp

MCP server for [Inicontent](https://inicontent.com) databases. It gives AI
agents scoped-session tools over the same REST API documented at
<https://inicontent.com/docs/agents> — sign-in sessions stay Bearer-only,
and table flows (`onRequest`/`onResponse`), roles, computed fields and
`allowedMethods` remain enforced server-side on every call.

## Install / configure

No install needed with `npx`. Point your MCP client at the package:

```json
{
  "mcpServers": {
    "inicontent": {
      "command": "npx",
      "args": ["-y", "@inicontent/mcp"],
      "env": {
        "INICONTENT_DATABASE": "my-database",
        "INICONTENT_SESSION_ID": "<scoped-session-id>"
      }
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.inicontent]
command = "npx"
args = ["-y", "@inicontent/mcp"]

[mcp_servers.inicontent.env]
INICONTENT_DATABASE = "my-database"
INICONTENT_SESSION_ID = "<scoped-session-id>"
```

## Configuration

| Env var | Required | Description |
| --- | --- | --- |
| `INICONTENT_DATABASE` | for most tools | Default database slug; tools also accept a `database` argument |
| `INICONTENT_SESSION_ID` | one of the two auth options | Scoped agent session (Bearer). Bound to one database/region by the server — never reuse across tenants |
| `INICONTENT_USERNAME` + `INICONTENT_PASSWORD` | alternative | Sign in per database when no session id is set |
| `INICONTENT_API_BASE` | optional | API origin (default `https://api.inicontent.com/`, the Paris/main region). Use the region's `apiUrl` from `inicontent_list_regions` for tenant databases hosted elsewhere |
| `INICONTENT_LOCALE` | optional | Sign-in locale (default `en`) |

Treat the session id like a password: never paste it into chat, issues,
URLs or committed files. Prefer a scoped, low-privilege session minted for
the agent over a human admin session.

## Tools

| Tool | Description |
| --- | --- |
| `inicontent_list_regions` | List regions + API base URLs (public) |
| `inicontent_list_databases` | List visible databases (platform session) |
| `inicontent_describe_database` | Full metadata: tables, schemas, roles, languages |
| `inicontent_describe_table` | One table's schema/allowedMethods/flows — read before writing |
| `inicontent_list_rows` | Query rows with `where` filters (plain objects, e.g. `{status:"published"}`, `{age:">18"}`), pagination, projection, sort |
| `inicontent_get_row` | Get one row by id |
| `inicontent_create_row` | Create one row or bulk-create (array); never send computed fields |
| `inicontent_update_row` | Patch one row by id; never send computed fields |
| `inicontent_delete_row` | Delete one row by id |
| `inicontent_sum_rows` | Server-side column sums over a filter |

Responses unwrap the API envelope (`{ result, message, code }`): tools
return `result` (plus pagination `options` on lists) and surface failures
as tool errors with the server message and code.

## Development

```sh
git clone https://github.com/inicontent/mcp
cd mcp
npm install
npm test        # builds, then runs node:test suites (stubbed HTTP + in-memory MCP)
npm run build   # type-checks and emits dist/
```

## Roadmap

- `inicontent_create_project` — scaffold a starter app for custom code
- Schema/table administration tools (read-merge-write per the hard rules)
- Asset upload helpers

## License

Apache-2.0

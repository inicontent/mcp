/**
 * Inicontent REST client for the MCP server.
 *
 * A thin, honest wrapper over the documented agent REST contract
 * (https://inicontent.com/docs/agents):
 *  - Bearer session header only, never a query-string SID. Sessions are
 *    treated as secrets: never logged, never put in URLs.
 *  - Responses use the { result, message, code } envelope. `result: null`
 *    means failure even on HTTP 200, so every call unwraps or throws.
 *  - List filters/pagination are Inison-stringified via the `inison`
 *    package (the same serializer the platform uses), URL-encoded.
 *  - Table flows (`onRequest`/`onResponse`) stay enforced server-side;
 *    this client only relays calls.
 */

import Inison from "inison";

const stringifyInison = (
  Inison as unknown as { stringify: (value: unknown) => string }
).stringify;

export interface Envelope<T = unknown> {
  result: T;
  message?: unknown;
  code?: unknown;
  options?: unknown;
}

export interface ListRowsOptions {
  where?: Record<string, unknown>;
  page?: number;
  perPage?: number;
  columns?: string[];
  sort?: string | string[] | Record<string, number>;
  locale?: string;
}

export interface SumRowsOptions {
  columns: string | string[];
  where?: Record<string, unknown>;
  nested?: boolean;
  locale?: string;
}

export interface InicontentClientConfig {
  apiBase?: string;
  database?: string;
  sessionId?: string;
  username?: string;
  password?: string;
  locale?: string;
  fetch?: typeof fetch;
}

/** Structural surface the MCP server depends on (fakeable in tests). */
export interface InicontentClientLike {
  resolveDatabase(database?: string): string;
  listRegions(): Promise<Envelope>;
  describeDatabase(database: string): Promise<Envelope>;
  listDatabases(): Promise<Envelope>;
  listRows(
    database: string,
    table: string,
    options?: ListRowsOptions,
  ): Promise<Envelope>;
  getRow(
    database: string,
    table: string,
    id: string | number,
    locale?: string,
  ): Promise<Envelope>;
  createRow(
    database: string,
    table: string,
    data: unknown,
  ): Promise<Envelope>;
  updateRow(
    database: string,
    table: string,
    id: string | number,
    data: Record<string, unknown>,
  ): Promise<Envelope>;
  deleteRow(
    database: string,
    table: string,
    id: string | number,
  ): Promise<Envelope>;
  sumRows(
    database: string,
    table: string,
    options: SumRowsOptions,
  ): Promise<Envelope>;
}

function envelopeError(envelope: Envelope): string {
  const raw = envelope.message as { message?: unknown } | string | undefined;
  const message =
    typeof raw === "string"
      ? raw
      : typeof raw?.message === "string"
        ? raw.message
        : "request failed";
  const code =
    envelope.code === undefined
      ? ""
      : ` [code=${typeof envelope.code === "object" ? JSON.stringify(envelope.code) : String(envelope.code)}]`;
  return `${message}${code}`;
}

export class InicontentClient implements InicontentClientLike {
  private readonly base: string;
  private readonly defaultDatabase?: string;
  private readonly username?: string;
  private readonly password?: string;
  private readonly locale: string;
  private readonly fetchFn: typeof fetch;
  private readonly sidByDatabase = new Map<string, string>();

  constructor(config: InicontentClientConfig = {}) {
    const base = config.apiBase ?? "https://api.inicontent.com/";
    this.base = base.endsWith("/") ? base : `${base}/`;
    this.defaultDatabase = config.database;
    this.username = config.username;
    this.password = config.password;
    this.locale = config.locale ?? "en";
    this.fetchFn = config.fetch ?? ((...args) => fetch(...args));
    if (config.sessionId && config.database) {
      this.sidByDatabase.set(config.database, config.sessionId);
    } else if (config.sessionId) {
      // No default database configured: keep the SID available for whichever
      // database a tool call names first. Sessions are database-bound
      // server-side, so a mismatch surfaces as a clear API error.
      this.sidByDatabase.set("", config.sessionId);
    }
  }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): InicontentClient {
    return new InicontentClient({
      apiBase: env.INICONTENT_API_BASE,
      database: env.INICONTENT_DATABASE,
      sessionId: env.INICONTENT_SESSION_ID,
      username: env.INICONTENT_USERNAME,
      password: env.INICONTENT_PASSWORD,
      locale: env.INICONTENT_LOCALE,
    });
  }

  resolveDatabase(database?: string): string {
    const resolved = database?.trim() || this.defaultDatabase?.trim();
    if (!resolved) {
      throw new Error(
        "No database configured: pass `database` to the tool or set INICONTENT_DATABASE",
      );
    }
    return resolved;
  }

  private async sessionFor(database: string): Promise<string> {
    const cached =
      this.sidByDatabase.get(database) ?? this.sidByDatabase.get("");
    if (cached) {
      this.sidByDatabase.set(database, cached);
      return cached;
    }
    if (!this.username || !this.password) {
      throw new Error(
        "No session configured: set INICONTENT_SESSION_ID (a scoped agent session) " +
          "or INICONTENT_USERNAME + INICONTENT_PASSWORD to sign in",
      );
    }
    const envelope = await this.rawRequest(
      null,
      [database, "auth", "signin"],
      {
        method: "PUT",
        query: { locale: this.locale },
        body: { username: this.username, password: this.password },
      },
    );
    const sessionId = (envelope.result as { sessionID?: unknown } | null)
      ?.sessionID;
    if (typeof sessionId !== "string" || !sessionId) {
      throw new Error(envelopeError(envelope));
    }
    this.sidByDatabase.set(database, sessionId);
    return sessionId;
  }

  private urlFor(
    segments: string[],
    query?: Record<string, string | undefined>,
  ): string {
    const url = new URL(
      segments.map((s) => encodeURIComponent(s)).join("/"),
      this.base,
    );
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }

  private async rawRequest(
    sessionDatabase: string | null,
    segments: string[],
    init: {
      method?: string;
      query?: Record<string, string | undefined>;
      body?: unknown;
    } = {},
  ): Promise<Envelope> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    if (sessionDatabase !== null) {
      headers.Authorization = `Bearer ${await this.sessionFor(sessionDatabase)}`;
    }
    const res = await this.fetchFn(this.urlFor(segments, init.query), {
      method: init.method ?? "GET",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new Error(`Non-JSON response (HTTP ${res.status})`);
    }
    if (!payload || typeof payload !== "object") {
      throw new Error(`Unexpected response shape (HTTP ${res.status})`);
    }
    return payload as Envelope;
  }

  private async request<T = unknown>(
    sessionDatabase: string | null,
    segments: string[],
    init?: Parameters<InicontentClient["rawRequest"]>[2],
  ): Promise<Envelope<T>> {
    const envelope = (await this.rawRequest(
      sessionDatabase,
      segments,
      init,
    )) as Envelope<T>;
    if (envelope.result === null || envelope.result === undefined) {
      throw new Error(envelopeError(envelope));
    }
    return envelope;
  }

  async listRegions(): Promise<Envelope> {
    return this.request(null, ["inicontent", "regions"]);
  }

  async describeDatabase(database: string): Promise<Envelope> {
    return this.request(database, ["inicontent", "databases", database]);
  }

  async listDatabases(): Promise<Envelope> {
    return this.request("inicontent", ["inicontent", "databases"]);
  }

  async listRows(
    database: string,
    table: string,
    options: ListRowsOptions = {},
  ): Promise<Envelope> {
    const inisonOptions: Record<string, unknown> = {};
    if (options.page !== undefined) inisonOptions.page = options.page;
    if (options.perPage !== undefined) inisonOptions.perPage = options.perPage;
    if (options.columns?.length) inisonOptions.columns = options.columns;
    if (options.sort !== undefined) inisonOptions.sort = options.sort;

    const query: Record<string, string | undefined> = {
      locale: options.locale,
    };
    if (Object.keys(inisonOptions).length) {
      query.options = stringifyInison(inisonOptions);
    }
    if (options.where && Object.keys(options.where).length) {
      query.where = stringifyInison(options.where);
    }
    return this.request(database, [database, table], { query });
  }

  async getRow(
    database: string,
    table: string,
    id: string | number,
    locale?: string,
  ): Promise<Envelope> {
    return this.request(database, [database, table, String(id)], {
      query: { locale },
    });
  }

  async createRow(
    database: string,
    table: string,
    data: unknown,
  ): Promise<Envelope> {
    return this.request(database, [database, table], {
      method: "POST",
      body: data,
    });
  }

  async updateRow(
    database: string,
    table: string,
    id: string | number,
    data: Record<string, unknown>,
  ): Promise<Envelope> {
    return this.request(database, [database, table, String(id)], {
      method: "PUT",
      body: data,
    });
  }

  async deleteRow(
    database: string,
    table: string,
    id: string | number,
  ): Promise<Envelope> {
    return this.request(database, [database, table, String(id)], {
      method: "DELETE",
    });
  }

  async sumRows(
    database: string,
    table: string,
    options: SumRowsOptions,
  ): Promise<Envelope> {
    const query: Record<string, string | undefined> = {
      columns: Array.isArray(options.columns)
        ? options.columns.join(",")
        : options.columns,
      locale: options.locale,
      nested: options.nested ? "true" : undefined,
    };
    if (options.where && Object.keys(options.where).length) {
      query.where = stringifyInison(options.where);
    }
    return this.request(database, [database, table, "sum"], { query });
  }
}

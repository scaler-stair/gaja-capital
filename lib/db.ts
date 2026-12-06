import "server-only";
import { Pool } from "pg";
import { pgConfig } from "./pg-config";
import { logError } from "./log";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

/**
 * One SQL statement with its parameters. It runs when awaited, or as part of
 * `sql.transaction([...])`, where every statement shares one connection.
 */
export class Query implements PromiseLike<Row[]> {
  private result: Promise<Row[]> | null = null;

  constructor(
    private readonly pool: Pool,
    readonly text: string,
    readonly values: unknown[]
  ) {}

  private run(): Promise<Row[]> {
    this.result ??= this.pool.query(this.text, this.values).then((r) => r.rows as Row[]);
    return this.result;
  }

  then<A = Row[], B = never>(
    onfulfilled?: ((value: Row[]) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    return this.run().then(onfulfilled, onrejected);
  }
}

export interface Sql {
  /** sql`SELECT ... WHERE id = ${id}`: every interpolated value becomes a bound parameter. */
  (strings: TemplateStringsArray, ...values: unknown[]): Query;
  /** A statement built as text with $1, $2 placeholders. */
  query(text: string, values?: unknown[]): Query;
  /** Runs the statements in order inside one transaction; all of them apply, or none. */
  transaction(queries: Query[]): Promise<Row[][]>;
}

let client: Sql | null = null;

/**
 * The Postgres connection pool. The app runs as one long-lived container, so a small
 * pool of TLS connections to the database is reused across requests.
 */
export function getSql(): Sql {
  if (client) return client;
  const pool = new Pool({ ...pgConfig(), max: 8, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  // An idle connection dropped by the server must not take the process down with it.
  pool.on("error", (err) => logError("Idle database connection failed", err));

  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0];
    for (let i = 0; i < values.length; i++) text += `$${i + 1}${strings[i + 1]}`;
    return new Query(pool, text, values);
  }) as Sql;

  sql.query = (text, values = []) => new Query(pool, text, values);

  sql.transaction = async (queries) => {
    const conn = await pool.connect();
    try {
      await conn.query("BEGIN");
      const results: Row[][] = [];
      for (const q of queries) results.push((await conn.query(q.text, q.values)).rows as Row[]);
      await conn.query("COMMIT");
      return results;
    } catch (err) {
      await conn.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  };

  client = sql;
  return client;
}

/** bytea arrives as a Buffer from the driver's type parser, or as '\x..' hex text without it. */
export function toBuffer(value: unknown): Buffer {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && value.startsWith("\\x")) return Buffer.from(value.slice(2), "hex");
  throw new Error("Unexpected binary column format");
}

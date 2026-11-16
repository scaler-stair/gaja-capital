import fs from "fs";
import type { PoolConfig } from "pg";

type Env = Record<string, string | undefined>;

/**
 * Where the database is, read from the environment. Two forms are accepted:
 *
 *  - DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (the AWS deployment: each value is
 *    injected from Secrets Manager, and TLS is verified against the RDS certificate
 *    bundle named by DB_SSL_CA_FILE);
 *  - DATABASE_URL, a standard Postgres connection string (local development).
 *
 * `admin` selects the schema owner's credentials (DB_ADMIN_USER, DB_ADMIN_PASSWORD), which
 * only the setup step holds. The running app connects as a role that cannot change the schema.
 */
export function pgConfig(opts: { admin?: boolean } = {}, env: Env = process.env): PoolConfig {
  if (env.DB_HOST) {
    const user = opts.admin ? env.DB_ADMIN_USER : env.DB_USER;
    const password = opts.admin ? env.DB_ADMIN_PASSWORD : env.DB_PASSWORD;
    if (!user || !password) {
      throw new Error(
        opts.admin
          ? "DB_ADMIN_USER and DB_ADMIN_PASSWORD must be set to run setup."
          : "DB_USER and DB_PASSWORD must be set alongside DB_HOST."
      );
    }
    const ca = env.DB_SSL_CA_FILE ? fs.readFileSync(env.DB_SSL_CA_FILE, "utf8") : undefined;
    return {
      host: env.DB_HOST,
      port: Number(env.DB_PORT) || 5432,
      database: env.DB_NAME || "postgres",
      user,
      password,
      // Encrypted and verified in every case; DB_SSL=off exists only for a local, same-host database.
      ssl: env.DB_SSL === "off" ? false : { ca, rejectUnauthorized: true },
    };
  }
  if (env.DATABASE_URL) return { connectionString: env.DATABASE_URL };
  throw new Error(
    "The database is not configured. Set DB_HOST, DB_NAME, DB_USER and DB_PASSWORD (AWS), or DATABASE_URL (local development)."
  );
}

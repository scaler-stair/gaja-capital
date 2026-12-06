// Setup: applies db/schema.sql, prepares the app's database role and creates the first super admin.
//
//   Local:  npm run setup        (reads DATABASE_URL and SUPERADMIN_* from .env.local)
//   AWS:    runs automatically as the "setup" container before the app starts, with the
//           schema owner's credentials (DB_ADMIN_*), which the app container never receives.
//
// Safe to re-run: the schema is idempotent and an existing super admin is left untouched.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import fs from "fs";
import path from "path";
import { Client, escapeIdentifier, escapeLiteral } from "pg";
import { pgConfig } from "../lib/pg-config";
import {
  generatePassword,
  hashPassword,
  emailProblem,
  normalizeEmail,
  passwordProblem,
} from "../lib/passwords";

/** Tables the app may add to and read, but never change or delete from. */
const APPEND_ONLY = ["activity", "consents"];

async function main() {
  // With DB_HOST the schema owner signs in; with DATABASE_URL there is one role for everything.
  const client = new Client(pgConfig({ admin: !!process.env.DB_HOST }));
  await client.connect();
  try {
    console.log("Applying schema...");
    const schema = fs.readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8");
    const statements = schema
      .split(/;\s*$/m)
      .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean);
    for (const statement of statements) await client.query(statement);
    console.log(`  ${statements.length} statements applied.`);

    await prepareAppRole(client);
    await ensureSuperAdmin(client);

    const { rows } = await client.query("SELECT COUNT(*)::int AS n FROM users");
    console.log(`Users on file: ${rows[0].n} of ${process.env.MAX_USERS || 5} allowed.`);
    console.log("Setup complete.");
  } finally {
    await client.end();
  }
}

/**
 * The role the running app signs in with. It can read and write rows but cannot create,
 * alter or drop anything, and the audit trail and the consent ledger are append-only for it.
 * Its password is reset on every run, so it always matches the secret the app is given.
 */
async function prepareAppRole(client: Client): Promise<void> {
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  if (!process.env.DB_HOST || !user || !password || user === process.env.DB_ADMIN_USER) return;

  const role = escapeIdentifier(user);
  const exists = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [user]);
  // The server logs every schema statement (log_statement=ddl); this one carries a password, so it is
  // left out of the log for this session only. The setup role is the database owner, which may do this.
  await client.query("SET log_statement = 'none'");
  await client.query("SET log_min_error_statement = 'panic'");
  await client.query(`${exists.rowCount ? "ALTER" : "CREATE"} ROLE ${role} WITH LOGIN PASSWORD ${escapeLiteral(password)}`);
  await client.query("RESET log_statement");
  await client.query("RESET log_min_error_statement");
  const db = escapeIdentifier((await client.query("SELECT current_database() AS d")).rows[0].d as string);
  await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${role}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  for (const table of APPEND_ONLY) {
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON ${escapeIdentifier(table)} FROM ${role}`);
  }
  console.log(`App role "${user}" ready: row access only, ${APPEND_ONLY.join(" and ")} append-only.`);
}

async function ensureSuperAdmin(client: Client): Promise<void> {
  const email = normalizeEmail(process.env.SUPERADMIN_EMAIL || "superadmin@gajacapital.com");
  const name = (process.env.SUPERADMIN_NAME || "Super Admin").trim();
  const badEmail = emailProblem(email);
  if (badEmail) throw new Error(`SUPERADMIN_EMAIL: ${badEmail}`);

  const existing = await client.query("SELECT id FROM users WHERE email = $1", [email]);
  if (existing.rowCount) {
    console.log(`Super admin "${email}" already exists; password unchanged.`);
    return;
  }
  let password = process.env.SUPERADMIN_PASSWORD || "";
  const generated = !password;
  if (generated) password = `${generatePassword()}-${generatePassword().slice(0, 4)}`;
  const badPassword = passwordProblem(password);
  if (badPassword) throw new Error(`SUPERADMIN_PASSWORD: ${badPassword}`);
  await client.query("INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, 'super_admin', $3)", [
    email,
    name,
    await hashPassword(password),
  ]);
  console.log(`Super admin created. Sign in with: ${email}`);
  // On the servers the password comes from Parameter Store and is never written to the logs.
  if (generated) console.log(`Generated password (shown once, store it safely): ${password}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

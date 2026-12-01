import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const pg = require("pg");

const args = process.argv.slice(2);
const cluster = args.length === 1 && args[0] === "--cluster-studio-activity";
if (args.length && !cluster) throw new Error("Usage: node scripts/control-plane-migrate.mjs [--cluster-studio-activity]");
const explicitControl = process.env.CASTLINK_CONTROL_PLANE_DATABASE_URL?.trim();
if (cluster && !explicitControl) throw new Error("Cluster migration requires an explicit CASTLINK_CONTROL_PLANE_DATABASE_URL");
const connectionString = explicitControl || process.env.DATABASE_URL?.trim();
if (!connectionString) throw new Error("CASTLINK_CONTROL_PLANE_DATABASE_URL or DATABASE_URL is required");

const migrationsDir = path.resolve(process.cwd(), "infrastructure/control-plane");
const files = (await readdir(migrationsDir)).filter(name => /^\d+.*\.sql$/.test(name)).sort();
if (!files.length) throw new Error("No control-plane migrations found");
if (cluster) files.push("cluster-studio-activity.sql");

const pool = new pg.Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: Number(process.env.CASTLINK_DB_CONNECT_TIMEOUT_MS || 3000),
  statement_timeout: Number(process.env.CASTLINK_DB_STATEMENT_TIMEOUT_MS || 10000),
  application_name: "castlink-control-plane-migrate",
});

try {
  for (const name of files) {
    const sql = await readFile(path.join(migrationsDir, name), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("COMMIT");
      console.log(`applied: ${name}`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
} finally {
  await pool.end();
}

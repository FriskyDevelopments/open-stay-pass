// Self-host container entrypoint (Hostinger one-click and any Docker host).
//
// 1. Creates the server secrets on first start and keeps them in the data
//    volume, so nobody has to paste a secret into a form.
// 2. Waits for MySQL and applies the Drizzle migrations in ./drizzle.
// 3. Starts the built server with the owner sign-in turned on.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dataDir = process.env.OPEN_STAY_DATA_DIR || "/data";
mkdirSync(dataDir, { recursive: true });
const secretsPath = join(dataDir, "secrets.json");

let secrets = {};
if (existsSync(secretsPath)) {
  secrets = JSON.parse(readFileSync(secretsPath, "utf8"));
} else {
  secrets = {
    JWT_SECRET: randomBytes(48).toString("base64url"),
    CREDENTIAL_HMAC_SECRET: randomBytes(48).toString("base64url"),
  };
  writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
  console.log("[Open Stay Pass] Created server secrets in the data volume.");
}
for (const [name, value] of Object.entries(secrets)) {
  if (!process.env[name]) process.env[name] = value;
}

process.env.OPEN_STAY_SELF_HOST = "1";
process.env.NODE_ENV = process.env.NODE_ENV || "production";
process.env.VITE_APP_ID = process.env.VITE_APP_ID || "open-stay-pass-self-host";
if (!process.env.PUBLIC_APP_URL && process.env.DOMAIN) {
  process.env.PUBLIC_APP_URL = `https://${process.env.DOMAIN}`;
}
if (!process.env.CORS_ORIGINS && process.env.PUBLIC_APP_URL) {
  process.env.CORS_ORIGINS = process.env.PUBLIC_APP_URL;
}

if (process.env.DATABASE_URL) {
  const { drizzle } = await import("drizzle-orm/mysql2");
  const { migrate } = await import("drizzle-orm/mysql2/migrator");
  const mysql = await import("mysql2/promise");
  let connection;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      connection = await mysql.createConnection(process.env.DATABASE_URL);
      break;
    } catch {
      console.log(`[Open Stay Pass] Waiting for the database (${attempt}/30)...`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  if (!connection) throw new Error("The database did not come up.");
  await migrate(drizzle(connection), { migrationsFolder: "./drizzle" });
  await connection.end();
  console.log("[Open Stay Pass] Database is up to date.");
}

await import("../dist/index.js");

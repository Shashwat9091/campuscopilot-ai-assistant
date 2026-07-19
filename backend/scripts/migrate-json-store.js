import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { closeDatabase, initializeDatabase } from "../src/db.js";
import { importLegacyStore } from "../src/store.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const suppliedPath = process.argv[2];
const defaultPath = path.join(__dirname, "..", "data", "store.json");
const storePath = path.resolve(process.cwd(), suppliedPath || defaultPath);

if (!fs.existsSync(storePath)) {
  console.error(`Legacy store not found: ${storePath}`);
  console.error("Usage: npm run migrate:json -- C:\\path\\to\\old-project\\backend\\data\\store.json");
  process.exit(1);
}

try {
  await initializeDatabase();
  const raw = JSON.parse(fs.readFileSync(storePath, "utf8"));
  const result = await importLegacyStore(raw);
  console.log("Legacy JSON data migrated to PostgreSQL:", result);
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

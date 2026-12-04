// Starts Next with PORT taken from .env.local or .env. Next binds its port before it loads those
// files, so it cannot do this itself. Only PORT is read here; Next still loads everything else.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";

for (const file of [".env.local", ".env"]) {
  if (process.env.PORT) break; // the shell wins, then .env.local
  try {
    const port = parseEnv(readFileSync(file, "utf8")).PORT;
    if (port) process.env.PORT = port;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

createRequire(import.meta.url)("next/dist/bin/next");

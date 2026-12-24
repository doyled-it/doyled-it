import { fileURLToPath } from "node:url";
import path from "node:path";

import { refresh } from "./refresh.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

refresh({ env: process.env, rootDir })
  .then(({ exitCode }) => { process.exitCode = exitCode; })
  .catch((err) => { console.error(`error: ${err.message}`); process.exitCode = 1; });

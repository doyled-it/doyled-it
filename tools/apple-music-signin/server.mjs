// Local helper for the one-time Apple Music sign-in.
// Mints a short-lived developer token from a key FILE on this machine and serves
// the sign-in page on 127.0.0.1. The key text never reaches the page or the logs.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { mintDeveloperToken } from "../../scripts/apple-music.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SIGNIN_TOKEN_LIFETIME_SEC = 3600;

export async function startSigninServer({ env, port = 8787, log = console.log }) {
  const missing = ["APPLE_MUSIC_KEY_ID", "APPLE_MUSIC_TEAM_ID", "APPLE_MUSIC_KEY_PATH"].filter((n) => !env[n]);
  if (missing.length > 0) {
    throw new Error(`set ${missing.join(", ")} before starting the sign-in page`);
  }

  const server = createServer((req, res) => {
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "");
    if (host !== "127.0.0.1" && host !== "localhost") {
      res.writeHead(403).end("forbidden");
      return;
    }
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(readFileSync(path.join(HERE, "index.html")));
      return;
    }
    if (req.method === "GET" && url.pathname === "/token") {
      try {
        const developerToken = mintDeveloperToken({
          keyId: env.APPLE_MUSIC_KEY_ID,
          teamId: env.APPLE_MUSIC_TEAM_ID,
          privateKey: readFileSync(env.APPLE_MUSIC_KEY_PATH, "utf8"),
          lifetimeSec: SIGNIN_TOKEN_LIFETIME_SEC,
        });
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ developerToken }));
      } catch (err) {
        log(`token error: ${err.code === "ENOENT" ? "key file not found at APPLE_MUSIC_KEY_PATH" : err.code ?? err.message}`);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "could not mint a developer token; see the terminal" }));
      }
      return;
    }
    res.writeHead(404).end("not found");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, port: server.address().port };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startSigninServer({ env: process.env })
    .then(({ port }) => {
      console.log(`Sign-in page: http://127.0.0.1:${port}/  (stop with Ctrl+C when done)`);
    })
    .catch((err) => {
      console.error(`error: ${err.message}`);
      process.exitCode = 1;
    });
}

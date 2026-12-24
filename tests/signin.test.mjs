import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import http from "node:http";
import { startSigninServer } from "../tools/apple-music-signin/server.mjs";

const PEM = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });

function keyFile() {
  const dir = mkdtempSync(path.join(tmpdir(), "signin-"));
  const file = path.join(dir, "AuthKey_TEST.p8");
  writeFileSync(file, PEM);
  return file;
}

async function withServer(env, fn) {
  const logs = [];
  const { server, port } = await startSigninServer({ env, port: 0, log: (m) => logs.push(m) });
  try {
    await fn(port, logs);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test("the sign-in server binds to loopback only", async () => {
  await withServer({ APPLE_MUSIC_KEY_ID: "K", APPLE_MUSIC_TEAM_ID: "T", APPLE_MUSIC_KEY_PATH: keyFile() }, async () => {});
  const { server } = await startSigninServer({ env: { APPLE_MUSIC_KEY_ID: "K", APPLE_MUSIC_TEAM_ID: "T", APPLE_MUSIC_KEY_PATH: keyFile() }, port: 0, log: () => {} });
  assert.equal(server.address().address, "127.0.0.1");
  await new Promise((r) => server.close(r));
});

test("/token returns a one hour ES256 developer token and no key text", async () => {
  await withServer({ APPLE_MUSIC_KEY_ID: "KEYID12345", APPLE_MUSIC_TEAM_ID: "TEAMID1234", APPLE_MUSIC_KEY_PATH: keyFile() }, async (port, logs) => {
    const res = await fetch(`http://127.0.0.1:${port}/token`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const { developerToken } = await res.json();
    const [h, p] = developerToken.split(".");
    assert.equal(JSON.parse(Buffer.from(h, "base64url")).kid, "KEYID12345");
    const claims = JSON.parse(Buffer.from(p, "base64url"));
    assert.equal(claims.iss, "TEAMID1234");
    assert.equal(claims.exp - claims.iat, 3600);
    assert.equal(logs.join("\n").includes(developerToken), false, "token is never logged");
  });
});

test("/ serves the page, and the page never contains key material", async () => {
  await withServer({ APPLE_MUSIC_KEY_ID: "K", APPLE_MUSIC_TEAM_ID: "T", APPLE_MUSIC_KEY_PATH: keyFile() }, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /MusicKit/);
    assert.match(html, /authorize\(\)/);
    assert.doesNotMatch(html, /PRIVATE KEY/);
  });
});

test("a request with a foreign Host header is refused (DNS rebinding guard)", async () => {
  await withServer({ APPLE_MUSIC_KEY_ID: "K", APPLE_MUSIC_TEAM_ID: "T", APPLE_MUSIC_KEY_PATH: keyFile() }, async (port) => {
    // fetch() will not let a caller override Host, so use node:http.
    const status = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: "/token", headers: { Host: "evil.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      }).on("error", reject);
    });
    assert.equal(status, 403);
  });
});

test("missing configuration fails before listening, naming the variable only", async () => {
  await assert.rejects(
    startSigninServer({ env: { APPLE_MUSIC_KEY_ID: "K" }, port: 0, log: () => {} }),
    /APPLE_MUSIC_TEAM_ID.*APPLE_MUSIC_KEY_PATH/,
  );
});

test("the page source has no secrets and no token logging", () => {
  const html = readFileSync(new URL("../tools/apple-music-signin/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /console\.(log|info|debug)/);
  assert.doesNotMatch(html, /localStorage|sessionStorage/);
});

test("an unreadable key file logs the error code, not the file path", { skip: process.getuid?.() === 0 }, async () => {
  const file = keyFile();
  chmodSync(file, 0o000); // EACCES messages contain the path, so this proves the redaction
  await withServer({ APPLE_MUSIC_KEY_ID: "K", APPLE_MUSIC_TEAM_ID: "T", APPLE_MUSIC_KEY_PATH: file }, async (port, logs) => {
    const res = await fetch(`http://127.0.0.1:${port}/token`);
    assert.equal(res.status, 500);
    assert.equal(logs.join("\n").includes(file), false);
    assert.match(logs.join("\n"), /EACCES/);
  });
});

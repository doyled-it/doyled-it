import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  mintDeveloperToken,
  fetchRecentTracks,
  summarizeRecent,
  AppleMusicAuthError,
  SIGN_IN_HINT,
} from "../scripts/apple-music.mjs";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });

function decode(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

test("mintDeveloperToken builds an ES256 JWT with kid, iss, iat and exp", () => {
  const nowSec = 1_800_000_000;
  const jwt = mintDeveloperToken({
    keyId: "ABC123DEFG", teamId: "TEAM123456", privateKey: PEM, nowSec, lifetimeSec: 600,
  });
  const [h, p, s] = jwt.split(".");
  assert.deepEqual(decode(h), { alg: "ES256", kid: "ABC123DEFG", typ: "JWT" });
  assert.deepEqual(decode(p), { iss: "TEAM123456", iat: nowSec, exp: nowSec + 600 });
  const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  assert.equal(ok, true, "signature verifies with the public key");
  assert.equal(Buffer.from(s, "base64url").length, 64, "raw r||s signature, not DER");
});

test("mintDeveloperToken defaults to a short lifetime", () => {
  const jwt = mintDeveloperToken({ keyId: "K", teamId: "T", privateKey: PEM, nowSec: 1000 });
  const claims = decode(jwt.split(".")[1]);
  assert.equal(claims.exp - claims.iat, 600);
});

test("mintDeveloperToken accepts a key whose newlines were stored as backslash n", () => {
  const escaped = PEM.trim().replace(/\n/g, "\\n");
  const jwt = mintDeveloperToken({ keyId: "K", teamId: "T", privateKey: escaped, nowSec: 1000 });
  assert.equal(jwt.split(".").length, 3);
});

test("mintDeveloperToken refuses a lifetime beyond Apple's six month limit", () => {
  assert.throws(
    () => mintDeveloperToken({ keyId: "K", teamId: "T", privateKey: PEM, nowSec: 1, lifetimeSec: 15_777_001 }),
    /lifetime/i,
  );
});

test("mintDeveloperToken rejects a non P-256 key without echoing the key", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  assert.throws(
    () => mintDeveloperToken({ keyId: "K", teamId: "T", privateKey: rsa, nowSec: 1 }),
    (err) => /P-256/.test(err.message) && !err.message.includes("PRIVATE KEY") && !err.message.includes(rsa.slice(40, 80)),
  );
});

test("mintDeveloperToken rejects garbage key text without echoing it", () => {
  const junk = "super-secret-not-a-key-text";
  assert.throws(
    () => mintDeveloperToken({ keyId: "K", teamId: "T", privateKey: junk, nowSec: 1 }),
    (err) => /private key/i.test(err.message) && !err.message.includes(junk),
  );
});

function fakeFetch(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}

const song = (name, artistName) => ({ type: "songs", attributes: { name, artistName } });

test("fetchRecentTracks calls the recent tracks endpoint with both tokens and returns songs newest first", async () => {
  const calls = [];
  const body = { data: [song("Punisher", "Phoebe Bridgers"), song("Older", "Someone")] };
  const out = await fetchRecentTracks({ developerToken: "DEV", userToken: "USER", fetcher: fakeFetch(200, body, calls) });
  assert.deepEqual(out, [{ artist: "Phoebe Bridgers", track: "Punisher" }, { artist: "Someone", track: "Older" }]);
  const u = new URL(calls[0].url);
  assert.equal(u.origin + u.pathname, "https://api.music.apple.com/v1/me/recent/played/tracks");
  assert.equal(u.searchParams.get("limit"), "30", "Apple's maximum");
  assert.equal(u.searchParams.get("types"), "songs,library-songs", "library-only plays count too");
  assert.equal(calls[0].init.headers.Authorization, "Bearer DEV");
  assert.equal(calls[0].init.headers["Music-User-Token"], "USER");
});

test("fetchRecentTracks returns an empty list for an empty or odd history", async () => {
  assert.deepEqual(await fetchRecentTracks({ developerToken: "D", userToken: "U", fetcher: fakeFetch(200, { data: [] }) }), []);
  assert.deepEqual(await fetchRecentTracks({ developerToken: "D", userToken: "U", fetcher: fakeFetch(200, {}) }), []);
  const noName = { data: [{ type: "songs", attributes: {} }, song("Ok", undefined)] };
  assert.deepEqual(await fetchRecentTracks({ developerToken: "D", userToken: "U", fetcher: fakeFetch(200, noName) }), [{ artist: "unknown", track: "Ok" }]);
});

test("summarizeRecent returns the newest track and the most played artist", () => {
  const tracks = [
    { artist: "B", track: "b1" }, { artist: "A", track: "a1" }, { artist: "a", track: "a2" },
    { artist: "B", track: "b2" }, { artist: "C", track: "c1" }, { artist: "A", track: "a3" },
  ];
  const out = summarizeRecent(tracks);
  assert.deepEqual(out.listen, { artist: "B", track: "b1" });
  assert.deepEqual(out.topArtist, { name: "A", plays: 3, of: 6 }, "case-insensitive grouping, first spelling kept");
});

test("summarizeRecent breaks ties toward the most recently played artist and handles empty", () => {
  const out = summarizeRecent([{ artist: "X", track: "1" }, { artist: "Y", track: "2" }]);
  assert.equal(out.topArtist.name, "X");
  assert.deepEqual(summarizeRecent([]), { listen: null, topArtist: null });
});

for (const status of [401, 403]) {
  test(`a ${status} becomes an AppleMusicAuthError that never contains a token`, async () => {
    await assert.rejects(
      fetchRecentTracks({ developerToken: "DEVSECRET", userToken: "USERSECRET", fetcher: fakeFetch(status, {}) }),
      (err) => err instanceof AppleMusicAuthError
        && err.status === status
        && /\/v1\/me\/recent\/played\/tracks/.test(err.message)
        && !/sign in|expired/i.test(err.message) // neutral: the hint is added only when every call is rejected
        && !/DEVSECRET|USERSECRET/.test(err.message),
    );
  });
}

test("a 500 is a plain error, not an auth error", async () => {
  await assert.rejects(
    fetchRecentTracks({ developerToken: "D", userToken: "U", fetcher: fakeFetch(500, {}) }),
    (err) => !(err instanceof AppleMusicAuthError) && /500/.test(err.message),
  );
});

test("the sign-in hint names the secret and the command", () => {
  assert.match(SIGN_IN_HINT, /APPLE_MUSIC_USER_TOKEN/);
  assert.match(SIGN_IN_HINT, /apple-music-signin/);
});

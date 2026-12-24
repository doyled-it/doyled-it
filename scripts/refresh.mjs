import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

import { fetchFeed, latestPosts } from "./feed.mjs";
import {
  mintDeveloperToken,
  fetchRecentTrack,
  fetchHeavyRotation,
  AppleMusicAuthError,
} from "./apple-music.mjs";
import { renderNowWritingSvg, renderNowListeningSvg } from "./render-now.mjs";

export const FEED_URL = "https://doyled-it.com/feed.xml";

const REQUIRED_ENV = [
  "APPLE_MUSIC_KEY_ID",
  "APPLE_MUSIC_TEAM_ID",
  "APPLE_MUSIC_PRIVATE_KEY",
  "APPLE_MUSIC_USER_TOKEN",
];

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
}

/**
 * Refresh the now cards. Returns { exitCode }. Logs only status text and error
 * messages from our own modules; secrets and tokens are never interpolated.
 *
 * Exit 1 when: a secret is missing, the key cannot be parsed, every source failed,
 * or Apple rejected the credentials (the owner must sign in again).
 */
export async function refresh({ env, fetcher = fetch, now = new Date(), rootDir, log = console }) {
  const missing = REQUIRED_ENV.filter((name) => !env[name]);
  if (missing.length > 0) {
    log.error(`error: missing required secrets: ${missing.join(", ")}`);
    return { exitCode: 1 };
  }

  let developerToken;
  try {
    developerToken = mintDeveloperToken({
      keyId: env.APPLE_MUSIC_KEY_ID,
      teamId: env.APPLE_MUSIC_TEAM_ID,
      privateKey: env.APPLE_MUSIC_PRIVATE_KEY,
      nowSec: Math.floor(now.getTime() / 1000),
    });
  } catch (err) {
    log.error(`error: ${err.message}`);
    return { exitCode: 1 };
  }
  const userToken = env.APPLE_MUSIC_USER_TOKEN;

  const writingPath = path.join(rootDir, "assets", "now-writing.svg");
  const listeningPath = path.join(rootDir, "assets", "now-listening.svg");
  const dataPath = path.join(rootDir, "data", "now.json");

  const settled = await Promise.allSettled([
    fetchFeed(FEED_URL, { fetcher }),
    fetchRecentTrack({ developerToken, userToken, fetcher }),
    fetchHeavyRotation({ developerToken, userToken, fetcher }),
  ]);
  const [feedResult, recentResult, heavyResult] = settled;

  if (settled.every((s) => s.status === "rejected")) {
    log.error(`error: all data sources failed: ${settled.map((s) => s.reason?.message).join("; ")}`);
    return { exitCode: 1 };
  }

  let exitCode = 0;
  const musicResults = [recentResult, heavyResult];
  const authError = musicResults.find((r) => r.status === "rejected" && r.reason instanceof AppleMusicAuthError);
  if (authError) {
    log.error(`error: ${authError.reason.message}`);
    exitCode = 1;
  }
  for (const [label, r] of [["feed", feedResult], ["apple music recent", recentResult], ["apple music heavy rotation", heavyResult]]) {
    if (r.status === "rejected" && !(r.reason instanceof AppleMusicAuthError)) {
      log.error(`warning: ${label} failed: ${r.reason?.message}`);
    }
  }

  const previous = readJson(dataPath) ?? {};
  mkdirSync(path.dirname(dataPath), { recursive: true });

  // A failed source keeps the previous card instead of showing a false empty state.
  let posts = previous.posts ?? [];
  if (feedResult.status === "fulfilled") {
    posts = latestPosts(feedResult.value, 2);
    writeFileSync(writingPath, renderNowWritingSvg({ posts, now }) + "\n", "utf8");
  }

  let listen = previous.listen ?? null;
  let heavyRotation = previous.heavyRotation ?? null;
  if (musicResults.some((r) => r.status === "fulfilled")) {
    listen = recentResult.status === "fulfilled" ? recentResult.value : null;
    heavyRotation = heavyResult.status === "fulfilled" ? heavyResult.value : null;
    writeFileSync(listeningPath, renderNowListeningSvg({ listen, heavyRotation, now }) + "\n", "utf8");
  }

  writeFileSync(
    dataPath,
    JSON.stringify({ posts, listen, heavyRotation, updatedAt: now.toISOString() }, null, 2) + "\n",
    "utf8",
  );

  log.info(exitCode === 0 ? "now block updated" : "now block partly updated; see the error above");
  return { exitCode };
}

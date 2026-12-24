// Pure SVG renderers for the "now writing" and "now listening" cards.
// Both use the same 430×180 card chrome as the placeholder SVGs.

const FONT = `font-family="ui-monospace, 'SFMono-Regular', Menlo, monospace"`;

/** Escape a string for safe interpolation into SVG text content/attribute values. */
function escape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Format a Date as YYYY-MM-DD (UTC). */
function isoDay(date) {
  return date instanceof Date
    ? date.toISOString().slice(0, 10)
    : new Date(date).toISOString().slice(0, 10);
}

/** Standard 430×180 card chrome. Returns opening SVG + chrome elements, content injected between. */
function cardChrome({ title, refreshDate, body, footer }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 430 180" width="430" height="180" ${FONT}>
  <rect x="6" y="6" width="418" height="170" fill="#2b1d12"/>
  <rect width="418" height="170" fill="#fbe9d7" stroke="#2b1d12" stroke-width="3"/>
  <rect width="418" height="26" fill="#2b1d12"/>
  <text x="14" y="19" font-size="12" fill="#fbe9d7" letter-spacing="1">▸ ${escape(title)}</text>
  <text x="408" y="19" font-size="9" fill="#fbe9d7" text-anchor="end" letter-spacing="0.5">refreshed ${escape(refreshDate)}</text>
${body}
  <text x="20" y="158" font-size="10" fill="#6b5840" letter-spacing="1">${escape(footer)}</text>
</svg>`;
}

/**
 * Render the "now writing" card SVG.
 *
 * Arguments:
 *   posts: Array of { title, link, isoDate } objects (most-recent first).
 *   now: Date representing the current moment (used for the refresh timestamp).
 *
 * Returns:
 *   Complete SVG string (no XML prolog).
 */
export function renderNowWritingSvg({ posts, now }) {
  const refreshDate = isoDay(now);

  let bodyLines = "";
  if (!posts || posts.length === 0) {
    bodyLines = `  <text x="20" y="62" font-size="13" fill="#6b5840" font-style="italic">(no posts yet)</text>`;
  } else {
    let y = 58;
    for (const post of posts) {
      const dateStr = isoDay(post.isoDate);
      bodyLines += `  <text x="20" y="${y}" font-size="13">`;
      bodyLines += `<tspan font-weight="700" fill="#1a4f8a">${escape(post.title)}</tspan>`;
      bodyLines += `<tspan fill="#2b1d12"> · </tspan>`;
      bodyLines += `<tspan fill="#6b5840" font-style="italic">${escape(dateStr)}</tspan>`;
      bodyLines += `</text>\n`;
      y += 22;
    }
  }

  return cardChrome({
    title: "now writing",
    refreshDate,
    body: bodyLines,
    footer: "↗ /words",
  });
}

/** Shorten text so a line fits the 418px card at 13px monospace (about 50 characters). */
function clip(text, max) {
  const chars = [...String(text)]; // code points, so an emoji is never cut in half
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/**
 * Render the "now listening" card SVG.
 *
 * Arguments:
 *   listen: Last played song { artist, track } or null. Apple Music gives no play time.
 *   heavyRotation: First item in heavy rotation { name, artist|null } or null.
 *   now: Date representing the current moment.
 *
 * Returns:
 *   Complete SVG string (no XML prolog).
 */
export function renderNowListeningSvg({ listen, heavyRotation, now }) {
  const refreshDate = isoDay(now);

  let bodyLines = "";

  if (!listen && !heavyRotation) {
    bodyLines = `  <text x="20" y="62" font-size="13" fill="#6b5840" font-style="italic">(no recent listens)</text>`;
  } else {
    if (listen) {
      bodyLines += `  <text x="20" y="50" font-size="10" fill="#6b5840" font-style="italic" letter-spacing="1">last played</text>\n`;
      bodyLines += `  <text x="20" y="68" font-size="13">`;
      bodyLines += `<tspan font-weight="700" fill="#2b1d12">${escape(clip(listen.artist, 20))}</tspan>`;
      bodyLines += `<tspan fill="#2b1d12"> · </tspan>`;
      bodyLines += `<tspan fill="#2b1d12" font-style="italic">${escape(clip(listen.track, 23))}</tspan>`;
      bodyLines += `</text>\n`;
    }

    if (heavyRotation) {
      bodyLines += `  <text x="20" y="98" font-size="10" fill="#6b5840" font-style="italic" letter-spacing="1">heavy rotation</text>\n`;
      bodyLines += `  <text x="20" y="116" font-size="13">`;
      bodyLines += `<tspan font-weight="700" fill="#2b1d12">${escape(clip(heavyRotation.name, 24))}</tspan>`;
      if (heavyRotation.artist) {
        bodyLines += `<tspan fill="#6b5840"> · ${escape(clip(heavyRotation.artist, 18))}</tspan>`;
      }
      bodyLines += `</text>\n`;
    }
  }

  return cardChrome({
    title: "now listening",
    refreshDate,
    body: bodyLines,
    footer: "↗ /music",
  });
}

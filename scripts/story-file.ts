/**
 * story-file — the Major's Wrapped story file, written as the Major runs (PHA-5863).
 *
 * For each Swiss stage with an HLTV page, crawls it (through crawl4ai, the same
 * path the app uses), derives the stage's storylines (swiss-storylines-core.ts:
 * biggest upset by seed gap, 3-0s, 0-3s, favourites out, the Cinderella) and
 * prints a Markdown story file: per stage, the derived beats, whether its Stage
 * Wrapped is authored, and the authoring checklist; then the Major Wrapped
 * edition's fill level. Run it the day each stage ends and paste the output
 * into the Wrapped content issue for that Major. Read-only; writes nothing.
 *
 *   CRAWL4AI_URL=http://10.0.0.100:11235 CRAWL4AI_API_TOKEN=… \
 *   node --experimental-strip-types --import ./scripts/register-ts-resolve.mjs --no-warnings \
 *     scripts/story-file.ts [--event 27] [--source 113=https://www.hltv.org/events/8302/…] [--html 111=page.html]
 *
 * `--source` adds a stage page the registry doesn't commit (a discovered one);
 * `--html` reads a saved page instead of crawling.
 */
import { readFileSync } from "node:fs";
import { currentEventId, getEventConfig, sectionsInPlayOrder } from "../src/lib/events-core.ts";
import { authoredStageMomentCount } from "../src/lib/stage-wrapped-content.ts";
import { playoffWrappedEditionFor } from "../src/lib/playoff-wrapped-core.ts";
import { parseHltvSwissStandings } from "../src/lib/swiss-results-core.ts";
import { parseSwissBracket } from "../src/lib/swiss-bracket-core.ts";
import { deriveSwissStorylines, swissStageComplete } from "../src/lib/swiss-storylines-core.ts";

const pairs = (name: string): Map<number, string> => {
  const out = new Map<number, string>();
  process.argv.forEach((a, i) => {
    if (a !== `--${name}`) return;
    const [id, ...rest] = (process.argv[i + 1] ?? "").split("=");
    if (id && rest.length) out.set(Number(id), rest.join("="));
  });
  return out;
};
const argAt = process.argv.indexOf("--event");
const eventId = argAt > 0 ? Number(process.argv[argAt + 1]) : currentEventId(Date.now());
const event = getEventConfig(eventId);
if (!event) {
  console.error(`event ${eventId} is not in the registry`);
  process.exit(2);
}
const extraSources = pairs("source");
const savedHtml = pairs("html");
const CRAWL4AI_URL = (process.env.CRAWL4AI_URL ?? "http://crawl4ai:11235").replace(/\/+$/, "");
const CRAWL4AI_TOKEN = process.env.CRAWL4AI_API_TOKEN ?? "";

async function crawl(url: string): Promise<{ markdown: string; html: string }> {
  const res = await fetch(`${CRAWL4AI_URL}/crawl`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(CRAWL4AI_TOKEN ? { Authorization: `Bearer ${CRAWL4AI_TOKEN}` } : {}) },
    body: JSON.stringify({ urls: [url], crawler_config: { cache_mode: "BYPASS", wait_until: "domcontentloaded", page_timeout: 25_000 } }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`crawl4ai returned ${res.status}`);
  const json = (await res.json()) as { results?: Array<{ markdown?: string | { raw_markdown?: string }; html?: string }> };
  const r = json.results?.[0];
  const md = r?.markdown;
  return { markdown: typeof md === "string" ? md : (md?.raw_markdown ?? ""), html: r?.html ?? "" };
}

/** crawl4ai's markdown carries the standings table; a saved HTML page only has the bracket. */
async function stagePage(sectionId: number, url: string | undefined): Promise<{ markdown: string; html: string } | null> {
  const file = savedHtml.get(sectionId);
  if (file) return { markdown: "", html: readFileSync(file, "utf8") };
  if (!url) return null;
  return crawl(url);
}

const lines: string[] = [];
const say = (s = "") => lines.push(s);
say(`# ${event.name}: Wrapped story file`);
say();
say(`Generated ${new Date().toISOString()} by \`scripts/story-file.ts --event ${eventId}\`. Derived beats are drafts: check each against the match page before it becomes an authored moment. `#n` is the world rank HLTV prints beside each team on the stage page.`);

for (const s of sectionsInPlayOrder(event).filter((x) => x.kind === "swiss")) {
  const url = extraSources.get(s.sectionId) ?? event.sectionSources[s.sectionId]?.url;
  const authored = authoredStageMomentCount(eventId, s.sectionId);
  say();
  say(`## ${s.name} (section ${s.sectionId})`);
  say();
  say(`Source: ${url ?? (savedHtml.get(s.sectionId) ? `saved page ${savedHtml.get(s.sectionId)}` : "none committed; pass --source")}. Stage Wrapped: ${authored > 0 ? `${authored} authored moments` : "**not authored**"}.`);
  let page: { markdown: string; html: string } | null = null;
  try {
    page = await stagePage(s.sectionId, url);
  } catch (err) {
    say();
    say(`Crawl failed: ${err instanceof Error ? err.message : String(err)}.`);
    continue;
  }
  if (!page) continue;
  const rows = parseHltvSwissStandings(page.markdown);
  const bracket = parseSwissBracket(page.html);
  const complete = swissStageComplete(rows);
  say();
  say(`${rows.length} teams in the standings, ${bracket.reduce((n, r) => n + r.matches.filter((m) => m.played).length, 0)} played matches. ${complete ? "Stage complete." : "Stage not complete yet: beats may still change."}`);
  const beats = deriveSwissStorylines(rows, bracket);
  say();
  if (beats.length === 0) say("No storylines derived (no standings or seeds on the page).");
  for (const b of beats) say(`- **${b.kind}**: ${b.headline}`);
  if (authored === 0) {
    say();
    say(`To author (\`AUTHORED[${eventId}][${s.sectionId}]\` in \`src/lib/stage-wrapped-content.ts\`):`);
    say("- [ ] intro headline + body");
    say("- [ ] 4–5 moments from the beats above (headline, figure, caption, body, logoPickIds, claims)");
    say("- [ ] photos for the moments, from the organiser's gallery, with the credit and licence noted");
    say("- [ ] any clip, with its source");
  }
}

const e = playoffWrappedEditionFor(eventId);
say();
say("## Major Wrapped edition");
say();
if (!e) say("No edition registered in `playoff-wrapped-core.ts`.");
else
  say(
    `${Object.keys(e.photos).length} photos (${Object.keys(e.photos).join(", ") || "none"}), ${e.moments.length} moments, ${e.teams.length} team tributes. Due before the playoffs start; the champion/run/upset slides derive themselves from the bracket.`,
  );
console.log(lines.join("\n"));

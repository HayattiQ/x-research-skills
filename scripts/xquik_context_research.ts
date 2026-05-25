/**
 * Collect secondary X evidence for an article Context Pack through the
 * Hermes Tweet-compatible Xquik endpoint.
 *
 * This does not replace the primary-source workflow in the skill. Use it to
 * find recent wording, objections, examples, and source leads from public X
 * posts, then verify publishable claims against official sources.
 *
 * Requires HERMES_TWEET_API_KEY or XQUIK_API_KEY in the environment or repo
 * .env file.
 *
 * Usage:
 *   npx tsx scripts/xquik_context_research.ts --topic "Claude X search automation"
 *   npx tsx scripts/xquik_context_research.ts --query "Claude Code skills" --limit 8
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

type JsonRecord = Record<string, unknown>;
type OutputFormat = "json" | "markdown";

interface CliArgs {
  topic: string;
  queries: string[];
  limit: number;
  outDir: string;
  format: OutputFormat;
  dryRun: boolean;
  noSave: boolean;
}

export interface TweetEvidence {
  id: string;
  query: string;
  text: string;
  author: string;
  url: string;
  createdAt: string;
  metrics: {
    replies: number | null;
    reposts: number | null;
    quotes: number | null;
    likes: number | null;
    views: number | null;
  };
}

const DEFAULT_BASE_URL = "https://xquik.com";
const DEFAULT_OUT_DIR = "data/context-research";
const SEARCH_PATH = "/api/v1/x/tweets/search";

function repoRoot(): string {
  const filename = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(filename), "..");
}

export function loadDotenv(dotenvPath: string): Record<string, string> {
  if (!fs.existsSync(dotenvPath)) {
    return {};
  }

  const values: Record<string, string> = {};
  const lines = fs.readFileSync(dotenvPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separator = line.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (!key) {
      continue;
    }
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }

  return values;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(record: JsonRecord, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return "";
}

function firstNumber(record: JsonRecord, keys: string[]): number | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value.replaceAll(",", ""));
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

function nestedRecord(record: JsonRecord, keys: string[]): JsonRecord {
  for (const key of keys) {
    const value = record[key];
    if (isRecord(value)) {
      return value;
    }
  }
  return {};
}

function cleanHandle(value: string): string {
  return value.replace(/^@+/, "").trim();
}

function timestampSlug(date: Date): string {
  const iso = date.toISOString();
  const year = iso.slice(0, 4);
  const month = iso.slice(5, 7);
  const day = iso.slice(8, 10);
  const hour = iso.slice(11, 13);
  const minute = iso.slice(14, 16);
  const second = iso.slice(17, 19);
  return `${year}${month}${day}_${hour}${minute}${second}Z`;
}

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    topic: "",
    queries: [],
    limit: 10,
    outDir: DEFAULT_OUT_DIR,
    format: "markdown",
    dryRun: false,
    noSave: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = (): string => (index + 1 < argv.length ? argv[++index] ?? "" : "");

    if (arg === "--topic") {
      args.topic = next().trim();
    } else if (arg === "--query") {
      const query = next().trim();
      if (query) {
        args.queries.push(query);
      }
    } else if (arg === "--limit") {
      const value = Number(next());
      args.limit = Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 50) : 10;
    } else if (arg === "--out-dir") {
      args.outDir = next().trim() || DEFAULT_OUT_DIR;
    } else if (arg === "--format") {
      args.format = next().trim().toLowerCase() === "json" ? "json" : "markdown";
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--no-save") {
      args.noSave = true;
    } else if (arg === "-h" || arg === "--help") {
      process.stdout.write(`Usage:
  tsx scripts/xquik_context_research.ts --topic "..."

Options:
  --topic TEXT       topic used when --query is omitted
  --query TEXT       explicit X search query; repeatable
  --limit N          results per query, capped at 50 (default: 10)
  --out-dir DIR      output directory (default: data/context-research)
  --format F         markdown or json (default: markdown)
  --dry-run          print planned requests without calling the API
  --no-save          print output only
`);
      process.exit(0);
    }
  }

  if (!args.queries.length && args.topic) {
    args.queries.push(args.topic);
  }
  return args;
}

export function buildSearchUrl(baseUrl: string, query: string, limit: number): string {
  const root = baseUrl.trim().replace(/\/+$/, "") || DEFAULT_BASE_URL;
  const url = new URL(SEARCH_PATH, `${root}/`);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  return url.toString();
}

export function buildHeaders(apiKey: string): Record<string, string> {
  const trimmed = apiKey.trim();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (trimmed.toLowerCase().startsWith("bearer ")) {
    headers.Authorization = trimmed;
  } else {
    headers["x-api-key"] = trimmed;
  }
  return headers;
}

export function extractTweetList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (!isRecord(payload)) {
    return [];
  }

  for (const key of ["tweets", "items", "results", "posts"]) {
    const value = payload[key];
    if (Array.isArray(value)) {
      return value;
    }
  }

  for (const key of ["data", "result", "response"]) {
    const value = payload[key];
    const nested = extractTweetList(value);
    if (nested.length) {
      return nested;
    }
  }

  return [];
}

export function normalizeTweet(raw: unknown, query: string): TweetEvidence | null {
  if (!isRecord(raw)) {
    return null;
  }

  const authorRecord = nestedRecord(raw, ["author", "user", "creator"]);
  const metricsRecord = nestedRecord(raw, ["metrics", "public_metrics", "stats"]);
  const id = firstString(raw, ["id", "id_str", "tweet_id", "tweetId", "rest_id"]);
  const text = firstString(raw, ["text", "full_text", "content", "body"]);
  if (!text) {
    return null;
  }

  const author =
    cleanHandle(firstString(raw, ["username", "screen_name", "handle", "author_username"])) ||
    cleanHandle(firstString(authorRecord, ["username", "screen_name", "handle", "name"]));
  const url =
    firstString(raw, ["url", "tweet_url", "permalink"]) ||
    (id && author ? `https://x.com/${author}/status/${id}` : id ? `https://x.com/i/web/status/${id}` : "");

  return {
    id,
    query,
    text,
    author: author ? `@${author}` : "",
    url,
    createdAt: firstString(raw, ["created_at", "createdAt", "date", "time"]),
    metrics: {
      replies: firstNumber(raw, ["reply_count", "replies"]) ?? firstNumber(metricsRecord, ["reply_count", "replies"]),
      reposts:
        firstNumber(raw, ["retweet_count", "repost_count", "retweets", "reposts"]) ??
        firstNumber(metricsRecord, ["retweet_count", "repost_count", "retweets", "reposts"]),
      quotes: firstNumber(raw, ["quote_count", "quotes"]) ?? firstNumber(metricsRecord, ["quote_count", "quotes"]),
      likes:
        firstNumber(raw, ["like_count", "favorite_count", "likes", "favorites"]) ??
        firstNumber(metricsRecord, ["like_count", "favorite_count", "likes", "favorites"]),
      views:
        firstNumber(raw, ["view_count", "views", "impression_count", "impressions"]) ??
        firstNumber(metricsRecord, ["view_count", "views", "impression_count", "impressions"]),
    },
  };
}

function escapeCell(value: string): string {
  return value.replaceAll("\n", " ").replaceAll("|", "\\|").trim();
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxLength - 3)).trimEnd()}...`;
}

function metricLabel(label: string, value: number | null): string {
  return value === null ? "" : `${label}:${value}`;
}

function formatMetrics(tweet: TweetEvidence): string {
  return [
    metricLabel("replies", tweet.metrics.replies),
    metricLabel("reposts", tweet.metrics.reposts),
    metricLabel("quotes", tweet.metrics.quotes),
    metricLabel("likes", tweet.metrics.likes),
    metricLabel("views", tweet.metrics.views),
  ]
    .filter(Boolean)
    .join(" ");
}

export function renderMarkdown(input: {
  topic: string;
  queries: string[];
  generatedAt: Date;
  tweets: TweetEvidence[];
}): string {
  const lines = [
    `# Hermes Tweet-Compatible X Evidence (${input.topic || input.queries.join(", ")})`,
    "",
    "## Meta",
    `- Timestamp (UTC): ${input.generatedAt.toISOString()}`,
    `- Queries: ${input.queries.join(" | ")}`,
    "- Source type: Secondary X evidence",
    "",
    "## How To Use",
    "- Use these posts to find current phrasing, objections, examples, and source leads.",
    "- Keep official docs, specs, papers, and source repositories as primary sources.",
    "- Verify every publishable claim against primary sources before writing.",
    "",
    "## Secondary X Evidence",
  ];

  if (!input.tweets.length) {
    lines.push("", "No matching posts returned.");
  } else {
    lines.push("", "| Query | Author | Text | Engagement | URL |", "| --- | --- | --- | --- | --- |");
    for (const tweet of input.tweets) {
      lines.push(
        `| ${[
          escapeCell(tweet.query),
          escapeCell(tweet.author || "unknown"),
          escapeCell(truncate(tweet.text, 220)),
          escapeCell(formatMetrics(tweet) || "unknown"),
          tweet.url ? `[source](${tweet.url})` : "",
        ].join(" | ")} |`,
      );
    }
  }

  lines.push(
    "",
    "## Context Pack Notes",
    "- Treat X posts as leads, not primary evidence.",
    "- Prefer URLs in these posts only when they point to official sources or implementation artifacts.",
    "- Note visible disagreement or uncertainty in Contrasts / Counterpoints.",
    "",
    "## Sources",
  );
  const urls = input.tweets.map((tweet) => tweet.url).filter(Boolean);
  if (!urls.length) {
    lines.push("- none");
  } else {
    for (const url of Array.from(new Set(urls))) {
      lines.push(`- ${url}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, { headers });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 800)}`);
  }
  return JSON.parse(text) as unknown;
}

export function getConfig(
  env: Record<string, string | undefined> = process.env,
  dotenv: Record<string, string> = loadDotenv(path.join(repoRoot(), ".env")),
): { apiKey: string; baseUrl: string } {
  return {
    apiKey: env.HERMES_TWEET_API_KEY || env.XQUIK_API_KEY || dotenv.HERMES_TWEET_API_KEY || dotenv.XQUIK_API_KEY || "",
    baseUrl: env.XQUIK_BASE_URL || dotenv.XQUIK_BASE_URL || DEFAULT_BASE_URL,
  };
}

function saveArtifact(outDir: string, filename: string, content: string): string {
  const targetDir = path.isAbsolute(outDir) ? outDir : path.join(repoRoot(), outDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const target = path.join(targetDir, filename);
  fs.writeFileSync(target, content, "utf8");
  return target;
}

async function collect(args: CliArgs, config: { apiKey: string; baseUrl: string }): Promise<TweetEvidence[]> {
  const headers = buildHeaders(config.apiKey);
  const tweets: TweetEvidence[] = [];

  for (const query of args.queries) {
    const url = buildSearchUrl(config.baseUrl, query, args.limit);
    const payload = await fetchJson(url, headers);
    for (const item of extractTweetList(payload)) {
      const normalized = normalizeTweet(item, query);
      if (normalized) {
        tweets.push(normalized);
      }
    }
  }

  return tweets;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.queries.length) {
    process.stderr.write("Missing --topic or --query.\n");
    process.exit(2);
  }

  const config = getConfig();
  const plannedUrls = args.queries.map((query) => buildSearchUrl(config.baseUrl, query, args.limit));

  if (args.dryRun) {
    process.stdout.write(`${JSON.stringify({ queries: args.queries, urls: plannedUrls }, null, 2)}\n`);
    return;
  }

  if (!config.apiKey.trim()) {
    process.stderr.write("Missing HERMES_TWEET_API_KEY or XQUIK_API_KEY.\n");
    process.exit(2);
  }

  const generatedAt = new Date();
  const tweets = await collect(args, config);
  const markdown = renderMarkdown({
    topic: args.topic,
    queries: args.queries,
    generatedAt,
    tweets,
  });
  const output =
    args.format === "json"
      ? JSON.stringify({ generatedAt: generatedAt.toISOString(), topic: args.topic, queries: args.queries, tweets }, null, 2)
      : markdown;

  if (!args.noSave) {
    const extension = args.format === "json" ? "json" : "md";
    const saved = saveArtifact(args.outDir, `${timestampSlug(generatedAt)}_x_evidence.${extension}`, output);
    process.stderr.write(`Saved: ${path.relative(process.cwd(), saved)}\n`);
  }

  process.stdout.write(output);
}

const mainPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (mainPath === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exit(1);
  });
}

/**
 * Optional GetXAPI-backed context research helper for article-agent-context-research.
 *
 * Pulls a small read-only X evidence sample via the advanced_search endpoint and
 * writes it to data/context-research/ alongside the existing Grok pack.
 *
 * Requires:
 *   GETXAPI_API_KEY in env or .env
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "https://api.getxapi.com";
const MAX_LIMIT = 25;

type Env = Record<string, string | undefined>;

function repoRoot(): string {
  const __filename = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(__filename), "..");
}

function loadDotenv(dotenvPath: string): Record<string, string> {
  if (!fs.existsSync(dotenvPath)) return {};
  const out: Record<string, string> = {};
  for (const raw of fs.readFileSync(dotenvPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

function envValue(env: Env, keys: string[]): string {
  for (const key of keys) {
    const value = env[key];
    if (value && value.trim()) return value.trim();
  }
  return "";
}

function clampLimit(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.max(1, Math.min(Math.floor(value), MAX_LIMIT));
}

function parseArgs(argv: string[]): { topic: string; limit: number; out: string } {
  let topic = "";
  let limit = 10;
  let out = path.join(repoRoot(), "data", "context-research");
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--topic") topic = argv[i + 1] || "";
    if (arg === "--limit") limit = Number(argv[i + 1] || "10");
    if (arg === "--out") out = argv[i + 1] || out;
  }
  return { topic, limit: clampLimit(limit), out };
}

async function searchGetXAPI(
  query: string,
  limit: number,
  env: Env,
): Promise<unknown> {
  const apiKey = envValue(env, ["GETXAPI_API_KEY", "GETXAPI_KEY"]);
  if (!apiKey) {
    return {
      skipped: true,
      error: "Set GETXAPI_API_KEY to collect X context evidence.",
    };
  }
  const baseUrl = (envValue(env, ["GETXAPI_BASE_URL"]) || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  const response = await fetch(`${baseUrl}/twitter/tweet/advanced_search?${params}`, {
    headers: {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
    },
  });
  if (!response.ok) {
    return {
      success: false,
      status_code: response.status,
      error: `Request failed with ${response.status}`,
    };
  }
  return response.json();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.topic) {
    console.error("Missing --topic");
    process.exit(2);
  }
  const env: Env = { ...process.env, ...loadDotenv(path.join(repoRoot(), ".env")) };
  const result = await searchGetXAPI(args.topic, args.limit, env);
  fs.mkdirSync(args.out, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = args.topic.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 60) || "topic";
  const outFile = path.join(args.out, `getxapi-${slug}-${timestamp}.json`);
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(outFile);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHeaders,
  buildSearchUrl,
  extractTweetList,
  getConfig,
  normalizeTweet,
  parseArgs,
  renderMarkdown,
} from "./xquik_context_research.ts";

test("parseArgs derives a query from topic", () => {
  const args = parseArgs(["--topic", "Claude X search", "--limit", "75"]);

  assert.equal(args.topic, "Claude X search");
  assert.deepEqual(args.queries, ["Claude X search"]);
  assert.equal(args.limit, 50);
});

test("buildSearchUrl uses the Xquik search endpoint", () => {
  const url = buildSearchUrl("https://xquik.com/", "Claude Code skills", 8);

  assert.equal(url, "https://xquik.com/api/v1/x/tweets/search?q=Claude+Code+skills&limit=8");
});

test("buildHeaders supports x-api-key and bearer values", () => {
  assert.deepEqual(buildHeaders("xq_test"), {
    Accept: "application/json",
    "x-api-key": "xq_test",
  });
  assert.deepEqual(buildHeaders("Bearer token"), {
    Accept: "application/json",
    Authorization: "Bearer token",
  });
});

test("getConfig reads Hermes Tweet values from the repo .env fallback", () => {
  const config = getConfig({}, { HERMES_TWEET_API_KEY: "xq_from_dotenv", XQUIK_BASE_URL: "https://example.com" });

  assert.deepEqual(config, {
    apiKey: "xq_from_dotenv",
    baseUrl: "https://example.com",
  });
});

test("getConfig prefers exported Hermes Tweet environment values", () => {
  const config = getConfig(
    { HERMES_TWEET_API_KEY: "xq_from_shell", XQUIK_API_KEY: "xq_other", XQUIK_BASE_URL: "https://api.example.com" },
    { XQUIK_API_KEY: "xq_from_dotenv", XQUIK_BASE_URL: "https://example.com" },
  );

  assert.deepEqual(config, {
    apiKey: "xq_from_shell",
    baseUrl: "https://api.example.com",
  });
});

test("getConfig keeps Xquik API keys as a compatibility alias", () => {
  const config = getConfig(
    { XQUIK_API_KEY: "xq_from_shell", XQUIK_BASE_URL: "https://api.example.com" },
    { HERMES_TWEET_API_KEY: "xq_from_dotenv", XQUIK_BASE_URL: "https://example.com" },
  );

  assert.deepEqual(config, {
    apiKey: "xq_from_shell",
    baseUrl: "https://api.example.com",
  });
});

test("extractTweetList handles nested API payloads", () => {
  const payload = {
    data: {
      tweets: [{ id: "1", text: "one" }],
    },
  };

  assert.deepEqual(extractTweetList(payload), [{ id: "1", text: "one" }]);
});

test("normalizeTweet maps common tweet shapes", () => {
  const tweet = normalizeTweet(
    {
      id: "123",
      full_text: "Research agents need current X examples.",
      user: { username: "example" },
      public_metrics: {
        reply_count: 2,
        retweet_count: 3,
        quote_count: 4,
        like_count: 5,
        view_count: "600",
      },
    },
    "research agents",
  );

  assert.deepEqual(tweet, {
    id: "123",
    query: "research agents",
    text: "Research agents need current X examples.",
    author: "@example",
    url: "https://x.com/example/status/123",
    createdAt: "",
    metrics: {
      replies: 2,
      reposts: 3,
      quotes: 4,
      likes: 5,
      views: 600,
    },
  });
});

test("renderMarkdown keeps X posts secondary", () => {
  const markdown = renderMarkdown({
    topic: "agent research",
    queries: ["agent research"],
    generatedAt: new Date("2026-05-25T00:00:00.000Z"),
    tweets: [
      {
        id: "123",
        query: "agent research",
        text: "Check the official docs before publishing.",
        author: "@example",
        url: "https://x.com/example/status/123",
        createdAt: "",
        metrics: {
          replies: null,
          reposts: null,
          quotes: null,
          likes: 10,
          views: null,
        },
      },
    ],
  });

  assert.match(markdown, /Hermes Tweet-Compatible X Evidence/);
  assert.match(markdown, /Source type: Secondary X evidence/);
  assert.match(markdown, /official docs/);
  assert.match(markdown, /https:\/\/x\.com\/example\/status\/123/);
});

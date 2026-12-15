import { expect, test } from "bun:test";
import catalog from "../src/data/bangs.json";
import manifest from "../src/manifest.json";
import { createBangs, splitBang } from "../src/lib/bangs.js";
import { suggestionPlan } from "../src/lib/search.js";
import {
  engineOrigin,
  suggestionEngine,
  suggestionEngines,
  suggestionUrl,
} from "../src/lib/suggestion-engines.js";
import {
  completedBang,
  createSuggestions,
  planSuggestions,
  readSuggestions,
  suggestedSearch,
} from "../src/lib/suggestions.js";

const bangs = createBangs(catalog);

// Stands in for a search engine: records what it was asked and answers in the OpenSearch format.
function createEngine(answer = (query) => [query, [`${query} one`, `${query} two`]]) {
  const requests = [];

  async function fetch(url, options) {
    const query = new URL(url).searchParams.get("q");

    requests.push({ url, options, query });

    if (options.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    return { ok: true, json: async () => answer(query) };
  }

  return { fetch, requests };
}

test("a bang is split from the words around it, wherever it stands", () => {
  expect(splitBang("!yt quiet music")).toEqual({ trigger: "yt", query: "quiet music" });
  expect(splitBang("quiet !yt music")).toEqual({ trigger: "yt", query: "quiet music" });
  expect(splitBang("quiet music !yt")).toEqual({ trigger: "yt", query: "quiet music" });
  expect(splitBang("!yt")).toEqual({ trigger: "yt", query: "" });

  expect(splitBang("quiet music")).toBeNull();
  expect(splitBang("wow!")).toBeNull();
});

test("bangs are completed from the catalog, closest trigger first and one row per service", () => {
  const matches = bangs.complete("YT", 6);

  expect(matches[0]).toEqual({ trigger: "yt", service: "YouTube" });
  expect(matches).toHaveLength(6);
  expect(matches.every(({ trigger }) => trigger.startsWith("yt"))).toBe(true);
  expect(new Set(matches.map(({ service }) => service)).size).toBe(6);

  expect(bangs.has("YT")).toBe(true);
  expect(bangs.has("unknown-bang-8294")).toBe(false);
  expect(bangs.complete("unknown-bang-8294", 6)).toEqual([]);
});

test("plain text is suggested for as typed", () => {
  expect(planSuggestions("quiet music ", bangs)).toEqual({
    kind: "queries",
    query: "quiet music",
    bang: "",
  });
});

test("a recognized bang is kept out of what the engine is asked", () => {
  const expected = { kind: "queries", query: "quiet music", bang: "!yt" };

  expect(planSuggestions("!yt quiet music", bangs)).toEqual(expected);
  expect(planSuggestions("quiet !yt music", bangs)).toEqual(expected);
  expect(planSuggestions("quiet music !yt", bangs)).toEqual(expected);
});

test("a bang being typed lists matching bangs and asks the engine nothing", () => {
  const typing = planSuggestions("!yt", bangs);

  expect(typing.kind).toBe("bangs");
  expect(typing.typed).toBe("!yt");
  expect(typing.matches[0]).toEqual({ trigger: "yt", service: "YouTube" });

  // An unfinished bang after some words is still a bang being typed.
  const afterWords = planSuggestions("quiet music !youtub", bangs);

  expect(afterWords.kind).toBe("bangs");
  expect(afterWords.matches[0].service).toBe("YouTube");

  // A finished bang waits for its words.
  expect(planSuggestions("!yt ", bangs)).toEqual({ kind: "none" });
});

test("an unknown bang is part of the search", () => {
  expect(planSuggestions("!unknown-bang-8294 quiet", bangs)).toEqual({
    kind: "queries",
    query: "!unknown-bang-8294 quiet",
    bang: "",
  });
});

test("addresses and empty text get no suggestions", async () => {
  expect(await suggestionPlan("github.com")).toEqual({ kind: "none" });
  expect(await suggestionPlan("https://example.com/page")).toEqual({ kind: "none" });
  expect(await suggestionPlan("   ")).toEqual({ kind: "none" });

  expect(await suggestionPlan("  github ")).toEqual({ kind: "queries", query: "github", bang: "" });
});

test("a picked suggestion keeps its bang, and a picked bang replaces the one being typed", () => {
  const withBang = planSuggestions("quiet music !yt", bangs);
  const typing = planSuggestions("quiet music !youtub", bangs);

  expect(suggestedSearch(withBang, "quiet music for sleep")).toBe("!yt quiet music for sleep");
  expect(suggestedSearch(planSuggestions("quiet", bangs), "quiet music")).toBe("quiet music");
  expect(completedBang("quiet music !youtub", typing, "yt")).toBe("quiet music !yt ");
});

test("only plain, new lines are read from an engine's answer", () => {
  const answer = [
    "cafe",
    [
      "cafe",
      "Café  near me",
      "café near me",
      "tab\there",
      "be\u0007ll",
      42,
      "",
      "x".repeat(300),
      "a",
    ],
  ];

  expect(readSuggestions(answer, "Cafe ", 4)).toEqual([
    "Café near me",
    "tab here",
    "bell",
    "x".repeat(200),
  ]);

  for (const invalid of [null, "text", {}, ["cafe"], ["cafe", "not a list"]]) {
    expect(readSuggestions(invalid, "cafe")).toEqual([]);
  }
});

test("every engine asks one https host that the manifest lets the extension request", () => {
  const requestable = manifest.optional_host_permissions;

  expect(Object.keys(suggestionEngines).map(engineOrigin).sort()).toEqual([...requestable].sort());
  expect(manifest.permissions).toEqual(["search", "storage"]);
  expect(manifest.host_permissions).toBeUndefined();

  for (const key of Object.keys(suggestionEngines)) {
    const url = new URL(suggestionUrl(key, "quiet & loud?"));

    expect(url.protocol).toBe("https:");
    expect([url.searchParams.get("q"), url.searchParams.get("query")]).toContain("quiet & loud?");
  }

  // A choice that is not an engine, such as an inherited name, falls back to the default.
  expect(suggestionEngine("constructor")).toBe(suggestionEngines.google);
});

test("the engine is asked once typing pauses, without cookies or a referrer", async () => {
  const engine = createEngine();
  const suggestions = createSuggestions({ fetch: engine.fetch, pause: 5 });

  const first = suggestions.request("duckduckgo", "qui");
  const second = suggestions.request("duckduckgo", "quiet");

  expect(await first).toBeNull();
  expect(await second).toEqual(["quiet one", "quiet two"]);

  expect(engine.requests).toHaveLength(1);
  expect(engine.requests[0].url).toBe("https://ac.duckduckgo.com/ac/?type=list&q=quiet");
  expect(engine.requests[0].options).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
});

test("answers are remembered, so going back over a word asks nothing", async () => {
  const engine = createEngine();
  const suggestions = createSuggestions({ fetch: engine.fetch, pause: 0 });

  await suggestions.request("google", "quiet");
  await suggestions.request("google", "quiet m");

  expect(await suggestions.request("google", "Quiet")).toEqual(["quiet one", "quiet two"]);
  expect(engine.requests.map(({ query }) => query)).toEqual(["quiet", "quiet m"]);

  // Another engine has its own answers.
  await suggestions.request("brave", "quiet");

  expect(engine.requests).toHaveLength(3);
});

test("cancelling drops a pending request before it is sent", async () => {
  const engine = createEngine();
  const suggestions = createSuggestions({ fetch: engine.fetch, pause: 5 });

  const pending = suggestions.request("google", "quiet");

  suggestions.cancel();

  expect(await pending).toBeNull();

  await new Promise((resolve) => setTimeout(resolve, 15));

  expect(engine.requests).toEqual([]);
});

test("an engine that fails or is out of reach suggests nothing and is asked again later", async () => {
  let fails = true;
  const requests = [];
  const suggestions = createSuggestions({
    pause: 0,
    async fetch(url) {
      requests.push(url);

      if (fails) {
        return { ok: false, json: async () => ({}) };
      }

      return { ok: true, json: async () => ["quiet", ["quiet music"]] };
    },
  });

  expect(await suggestions.request("google", "quiet")).toEqual([]);

  fails = false;

  expect(await suggestions.request("google", "quiet")).toEqual(["quiet music"]);
  expect(requests).toHaveLength(2);

  // Offline, nothing is sent at all.
  const engine = createEngine();
  const offline = createSuggestions({ fetch: engine.fetch, pause: 0, isOnline: () => false });

  expect(await offline.request("google", "quiet")).toEqual([]);
  expect(engine.requests).toEqual([]);
});

// Search engines that can suggest searches while you type. An extension cannot ask the browser
// which engine it searches with, so Customize offers these and the person picks theirs. Each
// answers with the OpenSearch suggestions format, ["typed", ["suggestion", …]], from the one
// host the extension asks permission for.
export const suggestionEngines = {
  google: {
    name: "Google",
    url: "https://suggestqueries.google.com/complete/search?client=firefox&ie=UTF-8&oe=UTF-8&q={query}",
  },
  duckduckgo: {
    name: "DuckDuckGo",
    url: "https://ac.duckduckgo.com/ac/?type=list&q={query}",
  },
  brave: {
    name: "Brave Search",
    url: "https://search.brave.com/api/suggest?q={query}",
  },
  bing: {
    name: "Bing",
    url: "https://api.bing.com/osjson.aspx?query={query}",
  },
  startpage: {
    name: "Startpage",
    url: "https://www.startpage.com/osuggestions?q={query}",
  },
  ecosia: {
    name: "Ecosia",
    url: "https://ac.ecosia.org/autocomplete?type=list&q={query}",
  },
  kagi: {
    name: "Kagi",
    url: "https://kagi.com/api/autosuggest?q={query}",
  },
};

export const DEFAULT_SUGGESTION_ENGINE = "google";

// The engine for a saved choice. Choices come from storage, so inherited names do not count.
export function suggestionEngine(key) {
  return Object.hasOwn(suggestionEngines, key)
    ? suggestionEngines[key]
    : suggestionEngines[DEFAULT_SUGGESTION_ENGINE];
}

// The host permission an engine's suggestions need, as a match pattern.
export function engineOrigin(key) {
  return `${new URL(suggestionEngine(key).url).origin}/*`;
}

export function suggestionUrl(key, query) {
  return suggestionEngine(key).url.replace("{query}", () => encodeURIComponent(query));
}

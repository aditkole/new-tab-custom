import { splitBang } from "./bangs.js";
import { engineOrigin, suggestionUrl } from "./suggestion-engines.js";

// What the list under the search field shows for the text in it.
export const SUGGESTION_KINDS = {
  none: "none",
  // Bangs from the bundled catalog that start with the bang being typed. Nothing is sent.
  bangs: "bangs",
  // The search engine's suggestions for `query`. `bang` goes back in front of the one picked.
  queries: "queries",
};

export const SUGGESTION_LIMIT = 6;

const SUGGESTION_LENGTH = 200;
// Long enough to skip the letters of a word typed in one go, short enough to feel immediate.
const TYPING_PAUSE = 150;
const REMEMBERED_ANSWERS = 60;

function queries(query, bang = "") {
  return { kind: SUGGESTION_KINDS.queries, query, bang };
}

// Decides between the two sources. A bang still being typed is completed from the catalog. A
// known bang is left out of what the engine is asked, since the search goes to the bang's site
// and the engine only lends its suggestions. An unknown bang is part of the search, as it is
// when the search is submitted.
export function planSuggestions(text, bangs, limit = SUGGESTION_LIMIT) {
  const bang = splitBang(text);

  if (!bang) {
    return queries(text.trim());
  }

  const token = `!${bang.trigger}`;
  const isKnown = bangs.has(bang.trigger);
  const isBeingTyped = text.endsWith(token) && (!bang.query || !isKnown);

  if (isBeingTyped) {
    const matches = bangs.complete(bang.trigger, limit);

    if (matches.length > 0) {
      return { kind: SUGGESTION_KINDS.bangs, matches, typed: token };
    }
  }

  if (!isKnown) {
    return queries(text.trim());
  }

  if (!bang.query) {
    return { kind: SUGGESTION_KINDS.none };
  }

  return queries(bang.query, token);
}

// The search text for a picked suggestion: the bang first, then the suggestion.
export function suggestedSearch(plan, suggestion) {
  return plan.bang ? `${plan.bang} ${suggestion}` : suggestion;
}

// The text after a bang is picked from the list: it replaces the bang being typed, with a space
// ready for the search words.
export function completedBang(text, plan, trigger) {
  return `${text.slice(0, text.length - plan.typed.length)}!${trigger} `;
}

function isPrintable(char) {
  const code = char.charCodeAt(0);

  return code >= 32 && code !== 127;
}

// One line of plain text from an engine's answer, or "" when it is not usable.
function suggestionText(value) {
  if (typeof value !== "string") {
    return "";
  }

  const spaced = value.replace(/\s+/gu, " ");

  return [...spaced].filter(isPrintable).join("").trim().slice(0, SUGGESTION_LENGTH);
}

// The suggestions in an OpenSearch answer, ["typed", ["suggestion", …]], without repeats or the
// typed text itself. Anything else, such as an error page, gives none.
export function readSuggestions(answer, query, limit = SUGGESTION_LIMIT) {
  const list = Array.isArray(answer) && Array.isArray(answer[1]) ? answer[1] : [];
  const seen = new Set([query.trim().toLowerCase()]);
  const result = [];

  for (const value of list) {
    const text = suggestionText(value);
    const key = text.toLowerCase();

    if (!text || seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(text);

    if (result.length === limit) {
      break;
    }
  }

  return result;
}

// Asks an engine for suggestions while someone types. request() waits for a pause in typing and
// resolves with the suggestions, or with null when a later request or cancel() replaced it.
// Answers are remembered until the page closes, so going back over a word asks nothing. The
// engine gets no cookies and no referrer, only the words.
export function createSuggestions({
  fetch = globalThis.fetch,
  pause = TYPING_PAUSE,
  isOnline = () => globalThis.navigator?.onLine !== false,
} = {}) {
  const answers = new Map();
  let timer;
  let controller;
  let settle;

  function cancel() {
    clearTimeout(timer);
    controller?.abort();
    settle?.(null);
    settle = undefined;
  }

  function remember(key, suggestions) {
    if (answers.size >= REMEMBERED_ANSWERS) {
      answers.delete(answers.keys().next().value);
    }

    answers.set(key, suggestions);
  }

  async function ask(engine, query, signal) {
    const response = await fetch(suggestionUrl(engine, query), {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });

    if (!response.ok) {
      throw new Error("Suggestions unavailable");
    }

    return readSuggestions(await response.json(), query);
  }

  function request(engine, query) {
    const key = `${engine}\n${query.toLowerCase()}`;

    cancel();

    if (answers.has(key)) {
      return Promise.resolve(answers.get(key));
    }

    if (!isOnline()) {
      return Promise.resolve([]);
    }

    return new Promise((resolve) => {
      const current = new AbortController();

      controller = current;
      settle = resolve;
      timer = setTimeout(async () => {
        let suggestions = [];

        try {
          suggestions = await ask(engine, query, current.signal);
          remember(key, suggestions);
        } catch {
          // An engine that cannot be reached, or answers with something else, suggests nothing.
        }

        if (!current.signal.aborted) {
          settle = undefined;
          resolve(suggestions);
        }
      }, pause);
    });
  }

  return { request, cancel };
}

function permissions() {
  return typeof chrome !== "undefined" ? chrome.permissions : undefined;
}

// The localhost preview has no permissions API, so it cannot reach a search engine.
export function suggestionsSupported() {
  return typeof permissions()?.request === "function";
}

// Calls one chrome.permissions method for an engine's host; false when it is unavailable.
async function enginePermission(method, engine) {
  if (!suggestionsSupported()) {
    return false;
  }

  try {
    return await permissions()[method]({ origins: [engineOrigin(engine)] });
  } catch {
    return false;
  }
}

// Call directly from a user action so the browser can show its permission prompt.
export function requestSuggestions(engine) {
  return enginePermission("request", engine);
}

export function hasSuggestions(engine) {
  return enginePermission("contains", engine);
}

// Gives back the permission for an engine that is no longer asked.
export function releaseSuggestions(engine) {
  return enginePermission("remove", engine);
}

// Tells the listener which hosts lost their permission, such as from the extensions page.
export function onSuggestionsRevoked(listener) {
  permissions()?.onRemoved?.addListener(({ origins = [] }) => {
    if (origins.length > 0) {
      listener(origins);
    }
  });
}

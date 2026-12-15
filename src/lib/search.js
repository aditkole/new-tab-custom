import { searchDestination } from "./address.js";
import { createBangs } from "./bangs.js";
import { planSuggestions, SUGGESTION_KINDS } from "./suggestions.js";

// The build writes a compact catalog here; tests read the full source snapshot.
const CATALOG_URL = new URL("../data/bangs.json", import.meta.url);
const HAS_BANG = /(?:^|\s)!\S+/;
let bangsRequest;

// Fetch and parse the catalog only when the input contains a bang. Retry after failures.
function loadBangs() {
  bangsRequest ??= fetch(CATALOG_URL)
    .then((response) => {
      if (!response.ok) {
        throw new Error("Bang catalog unavailable");
      }

      return response.json();
    })
    .then(createBangs)
    .catch((error) => {
      bangsRequest = undefined;
      throw error;
    });

  return bangsRequest;
}

export async function resolveSearchDestination(value) {
  const destination = searchDestination(value);

  if (!destination.query || !HAS_BANG.test(destination.query)) {
    return destination;
  }

  const bangs = await loadBangs();

  return bangs.resolve(destination.query) ?? destination;
}

const NO_BANGS = { has: () => false, complete: () => [] };

// What to suggest for the text in the search field; see planSuggestions. An address gets
// nothing, since it opens as typed. Without the catalog, the text is suggested for as it is.
export async function suggestionPlan(value, limit) {
  const destination = searchDestination(value);

  if (destination.url || !destination.query) {
    return { kind: SUGGESTION_KINDS.none };
  }

  const bangs = HAS_BANG.test(destination.query)
    ? await loadBangs().catch(() => NO_BANGS)
    : NO_BANGS;

  return planSuggestions(value.trimStart(), bangs, limit);
}

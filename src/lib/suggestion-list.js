import { suggestionPlan } from "./search.js";
import {
  completedBang,
  createSuggestions,
  suggestedSearch,
  SUGGESTION_KINDS,
  SUGGESTION_LIMIT,
  suggestionsSupported,
} from "./suggestions.js";

// What the field tells assistive technology while it has a list of suggestions.
const COMBOBOX = { role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false" };

// A suggested search, with the part that goes beyond what was typed set in bold.
function createQueryRow(suggestion, query) {
  const text = document.createElement("span");
  const continuesQuery = suggestion.toLowerCase().startsWith(query.toLowerCase());

  text.className = "suggestion-text";

  if (continuesQuery) {
    const rest = document.createElement("b");

    rest.textContent = suggestion.slice(query.length);
    text.append(suggestion.slice(0, query.length), rest);
  } else {
    text.textContent = suggestion;
  }

  return [text];
}

// A bang from the catalog: its trigger, then the service it searches.
function createBangRow({ trigger, service }) {
  const bang = document.createElement("span");
  const name = document.createElement("span");

  bang.className = "suggestion-bang";
  bang.textContent = `!${trigger}`;
  name.className = "suggestion-text";
  name.textContent = service;

  return [bang, name];
}

// The list under the search field. While suggestions are on, typing fills it with the search
// engine's suggestions, or with the bangs that match one being typed. Arrow keys move through
// it and put each suggestion in the field, so Enter and the submit button search for what the
// field shows. onSearch runs a picked search and onEdit follows text the list put in the field.
export function createSuggestionList({ input, list, getPreferences, onSearch, onEdit }) {
  const suggestions = createSuggestions();
  const isEnabled = () => getPreferences().showSuggestions && suggestionsSupported();
  let rows = [];
  let active = -1;
  let typed = "";
  let revision = 0;
  let composing = false;

  const isOpen = () => !list.hidden;

  function close() {
    revision++;
    suggestions.cancel();
    rows = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");

    if (input.hasAttribute("aria-expanded")) {
      input.setAttribute("aria-expanded", "false");
    }
  }

  function show(nextRows) {
    const hasFocus = document.activeElement === input;

    if (nextRows.length === 0 || !hasFocus) {
      close();

      return;
    }

    rows = nextRows;
    active = -1;
    list.replaceChildren(
      ...rows.map((row, index) => {
        const item = document.createElement("li");

        item.id = `${list.id}-${index}`;
        item.className = row.complete ? "suggestion is-bang" : "suggestion";
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", "false");
        item.append(...row.content);

        return item;
      }),
    );
    list.hidden = false;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "true");
  }

  // Each row is either a search, with the text the field takes, or a bang to complete.
  function rowsFor(plan, answers) {
    if (plan.kind === SUGGESTION_KINDS.bangs) {
      return plan.matches.map((match) => ({
        complete: completedBang(typed, plan, match.trigger),
        content: createBangRow(match),
      }));
    }

    return answers.map((suggestion) => ({
      search: suggestedSearch(plan, suggestion),
      content: createQueryRow(suggestion, plan.query),
    }));
  }

  async function update() {
    const request = ++revision;

    if (!isEnabled() || composing) {
      close();

      return;
    }

    typed = input.value;

    const plan = await suggestionPlan(typed, SUGGESTION_LIMIT);

    if (request !== revision) {
      return;
    }

    switch (plan.kind) {
      case SUGGESTION_KINDS.bangs:
        suggestions.cancel();
        show(rowsFor(plan));
        break;

      case SUGGESTION_KINDS.queries: {
        const answers = await suggestions.request(getPreferences().suggestionEngine, plan.query);

        // A null answer was replaced by a later request, which shows its own.
        if (request === revision && answers) {
          show(rowsFor(plan, answers));
        }

        break;
      }

      default:
        close();
    }
  }

  function edit(text) {
    input.value = text;
    onEdit();
  }

  // Moves the highlight. A search goes into the field as it is highlighted; leaving the list,
  // or reaching a bang, brings back what was typed.
  function highlight(index) {
    list.children[active]?.setAttribute("aria-selected", "false");
    active = index;

    const row = rows[active];

    if (row) {
      list.children[active].setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", list.children[active].id);
    } else {
      input.removeAttribute("aria-activedescendant");
    }

    edit(row?.search ?? typed);
  }

  // A bang stays in the field for the search words that follow it.
  function completeBang(row) {
    edit(row.complete);
    void update();
  }

  function pick(row, event) {
    if (row.complete) {
      completeBang(row);

      return;
    }

    edit(row.search);
    close();
    onSearch(event);
  }

  // Handles the keys the open list takes over. Returns whether the key was used up here.
  function handleKey(event) {
    if (!isOpen() || event.isComposing) {
      return false;
    }

    switch (event.key) {
      // The step after the last row, and the one before the first, is the typed text.
      case "ArrowDown":
      case "ArrowUp": {
        const step = event.key === "ArrowDown" ? 1 : -1;
        const stops = rows.length + 1;

        event.preventDefault();
        highlight(((active + 1 + step + stops) % stops) - 1);

        return true;
      }

      case "Enter":
        if (!rows[active]?.complete) {
          return false;
        }

        event.preventDefault();
        completeBang(rows[active]);

        return true;

      // The first Escape puts the typed text back and closes the list; the next leaves the field.
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        edit(typed);
        close();

        return true;

      default:
        return false;
    }
  }

  // Says whether the field has a list, and drops the list when suggestions are turned off.
  function sync() {
    const enabled = isEnabled();

    for (const [name, value] of Object.entries(COMBOBOX)) {
      if (!enabled) {
        input.removeAttribute(name);
      } else if (!input.hasAttribute(name)) {
        input.setAttribute(name, value);
      }
    }

    if (enabled) {
      input.setAttribute("aria-controls", list.id);
    } else {
      input.removeAttribute("aria-controls");
      close();
    }
  }

  input.addEventListener("input", update);
  input.addEventListener("focus", update);
  input.addEventListener("blur", close);

  input.addEventListener("compositionstart", () => {
    composing = true;
    close();
  });

  input.addEventListener("compositionend", () => {
    composing = false;
    void update();
  });

  // Keep the field focused while a row is pressed, so the list is still there for the click.
  list.addEventListener("pointerdown", (event) => event.preventDefault());

  function rowAt(event) {
    const item = event.target.closest('[role="option"]');

    return item ? rows[[...list.children].indexOf(item)] : undefined;
  }

  list.addEventListener("click", (event) => {
    const row = rowAt(event);

    if (row) {
      pick(row, event);
    }
  });

  // A middle click searches in a background tab, as it does on the submit button.
  list.addEventListener("auxclick", (event) => {
    const row = rowAt(event);

    if (row && event.button === 1) {
      event.preventDefault();
      pick(row, event);
    }
  });

  sync();

  return { close, handleKey, sync };
}

// Draws pinned sites. bootstrap.js uses this before the first paint, so it stays small and
// shows letter tiles only; app.js swaps in cached favicons afterwards.
import { PINNED_SITES_LIMIT, siteHost } from "./model.js";

// Pastels from Helium's appearance palette. Each light tone has a darker text color of the same
// hue, and a deep variant of that hue for dark appearances, where the pastel becomes the text.
// Every pair keeps at least 5.5:1 contrast.
export const pastels = [
  { name: "blue", light: "#dbe4ff", lightText: "#33448f", dark: "#2d3657", darkText: "#dbe4ff" },
  { name: "steel", light: "#d7e9f0", lightText: "#2c5566", dark: "#2a3d45", darkText: "#d7e9f0" },
  { name: "teal", light: "#a9f2eb", lightText: "#1d625b", dark: "#1f4541", darkText: "#a9f2eb" },
  { name: "green", light: "#c9f5b2", lightText: "#356420", dark: "#2d4524", darkText: "#c9f5b2" },
  { name: "sage", light: "#dcecd6", lightText: "#3f5a35", dark: "#34402f", darkText: "#dcecd6" },
  { name: "yellow", light: "#fbe58a", lightText: "#6b5500", dark: "#4a4020", darkText: "#fbe58a" },
  { name: "peach", light: "#ffe0c6", lightText: "#8a4513", dark: "#523a28", darkText: "#ffe0c6" },
  { name: "sand", light: "#f9dccf", lightText: "#7f4630", dark: "#4d3830", darkText: "#f9dccf" },
  { name: "rose", light: "#fbdbe2", lightText: "#8a3448", dark: "#4f3238", darkText: "#fbdbe2" },
  { name: "mauve", light: "#f4dbe1", lightText: "#6f4450", dark: "#463539", darkText: "#f4dbe1" },
  { name: "pink", light: "#f9d6f4", lightText: "#7d3571", dark: "#4b3148", darkText: "#f9d6f4" },
  {
    name: "lavender",
    light: "#e3d9fd",
    lightText: "#4c3a8c",
    dark: "#3a3354",
    darkText: "#e3d9fd",
  },
];

// FNV-1a, so a site gets the same color on every device and in every session.
function hash(text) {
  let value = 0x811c9dc5;

  for (const char of text) {
    value ^= char.codePointAt(0);
    value = Math.imul(value, 0x01000193);
  }

  return value >>> 0;
}

export function siteTone(url) {
  return pastels[hash(siteHost(url)) % pastels.length];
}

export function siteLetter(title) {
  const [first = ""] = title.trim();
  const [letter = ""] = first.toUpperCase();

  return letter;
}

export function createSiteIcon(site) {
  const icon = document.createElement("span");
  const tone = siteTone(site.url);

  icon.className = "site-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.dataset.origin = new URL(site.url).origin;
  icon.textContent = siteLetter(site.title);

  // style.css picks the light or dark pair for the current appearance.
  icon.style.setProperty("--tone", tone.light);
  icon.style.setProperty("--tone-text", tone.lightText);
  icon.style.setProperty("--tone-dark", tone.dark);
  icon.style.setProperty("--tone-dark-text", tone.darkText);

  return icon;
}

// Takes a site off the page; app.js listens for its click. style.css shows it while its tile is
// hovered or it has keyboard focus.
export function createRemoveButton(site) {
  const button = document.createElement("button");

  button.type = "button";
  button.className = "remove-site";
  button.dataset.i18nLabel = "removeSite";
  button.dataset.site = site.title;
  button.setAttribute("aria-label", `Remove ${site.title}`);

  return button;
}

// The plus after the last site, which adds one; app.js listens for its click.
export function createAddButton(className, iconClassName) {
  const button = document.createElement("button");
  const icon = document.createElement("span");

  button.type = "button";
  button.className = `${className} add-site`;
  button.dataset.i18nLabel = "addShortcut";
  button.setAttribute("aria-label", "Add shortcut");
  icon.className = `${iconClassName} is-add`;
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);

  return button;
}

// Real links, so plain, modified, and middle clicks open them the way the browser does.
function createSiteLink(site) {
  const link = document.createElement("a");
  const title = document.createElement("span");

  link.className = "pinned-site";
  link.href = site.url;
  link.rel = "noreferrer";
  title.className = "pinned-title";
  title.textContent = site.title;
  link.append(createSiteIcon(site), title);

  return link;
}

// Shows or hides the tiles past the first row. style.css hides them unless the row is expanded,
// and the row keeps that state when it is drawn again.
function createMoreButton(container) {
  const button = document.createElement("button");

  button.type = "button";
  button.className = "more-sites";
  button.dataset.i18nLabel = "moreSites";
  button.setAttribute("aria-label", "Show more");
  button.setAttribute("aria-expanded", String(container.hasAttribute("data-expanded")));

  button.addEventListener("click", () => {
    const expanded = container.toggleAttribute("data-expanded");

    button.setAttribute("aria-expanded", String(expanded));
  });

  return button;
}

// A site's tile and the button that removes it. A site from the browser's bookmarks carries its
// bookmark's id, so removing it can delete the bookmark.
function createSiteEntry(site) {
  const entry = document.createElement("li");

  if (site.id) {
    entry.dataset.bookmark = site.id;
  }

  entry.append(createSiteLink(site), createRemoveButton(site));

  return entry;
}

// Draws one tile per item. Pinned sites are links; an item with children is a bookmarks
// folder, which createFolder turns into its tile and menu. With canAdd a plus follows the last
// item, as one more tile: past the first row it waits behind the arrow like any other.
export function renderPinnedSites(container, items, createFolder, canAdd = false) {
  const list = document.createElement("ul");

  for (const item of items) {
    const entry = item.children ? document.createElement("li") : createSiteEntry(item);

    if (item.children) {
      entry.append(...createFolder(item));
    }

    list.append(entry);
  }

  if (canAdd) {
    const entry = document.createElement("li");

    entry.append(createAddButton("add-tile", "site-icon has-favicon"));
    list.append(entry);
  }

  const tiles = list.childElementCount;
  const more = tiles > PINNED_SITES_LIMIT ? [createMoreButton(container)] : [];

  container.replaceChildren(...(tiles > 0 ? [list, ...more] : []));
  container.hidden = tiles === 0;
}

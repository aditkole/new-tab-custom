import { createTranslator, languages, resolveLanguage } from "./i18n/index.js";
import { createApps } from "./lib/apps.js";
import {
  addBookmark,
  createBookmarks,
  folderSites,
  hasBookmarks,
  onBookmarksRevoked,
  readBookmarks,
  removeBookmark,
  requestBookmarks,
} from "./lib/bookmarks.js";
import { createClock } from "./lib/clock.js";
import { createLogoSpin } from "./lib/logo-spin.js";
import {
  backdrops,
  canAddSite,
  PINNED_SITES_KEY,
  PREFERENCES_KEY,
  readPinnedSites,
  readPreferences,
} from "./lib/model.js";
import { addPinnedSite, newSite, removePinnedSite, restorePinnedSite } from "./lib/pinned-sites.js";
import { createSearchForm } from "./lib/search-form.js";
import {
  hasServiceIcons,
  onServiceIconsRevoked,
  requestServiceIcons,
  serviceIconsSupported,
} from "./lib/service-icons.js";
import { createFrost } from "./lib/frost.js";
import { createSiteDialog } from "./lib/site-dialog.js";
import { showSiteFavicons } from "./lib/site-favicons.js";
import { engineOrigin } from "./lib/suggestion-engines.js";
import {
  hasSuggestions,
  onSuggestionsRevoked,
  releaseSuggestions,
  requestSuggestions,
} from "./lib/suggestions.js";
import { renderPinnedSites } from "./lib/site-tiles.js";
import { applyWallpaper, WALLPAPER_KEY } from "./lib/wallpaper.js";
import {
  createChangeOrder,
  createSyncWriter,
  deviceId,
  mergeSynced,
  onSyncedChange,
  readSyncedSnapshot,
} from "./lib/sync.js";
import { applyAppearance, loadPinnedSites } from "./lib/preferences.js";

function showStoredWallpaper() {
  const id = document.documentElement.dataset.wallpaper;
  void import("./lib/wallpaper-file.js").then(({ showWallpaperFile }) => showWallpaperFile(id));
}

if (document.documentElement.dataset.wallpaper) {
  showStoredWallpaper();
}

const shimmerMotion = matchMedia(
  "(prefers-reduced-motion: no-preference) and (forced-colors: none)",
);
let shimmer;
let shimmerUnavailable = false;
let introRequestedInSettings = false;
const canShowShimmer = () =>
  document.documentElement.dataset.backdrop === backdrops.shimmer &&
  !document.documentElement.dataset.wallpaper &&
  !document.hidden &&
  shimmerMotion.matches;

function requestShimmerIntro() {
  if (shimmer || shimmerUnavailable || !shimmerMotion.matches) {
    return;
  }

  introRequestedInSettings = true;
  document.documentElement.dataset.shimmerIntro = "";
}

function endShimmerIntro() {
  introRequestedInSettings = false;
  delete document.documentElement.dataset.shimmerIntro;
}

const afterNextPaint = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

async function syncShimmer() {
  if (shimmerUnavailable) {
    endShimmerIntro();

    return;
  }

  if (!canShowShimmer()) {
    shimmer?.stop();
    shimmer = undefined;
    endShimmerIntro();

    return;
  }

  if (shimmer) {
    shimmer.updateColor();

    return;
  }

  await afterNextPaint();

  const renderer = await import("./lib/shimmer.js").catch(() => null);

  if (canShowShimmer() && !shimmer && !shimmerUnavailable) {
    shimmer = renderer?.startShimmer(
      () => {
        shimmer = undefined;
      },
      { intro: introRequestedInSettings },
    );
    shimmerUnavailable = !shimmer;
  }

  endShimmerIntro();
}

new MutationObserver(syncShimmer).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-backdrop", "data-wallpaper", "data-theme"],
});
shimmerMotion.addEventListener("change", syncShimmer);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", syncShimmer);
document.addEventListener("visibilitychange", syncShimmer);
void syncShimmer();

const $ = (id) => document.getElementById(id);

// bootstrap.js runs first and has already validated and applied these.
let preferences = window.__heliumTabPreferences;
let pinned = window.__heliumTabSites ?? loadPinnedSites();
delete window.__heliumTabPreferences;
delete window.__heliumTabSites;

const translator = createTranslator();
const clock = createClock({ clock: $("clock"), date: $("date"), container: $("clock-block") });
const searchForm = createSearchForm({
  form: $("search-form"),
  input: $("search"),
  icon: $("search-icon"),
  service: $("search-service"),
  suggestions: $("search-suggestions"),
  getPreferences: () => preferences,
  onError: () => notify(translator.text("searchError")),
});
const device = deviceId();
// Synced items whose latest write sync rejected, so their changes are only on this device.
const unsyncedItems = new Set();
const syncWriter = createSyncWriter(
  () => preferences,
  PREFERENCES_KEY,
  (synced) => reportSync(PREFERENCES_KEY, synced),
);
const changeOrder = createChangeOrder(device, preferences);
const sitesWriter = createSyncWriter(
  () => pinned,
  PINNED_SITES_KEY,
  (synced) => reportSync(PINNED_SITES_KEY, synced),
);
const sitesOrder = createChangeOrder(device, pinned);
// Changes this tab made, and current copies it received from another tab or device, even
// copies of what it already shows; see readSyncedSnapshot.
let preferenceChanges = 0;
let siteChanges = 0;
let activeLocale;
let toastTimer;

// How long a message stays, and how long one that offers to undo something does.
const TOAST_TIME = 3500;
const UNDO_TIME = 7000;

// Shows a short message. With an action, a button beside it runs the action once.
function notify(message, action) {
  const status = $("status");

  status.textContent = message;

  if (action) {
    const button = document.createElement("button");

    button.type = "button";
    button.className = "toast-action";
    button.textContent = action.label;
    button.addEventListener("click", () => {
      status.textContent = "";
      action.run();
    });
    status.append(button);
  }

  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      status.textContent = "";
    },
    action ? UNDO_TIME : TOAST_TIME,
  );
}

function saveLocal(key = PREFERENCES_KEY, value = preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    notify(translator.text("storageError"));
  }
}

// Typed font names wait for a pause; other changes sync at once so a quick close keeps them.
function save(key) {
  saveLocal();
  syncWriter.write();

  if (!key.endsWith("CustomFont")) {
    syncWriter.flush();
  }
}

// Customize says when a change is saved here but has not synced, and clears it once one does.
function reportSync(key, synced) {
  if (synced) {
    unsyncedItems.delete(key);
  } else {
    unsyncedItems.add(key);
  }

  settings?.showSyncStatus();
}

window.addEventListener("pagehide", syncWriter.flush);
window.addEventListener("pagehide", sitesWriter.flush);

function applyPreferences(updateAppearance = true) {
  if (updateAppearance) {
    applyAppearance(preferences);
  }

  clock.update(preferences, activeLocale);
  void searchForm.updatePreview();
}

// The preferences that change what the pinned sites row shows.
const ROW_KEYS = ["showServiceIcons", "largeSiteIcons", "showPinnedSites", "showBookmarksBar"];

createLogoSpin(document.querySelector(".helium-logo"));

let settings;
let settingsLoading = false;
let settingsStyle;

function loadSettingsStyle() {
  settingsStyle ??= new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "settings/panel.css";
    link.onload = resolve;
    link.onerror = () => {
      link.remove();
      settingsStyle = undefined;
      reject(new Error("Could not load Customize styles"));
    };
    document.head.append(link);
  });

  return settingsStyle;
}

$("open-settings").addEventListener("click", async () => {
  if (settingsLoading) {
    return;
  }

  settingsLoading = true;
  $("open-settings").setAttribute("aria-busy", "true");

  try {
    if (!settings) {
      const [{ createSettings }] = await Promise.all([
        import("./settings/panel.js"),
        loadSettingsStyle(),
      ]);

      settings = createSettings({
        getPreferences: () => preferences,
        getPinnedSites: () => pinned.sites,
        hasUnsyncedChanges: () => unsyncedItems.size > 0,
        translator,
        languages,
        onChange(key, value) {
          if (key === "showServiceIcons" && value) {
            return requestServiceIcons().then((granted) => updatePreference(key, granted));
          }

          if (key === "showPinnedSites" && value) {
            return showPinnedSitesWithIcons();
          }

          if (key === "showBookmarksBar" && value) {
            return requestBookmarks().then(showBookmarksBarWithIcons);
          }

          if (key === "showSuggestions") {
            return showSuggestions(value);
          }

          if (key === "suggestionEngine") {
            return changeSuggestionEngine(value);
          }

          updatePreference(key, value);
        },
        onPinnedSitesChange: updatePinnedSites,
      });
    }

    settings.open();
  } catch {
    notify(translator.text("settingsError"));
  } finally {
    settingsLoading = false;
    $("open-settings").removeAttribute("aria-busy");
  }
});

function updatePreference(key, value) {
  if (key === "backdrop" && value === backdrops.shimmer) {
    requestShimmerIntro();
  }

  if (key === "backdrop" && value === backdrops.solid && !preferences.pageColor) {
    // The first swatch for this appearance, synced like any chosen color.
    preferences.pageColor = getComputedStyle(document.documentElement)
      .getPropertyValue("--solid-default")
      .trim();
  }

  preferences[key] = value;
  changeOrder.stamp(preferences);
  preferenceChanges++;

  if (key === "language") {
    void updateLanguage();
  } else if (key.endsWith("Font")) {
    applyAppearance(preferences);
  } else {
    applyPreferences();
  }

  if (ROW_KEYS.includes(key)) {
    syncBookmarks();
    renderSites();
  }

  save(key);
}

// Pinned sites show site icons, so turning them on asks for the icon permission in the same
// click. The row appears at once; declining the prompt keeps the letter tiles.
function showPinnedSitesWithIcons() {
  updatePreference("showPinnedSites", true);

  if (preferences.showServiceIcons || !serviceIconsSupported()) {
    return;
  }

  void requestServiceIcons().then((granted) => {
    if (!granted) {
      return;
    }

    updatePreference("showServiceIcons", true);
    settings?.refresh();
  });
}

// Turn icons off when the permission was removed, such as from the extensions page.
function disableServiceIcons() {
  if (preferences.showServiceIcons) {
    updatePreference("showServiceIcons", false);
  }
}

onServiceIconsRevoked(disableServiceIcons);

if (preferences.showServiceIcons) {
  void hasServiceIcons().then((granted) => {
    if (!granted) {
      disableServiceIcons();
    }
  });
}

// Suggestions reach one search engine's host, which the browser asks about when they are turned
// on. Turning them off gives that permission back.
async function showSuggestions(wanted) {
  const engine = preferences.suggestionEngine;

  if (!wanted) {
    updatePreference("showSuggestions", false);
    void releaseSuggestions(engine);

    return;
  }

  updatePreference("showSuggestions", await requestSuggestions(engine));
}

// While suggestions are on, another engine needs its own permission first. Declining keeps the
// engine that was in use.
async function changeSuggestionEngine(engine) {
  const previous = preferences.suggestionEngine;

  if (!preferences.showSuggestions) {
    updatePreference("suggestionEngine", engine);

    return;
  }

  if (await requestSuggestions(engine)) {
    updatePreference("suggestionEngine", engine);
    void releaseSuggestions(previous);
  }
}

// Turn suggestions off when the engine's permission was removed, such as from the extensions
// page.
function disableSuggestions() {
  if (preferences.showSuggestions) {
    updatePreference("showSuggestions", false);
    settings?.refresh();
  }
}

onSuggestionsRevoked((origins) => {
  if (origins.includes(engineOrigin(preferences.suggestionEngine))) {
    disableSuggestions();
  }
});

if (preferences.showSuggestions) {
  void hasSuggestions(preferences.suggestionEngine).then((granted) => {
    if (!granted) {
      disableSuggestions();
    }
  });
}

// Apply preferences changed by another tab or device. Returns whether anything changed.
function applyExternal(value) {
  if (!changeOrder.isCurrent(value)) {
    return false;
  }

  // A current copy is at least as new as a pending startup read, even when it changes nothing.
  preferenceChanges++;

  const next = readPreferences(value);

  if (JSON.stringify(next) === JSON.stringify(preferences)) {
    return false;
  }

  const rowChanged = ROW_KEYS.some((key) => next[key] !== preferences[key]);

  preferences = next;
  void updateLanguage(true);
  settings?.refresh();

  if (rowChanged) {
    syncBookmarks();
    renderSites();
  }

  return true;
}

window.addEventListener("storage", (event) => {
  if (event.key === WALLPAPER_KEY || event.key === null) {
    applyWallpaper(event.newValue);
    showStoredWallpaper();
    settings?.refresh();
  }

  if (event.key !== PREFERENCES_KEY && event.key !== null) {
    return;
  }

  try {
    applyExternal(JSON.parse(event.newValue));
  } catch {
    /* Ignore malformed external data. */
  }
});

onSyncedChange((value) => {
  const merged = mergeSynced(value, preferences);

  if (merged && applyExternal(merged)) {
    saveLocal();
  }
});

// Synced preferences win once they exist; otherwise this device seeds them. A snapshot that
// arrives after a change in this tab is older than that change, so the tab's value seeds it.
void readSyncedSnapshot(() => preferenceChanges).then(({ value, stale }) => {
  const merged = mergeSynced(value, preferences);

  if (stale || !merged) {
    syncWriter.write();
    syncWriter.flush();
  } else if (applyExternal(merged)) {
    saveLocal();
  }
});

// Pinned sites. bootstrap.js has already drawn them with letter tiles when they are on. While
// they are off, the list is kept and synced but the row stays empty.
function showsSiteFavicons() {
  return preferences.showServiceIcons && serviceIconsSupported();
}

// The bookmarks bar's sites follow the pinned sites in the same row while both are on.
const bookmarks = createBookmarks(renderSites, showsSiteFavicons);

function syncBookmarks() {
  if (preferences.showPinnedSites && preferences.showBookmarksBar) {
    bookmarks.start();
  } else {
    bookmarks.stop();
  }
}

// Pinned sites first, then the bookmarks that are not pinned already.
function rowItems() {
  if (!preferences.showPinnedSites) {
    return [];
  }

  const pinnedUrls = new Set(pinned.sites.map((site) => site.url));
  const added = bookmarks.items().filter((item) => !pinnedUrls.has(item.url));

  return [...pinned.sites, ...added];
}

function renderSites() {
  const row = $("pinned-sites");
  const entries = [...row.querySelectorAll(":scope > ul > li")];
  const focused = entries.findIndex((entry) => entry.contains(document.activeElement));
  const canAdd = preferences.showPinnedSites && canAddSite(preferences, pinned.sites);

  renderPinnedSites(row, rowItems(), bookmarks.createFolder, canAdd);
  translator.apply(row);

  // Keep keyboard focus in the row when it is drawn again: after a site is removed here, or
  // when another tab or device changes it.
  if (focused !== -1) {
    const next = row.querySelectorAll(".pinned-site, .add-tile");
    next[Math.min(focused, next.length - 1)]?.focus();
  }

  if (showsSiteFavicons()) {
    void showSiteFavicons(row, preferences.largeSiteIcons);
  }
}

if (showsSiteFavicons()) {
  void showSiteFavicons($("pinned-sites"), preferences.largeSiteIcons);
}

createFrost($("frost"), document.querySelector(".start"), $("pinned-sites"));

// The prompt also covers site icons, so granted bookmarks show them without a second switch.
function showBookmarksBarWithIcons(granted) {
  updatePreference("showBookmarksBar", granted);

  if (granted && !preferences.showServiceIcons && serviceIconsSupported()) {
    updatePreference("showServiceIcons", true);
  }
}

// Turn bookmarks off when the permission was removed, such as from the extensions page.
function disableBookmarksBar() {
  if (preferences.showBookmarksBar) {
    updatePreference("showBookmarksBar", false);
    settings?.refresh();
  }
}

onBookmarksRevoked(disableBookmarksBar);

if (preferences.showBookmarksBar) {
  void hasBookmarks().then((granted) => {
    if (granted) {
      syncBookmarks();
    } else {
      disableBookmarksBar();
    }
  });
}

// Adding and removing shortcuts on the page itself. While the bookmarks bar is shown, a new
// shortcut is a bookmark on that bar, so the browser has it too, and removing a shortcut that
// is a bookmark deletes the bookmark. Otherwise shortcuts are the pinned sites kept in settings.
const siteDialog = createSiteDialog($("add-site"), translator);

// Resolves to nothing once the shortcut is added, or to the reason it was not.
async function addShortcut(address, title) {
  if (!preferences.showBookmarksBar) {
    const result = addPinnedSite(pinned.sites, address, title);

    if (!result.error) {
      updatePinnedSites(result.sites);
      settings?.refresh();
    }

    return result.error;
  }

  const shownUrls = rowItems().flatMap((item) => (item.url ? [item.url] : []));
  const added = newSite(address, title, shownUrls);

  if (added.error) {
    return added.error;
  }

  const barId = bookmarks.barId();
  const bookmark = barId ? await addBookmark(barId, added.site) : null;

  return bookmark ? undefined : "bookmark";
}

// The same for the folder listed in the apps menu.
async function addToFolder(folderId, address, title) {
  const folder = folderSites(await readBookmarks(), folderId);
  const shownUrls = folder?.sites.map((site) => site.url) ?? [];
  const added = newSite(address, title, shownUrls);

  if (added.error) {
    return added.error;
  }

  const bookmark = folder ? await addBookmark(folderId, added.site) : null;

  return bookmark ? undefined : "bookmark";
}

function notifyRemoved(title, undo) {
  notify(translator.text("siteRemoved").replace("{site}", title), {
    label: translator.text("undo"),
    run: undo,
  });
}

async function removeBookmarked(id, title) {
  const removed = await removeBookmark(id);

  if (!removed) {
    notify(translator.text("bookmarkError"));

    return;
  }

  apps.refresh();
  notifyRemoved(title, async () => {
    await addBookmark(removed.parentId, removed, removed.index);
    apps.refresh();
  });
}

function removePinned(url) {
  const index = pinned.sites.findIndex((site) => site.url === url);
  const site = pinned.sites[index];

  if (!site) {
    return;
  }

  updatePinnedSites(removePinnedSite(pinned.sites, index));
  settings?.refresh();
  notifyRemoved(site.title, () => {
    updatePinnedSites(restorePinnedSite(pinned.sites, site, index));
    settings?.refresh();
  });
}

// Removes the site of one tile: its bookmark when it came from the browser's bookmarks, and the
// pinned site otherwise.
function removeShortcut(entry) {
  if (entry.dataset.bookmark) {
    const title = entry.querySelector(".pinned-title, .app-title").textContent;

    void removeBookmarked(entry.dataset.bookmark, title);
  } else {
    removePinned(entry.querySelector("a").href);
  }
}

$("pinned-sites").addEventListener("click", (event) => {
  const remove = event.target.closest(".remove-site");

  if (event.target.closest(".add-site")) {
    void siteDialog.open({ add: addShortcut, savesBookmark: preferences.showBookmarksBar });
  } else if (remove) {
    removeShortcut(remove.closest("li"));
  }
});

const apps = createApps({
  menu: $("apps-menu"),
  getFolder: () => preferences.appsFolder,
  onFolderChange: (folder) => updatePreference("appsFolder", folder),
  showsIcons: showsSiteFavicons,
  translate: (root) => translator.apply(root),
  onRemove: removeShortcut,

  // Opening the dialog closes the menu, so it opens again to show what was added.
  async onAdd(folder) {
    await siteDialog.open({
      add: (address, title) => addToFolder(folder, address, title),
      savesBookmark: true,
    });
    apps.open();
  },
});

function updatePinnedSites(sites) {
  pinned = { ...pinned, sites };
  sitesOrder.stamp(pinned);
  siteChanges++;
  renderSites();

  saveLocal(PINNED_SITES_KEY, pinned);
  sitesWriter.write();
  sitesWriter.flush();
}

// Apply pinned sites changed by another tab or device. Returns whether anything changed.
function applyExternalSites(value) {
  if (!sitesOrder.isCurrent(value)) {
    return false;
  }

  // A current copy is at least as new as a pending startup read, even when it changes nothing.
  siteChanges++;

  const next = readPinnedSites(value);

  if (JSON.stringify(next) === JSON.stringify(pinned)) {
    return false;
  }

  pinned = next;
  renderSites();
  settings?.refresh();

  return true;
}

window.addEventListener("storage", (event) => {
  if (event.key !== PINNED_SITES_KEY && event.key !== null) {
    return;
  }

  try {
    applyExternalSites(JSON.parse(event.newValue));
  } catch {
    /* Ignore malformed external data. */
  }
});

onSyncedChange((value) => {
  if (value && typeof value === "object" && applyExternalSites(value)) {
    saveLocal(PINNED_SITES_KEY, pinned);
  }
}, PINNED_SITES_KEY);

// Synced sites win once they exist. Only a list with sites seeds them, so a new device cannot
// replace another device's list with an empty one before sync delivers it. A snapshot that
// arrives after a change in this tab is older than that change, so the tab's list seeds it.
void readSyncedSnapshot(() => siteChanges, PINNED_SITES_KEY).then(({ value, stale }) => {
  const hasSyncedSites = Boolean(value) && typeof value === "object";
  const seedsSync = stale || (!hasSyncedSites && pinned.sites.length > 0);

  if (seedsSync) {
    sitesWriter.write();
    sitesWriter.flush();
  } else if (hasSyncedSites && applyExternalSites(value)) {
    saveLocal(PINNED_SITES_KEY, pinned);
  }
});

void updateLanguage();

async function updateLanguage(updateAppearance = false) {
  const selection = resolveLanguage(preferences.language, navigator.languages);
  activeLocale = selection.locale;

  applyPreferences(updateAppearance);

  const result = await translator.select(selection.language);

  if (result.stale) {
    return;
  }

  document.documentElement.lang = result.failed ? "en" : selection.locale;
  translator.apply(document);

  if (result.failed) {
    notify(translator.text("languageError"));
  }
}

window.addEventListener("languagechange", () => {
  if (preferences.language === "auto") {
    void updateLanguage();
  }
});

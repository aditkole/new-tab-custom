// The apps menu in the page's corner: Google's apps, then the sites of one bookmarks folder,
// picked in the menu itself. Nothing is drawn or read until the menu first opens, and the
// folder is read again each time it does.
import { bookmarkFolders, folderSites, readBookmarks } from "./bookmarks.js";
import { loadFavicon } from "./site-favicons.js";
import { createAddButton, createRemoveButton, siteLetter, siteTone } from "./site-tiles.js";

const SVG = "http://www.w3.org/2000/svg";
// Matches the .site-favicon width in style.css.
const ICON_SIZE = 24;
// Sets a folder's name in from its parent's in the picker.
const INDENT = "   ";
// The sheet of paper that Docs, Sheets and Slides share.
const PAGE = "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M14 3v5h5";

// Each app's glyph is this project's own line drawing, one path on a 24px grid, in a color
// that tells it apart. They are not Google's logos.
export const googleApps = [
  {
    name: "Gmail",
    url: "https://mail.google.com/",
    color: "#ea4335",
    glyph:
      "M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z M3.6 7.2 12 13.2l8.4-6",
  },
  {
    name: "Calendar",
    url: "https://calendar.google.com/",
    color: "#4285f4",
    glyph:
      "M5.5 5h13a2 2 0 0 1 2 2v11.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M3.5 10h17 M8 3v4 M16 3v4",
  },
  {
    name: "Drive",
    url: "https://drive.google.com/",
    color: "#34a853",
    glyph: "M8.7 4h6.6l6.2 10.8-3.3 5.7H5.8l-3.3-5.7z M12 9.6l3.1 5.3H8.9z",
  },
  {
    name: "Meet",
    url: "https://meet.google.com/",
    color: "#00a693",
    glyph:
      "M5 6.5h8.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M15.5 10.6 21 7.5v9l-5.5-3.1",
  },
  {
    name: "Docs",
    url: "https://docs.google.com/document/",
    color: "#4285f4",
    glyph: `${PAGE} M8.5 12.5h7 M8.5 16h7`,
  },
  {
    name: "Sheets",
    url: "https://docs.google.com/spreadsheets/",
    color: "#34a853",
    glyph: `${PAGE} M8.5 11.5h7v6h-7z M8.5 14.5h7 M12 11.5v6`,
  },
  {
    name: "Slides",
    url: "https://docs.google.com/presentation/",
    color: "#f9ab00",
    glyph: `${PAGE} M8.5 12h7v5h-7z`,
  },
  {
    name: "Photos",
    url: "https://photos.google.com/",
    color: "#f4511e",
    glyph:
      "M5.5 4.5h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2z M3.8 17.2 9 12.5l3.8 3.4 2.9-2.4 4.6 4 M14.5 9.2a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0",
  },
  {
    name: "YouTube",
    url: "https://www.youtube.com/",
    color: "#ff3b30",
    glyph:
      "M6.5 6h11a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-11a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4z M10.2 9.3v5.4l4.6-2.7z",
  },
  {
    name: "Maps",
    url: "https://www.google.com/maps",
    color: "#34a853",
    glyph:
      "M12 21c3.2-3.4 6.5-7 6.5-11a6.5 6.5 0 0 0-13 0c0 4 3.3 7.6 6.5 11z M9.7 10a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0",
  },
  {
    name: "Keep",
    url: "https://keep.google.com/",
    color: "#f9ab00",
    glyph:
      "M12 3.5a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3.5z M10 20h4",
  },
  {
    name: "Translate",
    url: "https://translate.google.com/",
    color: "#4285f4",
    glyph:
      "M3.5 6.5h9 M8 4.5v2 M10.6 6.5c-.7 3.4-3 6.3-6.6 7.9 M5.6 9.8c1 1.9 2.7 3.4 4.9 4.3 M12.5 20l4-9.5 4 9.5 M13.9 16.8h5.2",
  },
];

function createGlyph(app) {
  const svg = document.createElementNS(SVG, "svg");
  const path = document.createElementNS(SVG, "path");

  svg.setAttribute("viewBox", "0 0 24 24");
  path.setAttribute("d", app.glyph);
  svg.append(path);

  return svg;
}

// A real link, so plain, modified, and middle clicks open it the way the browser does.
function createTile(name, url, icon) {
  const link = document.createElement("a");
  const title = document.createElement("span");

  link.className = "app";
  link.href = url;
  link.rel = "noreferrer";
  icon.setAttribute("aria-hidden", "true");
  title.className = "app-title";
  title.textContent = name;
  link.append(icon, title);

  return link;
}

function createAppEntry(app) {
  const entry = document.createElement("li");
  const icon = document.createElement("span");

  icon.className = "app-icon";
  icon.style.color = app.color;
  icon.append(createGlyph(app));
  entry.append(createTile(app.name, app.url, icon));

  return entry;
}

// A bookmark starts as a letter tile, like a shortcut does, and takes the browser's cached
// favicon when icons are shown.
function createSiteEntry(site, showsIcons) {
  const entry = document.createElement("li");
  const icon = document.createElement("span");
  const tone = siteTone(site.url);

  icon.className = "app-icon site-icon";
  icon.textContent = siteLetter(site.title);
  icon.style.setProperty("--tone", tone.light);
  icon.style.setProperty("--tone-text", tone.lightText);
  icon.style.setProperty("--tone-dark", tone.dark);
  icon.style.setProperty("--tone-dark-text", tone.darkText);

  entry.dataset.bookmark = site.id;
  entry.append(createTile(site.title, site.url, icon), createRemoveButton(site));

  if (showsIcons) {
    void loadFavicon(new URL(site.url).origin, ICON_SIZE, "site-favicon").then((image) => {
      if (image) {
        icon.className = "app-icon has-favicon";
        icon.replaceChildren(image);
      }
    });
  }

  return entry;
}

function createAddEntry() {
  const entry = document.createElement("li");

  entry.append(createAddButton("app", "app-icon"));

  return entry;
}

// onAdd(folder) and onRemove(entry) are called for the folder's plus and for a site's remove
// button; translate puts the page's language on what the menu draws.
export function createApps({
  menu,
  getFolder,
  onFolderChange,
  onAdd,
  onRemove,
  showsIcons,
  translate,
}) {
  const find = (id) => menu.querySelector(`#${id}`);
  const apps = find("google-apps");
  const section = find("apps-folder");
  const sites = find("apps-folder-sites");
  const source = find("apps-source");
  const choice = find("apps-folder-choice");
  let reads = 0;

  function showChoices(tree) {
    const none = new Option("None", "");

    none.dataset.i18n = "none";
    choice.replaceChildren(
      none,
      ...bookmarkFolders(tree).map(
        (folder) => new Option(INDENT.repeat(folder.depth) + folder.title, folder.id),
      ),
    );
    choice.value = getFolder();

    // A folder that has since been deleted is no longer among the choices.
    if (choice.selectedIndex === -1) {
      choice.value = "";
    }
  }

  function showFolder(folder) {
    section.hidden = !folder;

    if (!folder) {
      sites.replaceChildren();

      return;
    }

    find("apps-folder-title").textContent = folder.title;
    sites.replaceChildren(
      ...folder.sites.map((site) => createSiteEntry(site, showsIcons())),
      createAddEntry(),
    );
  }

  // Bookmarks are read only where the browser lets this page read them; elsewhere the menu
  // is Google's apps alone.
  async function refresh() {
    const read = ++reads;
    const tree = await readBookmarks();

    // A later read, such as after another folder was picked, shows its own result.
    if (read !== reads) {
      return;
    }

    source.hidden = !tree;

    if (tree) {
      showChoices(tree);
    }

    showFolder(tree ? folderSites(tree, getFolder()) : null);
    translate(menu);
  }

  menu.addEventListener("toggle", (event) => {
    if (event.newState !== "open") {
      return;
    }

    if (apps.childElementCount === 0) {
      apps.replaceChildren(...googleApps.map(createAppEntry));
    }

    void refresh();
  });

  choice.addEventListener("change", () => {
    onFolderChange(choice.value);
    void refresh();
  });

  sites.addEventListener("click", (event) => {
    const remove = event.target.closest(".remove-site");

    if (event.target.closest(".add-site")) {
      onAdd(getFolder());
    } else if (remove) {
      onRemove(remove.closest("li"));
    }
  });

  return {
    open() {
      if (!menu.matches(":popover-open")) {
        menu.showPopover();
      }
    },

    // Shows the folder as it is now, while the menu is open.
    refresh() {
      if (menu.matches(":popover-open")) {
        void refresh();
      }
    },
  };
}

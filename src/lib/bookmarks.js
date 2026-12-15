// Reads the browser's bookmarks bar so its sites can join the pinned sites. The browser shows
// its own bar only on its built-in new tab page, never on an extension's. Bookmarks are read
// while they are shown and never stored. A shortcut added or removed on the page while
// bookmarks are shown is added to or deleted from the browser's bookmarks.
import { siteTitle, siteUrl } from "./model.js";
import { loadFavicon } from "./site-favicons.js";

// Icons come from the favicon cache, so one prompt covers the bookmarks and their icons.
const PERMISSIONS = { permissions: ["bookmarks", "favicon"] };
const ACCESS = { permissions: ["bookmarks"] };
// Chromium's id for the bookmarks bar, for versions that do not report a folder type.
const BAR_ID = "1";
const BAR_TYPE = "bookmarks-bar";
// Matches the .bookmark-icon width in style.css.
const ICON_SIZE = 16;
const CHANGE_EVENTS = [
  "onCreated",
  "onRemoved",
  "onChanged",
  "onMoved",
  "onChildrenReordered",
  "onImportEnded",
];

const isFolder = (node) => node.url === undefined;

export function bookmarksSupported() {
  return typeof chrome !== "undefined" && typeof chrome.permissions?.request === "function";
}

// Calls one chrome.permissions method; false when it is unavailable or refused.
async function permission(method, permissions) {
  if (!bookmarksSupported()) {
    return false;
  }

  try {
    return await chrome.permissions[method](permissions);
  } catch {
    return false;
  }
}

// Call directly from a user action so the browser can show its permission prompt.
export function requestBookmarks() {
  return permission("request", PERMISSIONS);
}

export function hasBookmarks() {
  return permission("contains", ACCESS);
}

export function onBookmarksRevoked(listener) {
  if (!bookmarksSupported()) {
    return;
  }

  chrome.permissions.onRemoved?.addListener(({ permissions = [] }) => {
    if (permissions.includes("bookmarks")) {
      listener();
    }
  });
}

// Every bookmarks bar in the tree chrome.bookmarks.getTree() returns.
export function barFolders(tree) {
  const folders = tree?.[0]?.children ?? [];
  const typed = folders.filter((folder) => folder.folderType === BAR_TYPE);

  return typed.length > 0 ? typed : folders.filter((folder) => folder.id === BAR_ID);
}

// The entries of every bookmarks bar in the tree.
export function barNodes(tree) {
  return barFolders(tree).flatMap((bar) => bar.children ?? []);
}

// What joins the pinned sites: website links, and folders that hold at least one of them.
// Bookmarklets and browser pages are left out, since this page cannot open them. An unnamed
// bookmark takes its site's hostname, like a pinned site. A link keeps its bookmark's id, which
// removing it needs.
export function barItems(nodes = []) {
  const items = [];

  for (const node of nodes) {
    if (isFolder(node)) {
      const children = barItems(node.children);

      if (children.length > 0) {
        items.push({ title: node.title ?? "", children });
      }

      continue;
    }

    const url = siteUrl(node.url);

    if (url) {
      items.push({ id: node.id, url, title: siteTitle(node.title, url) });
    }
  }

  return items;
}

// Every folder in the tree, outermost first, with how deep it lies. The tree's root has no name
// and is left out.
export function bookmarkFolders(tree) {
  const folders = [];

  function visit(nodes = [], depth = 0) {
    for (const node of nodes) {
      if (isFolder(node)) {
        folders.push({ id: node.id, title: node.title ?? "", depth });
        visit(node.children, depth + 1);
      }
    }
  }

  visit(tree?.[0]?.children);

  return folders;
}

function findFolder(nodes = [], id) {
  for (const node of nodes) {
    if (!isFolder(node)) {
      continue;
    }

    const found = node.id === id ? node : findFolder(node.children, id);

    if (found) {
      return found;
    }
  }

  return null;
}

// A folder's name and the website links directly inside it, or null when the tree has no folder
// with this id.
export function folderSites(tree, id) {
  const folder = id ? findFolder(tree?.[0]?.children, id) : null;

  if (!folder) {
    return null;
  }

  return { title: folder.title ?? "", sites: barItems(folder.children).filter((item) => item.url) };
}

// The whole bookmarks tree, or null where bookmarks cannot be read.
export async function readBookmarks() {
  if (!(await hasBookmarks())) {
    return null;
  }

  try {
    return await chrome.bookmarks.getTree();
  } catch {
    return null;
  }
}

// Adds a bookmark to a folder of the browser's bookmarks, at its end unless a place is given.
// Resolves to the new bookmark, or to null when the browser refuses.
export async function addBookmark(parentId, site, index) {
  const place = index === undefined ? {} : { index };

  try {
    return await chrome.bookmarks.create({ parentId, ...place, title: site.title, url: site.url });
  } catch {
    return null;
  }
}

// Deletes a bookmark from the browser. Resolves to what it was, so it can be put back, or to
// null when the browser refuses.
export async function removeBookmark(id) {
  try {
    const [bookmark] = await chrome.bookmarks.get(id);

    await chrome.bookmarks.remove(id);

    return bookmark;
  } catch {
    return null;
  }
}

// A row of a folder's menu. Real links, so modified and middle clicks work as in the browser.
function createLink(item) {
  const link = document.createElement("a");
  const title = document.createElement("span");

  link.className = "bookmark";
  link.href = item.url;
  link.rel = "noreferrer";
  link.dataset.origin = new URL(item.url).origin;

  title.className = "bookmark-title";
  title.textContent = item.title;
  link.append(title);

  return link;
}

// Icons load for the links of one list at a time, so folders cost nothing until they open.
function showIcons(list) {
  for (const link of list.querySelectorAll(":scope > li > a")) {
    void loadFavicon(link.dataset.origin, ICON_SIZE, "bookmark-icon").then((image) => {
      if (!image) {
        return;
      }

      link.classList.add("has-icon");
      link.prepend(image);
    });
  }
}

export function createBookmarks(onChange, showsIcons) {
  let reading = false;
  let items = [];
  let barId;
  let folders = 0;

  function whenOpened(element, list) {
    element.addEventListener(
      "toggle",
      () => {
        if (showsIcons()) {
          showIcons(list);
        }
      },
      { once: true },
    );
  }

  // A folder inside a menu expands in place.
  function createSubfolder(item) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const list = createList(item.children);

    summary.className = "bookmark bookmark-folder";
    summary.textContent = item.title;
    details.append(summary, list);
    whenOpened(details, list);

    return details;
  }

  function createList(entries) {
    const list = document.createElement("ul");

    for (const item of entries) {
      const entry = document.createElement("li");

      entry.append(item.children ? createSubfolder(item) : createLink(item));
      list.append(entry);
    }

    return list;
  }

  async function read() {
    const tree = await chrome.bookmarks.getTree();

    // Reading may have been stopped while the bookmarks were fetched.
    if (!reading) {
      return;
    }

    items = barItems(barNodes(tree));
    barId = barFolders(tree)[0]?.id;
    onChange();
  }

  // Without bookmarks to read, such as before the permission reaches this page, none are shown.
  function update() {
    read().catch(() => {});
  }

  function listen(method) {
    for (const event of CHANGE_EVENTS) {
      chrome.bookmarks?.[event]?.[method](update);
    }
  }

  return {
    items: () => items,

    // The folder a new shortcut is bookmarked in; undefined until the bar has been read.
    barId: () => barId,

    // A folder's tile for the pinned sites row, and the menu it opens. The browser dismisses the
    // menu on Escape or a click elsewhere.
    createFolder(item) {
      const button = document.createElement("button");
      const icon = document.createElement("span");
      const title = document.createElement("span");
      const menu = document.createElement("div");
      const list = createList(item.children);
      const anchor = `--bookmark-folder-${folders++}`;

      button.type = "button";
      button.className = "pinned-site";
      button.popoverTargetElement = menu;
      button.style.setProperty("anchor-name", anchor);

      // A folder's glyph rests on the same surface as a favicon.
      icon.className = "site-icon has-favicon is-folder";
      icon.setAttribute("aria-hidden", "true");
      title.className = "pinned-title";
      title.textContent = item.title;
      button.append(icon, title);

      menu.popover = "auto";
      menu.className = "bookmark-menu";
      menu.style.setProperty("position-anchor", anchor);
      menu.append(list);
      whenOpened(menu, list);

      return [button, menu];
    },

    // Reads the bar now and again whenever a bookmark changes; onChange follows each read.
    start() {
      if (reading) {
        return;
      }

      reading = true;
      listen("addListener");
      update();
    },

    stop() {
      if (reading) {
        listen("removeListener");
      }

      reading = false;
      items = [];
      barId = undefined;
    },
  };
}

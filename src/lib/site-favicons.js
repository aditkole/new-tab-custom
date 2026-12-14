import { cachedServiceIconUrl, markIconTone } from "./service-icons.js";
import { createTouchIcons } from "./touch-icons.js";

// Matches the .site-favicon width in style.css.
const FAVICON_SIZE = 24;
const ICON_CLASS = "site-favicon";

let touchIcons;

// A decoded image of the browser's cached favicon for a site, or null when it has none.
export async function loadFavicon(origin, size, className) {
  const source = await cachedServiceIconUrl(origin, globalThis.devicePixelRatio || 1, size);

  if (!source) {
    return null;
  }

  const image = new Image();
  image.alt = "";
  image.className = className;
  image.src = source;

  try {
    await image.decode();
  } catch {
    return null;
  }

  markIconTone(image);

  return image;
}

function setIcon(icon, image) {
  if (!image) {
    return;
  }

  icon.classList.add("has-favicon");
  icon.replaceChildren(image);
}

// Shows a site's large icon when it has one, and the cached favicon otherwise. A site not asked
// yet shows its favicon while its large icon loads.
async function showLargeIcon(icon) {
  const origin = icon.dataset.origin;
  const screenPixels = Math.ceil(FAVICON_SIZE * (globalThis.devicePixelRatio || 1));

  touchIcons ??= createTouchIcons();

  const known = await touchIcons.known(origin);
  const loading = known === false ? null : touchIcons.load(origin, screenPixels, ICON_CLASS);

  // A site known to have a large icon skips the favicon, so its tile does not change twice.
  if (known !== true) {
    setIcon(icon, await loadFavicon(origin, FAVICON_SIZE, ICON_CLASS));
  }

  const large = await loading;

  if (large) {
    setIcon(icon, large);
  } else if (known === true) {
    setIcon(icon, await loadFavicon(origin, FAVICON_SIZE, ICON_CLASS));
  }
}

// Swaps letter tiles for site icons: the browser's cached favicons, or with usesLargeIcons the
// sites' own large icons where they have them. Sites without either keep their letter.
export function showSiteFavicons(root, usesLargeIcons = false) {
  const icons = [...root.querySelectorAll(".site-icon[data-origin]:not(.has-favicon)")];

  return Promise.all(
    icons.map(async (icon) => {
      if (usesLargeIcons) {
        await showLargeIcon(icon);
      } else {
        setIcon(icon, await loadFavicon(icon.dataset.origin, FAVICON_SIZE, ICON_CLASS));
      }
    }),
  );
}

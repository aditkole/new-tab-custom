// A site's own large icon, the one it offers for phone home screens. The browser's favicon
// cache holds at most 32 pixels, which a pinned site's tile stretches on dense screens. Getting
// this icon is a request to the site itself, so it is made only when the user turns it on.
const ICON_PATH = "/apple-touch-icon.png";
// Whether each site had a large icon, kept in memory until the browser closes. A site without
// one is asked once per browser session, not on every new tab.
const ANSWERS_KEY = "touchIcons";

export function createTouchIcons(storage = globalThis.chrome?.storage?.session) {
  let answers;

  function readAnswers() {
    answers ??= Promise.resolve(storage?.get(ANSWERS_KEY)).then(
      (stored) => stored?.[ANSWERS_KEY] ?? {},
      () => ({}),
    );

    return answers;
  }

  async function remember(origin, found) {
    const known = await readAnswers();

    if (known[origin] === found) {
      return;
    }

    known[origin] = found;

    try {
      await storage?.set({ [ANSWERS_KEY]: known });
    } catch {
      // Without session storage, this page still remembers.
    }
  }

  return {
    // True or false once a site was asked this browser session; undefined before that.
    async known(origin) {
      const known = await readAnswers();

      return known[origin];
    },

    // A decoded image of the site's large icon, or null when it has no square one of at least
    // minimumSize pixels.
    async load(origin, minimumSize, className) {
      if (!origin.startsWith("https://")) {
        return null;
      }

      const image = new Image();
      let found = false;

      image.alt = "";
      image.className = className;
      image.referrerPolicy = "no-referrer";
      image.src = origin + ICON_PATH;

      try {
        await image.decode();
        found = image.naturalWidth >= minimumSize && image.naturalWidth === image.naturalHeight;
      } catch {
        // The site has no icon at this address, or could not be reached.
      }

      // A failure while offline says nothing about the site.
      if (found || globalThis.navigator?.onLine !== false) {
        await remember(origin, found);
      }

      return found ? image : null;
    },
  };
}

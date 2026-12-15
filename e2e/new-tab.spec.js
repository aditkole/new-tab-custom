import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const PREFERENCES_KEY = "helium-tab";

// Keep navigations local: answer every remote request with an empty page.
test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>remote</title>" }),
  );
});

async function savePreferences(page, preferences) {
  await page.goto("/");
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
    [PREFERENCES_KEY, preferences],
  );
}

// A slow chrome.storage.sync for a page or a whole context. Each read takes its snapshot when it
// starts, like the real API, and answers once the page calls releaseSyncReads(). Writes over the
// per-item quota are rejected, and so is every write while window.failSyncWrites is set. The
// page's onChanged listeners are kept so a test can deliver another device's change.
async function delaySyncReads(target, synced) {
  await target.addInitScript((initial) => {
    const { promise, resolve } = Promise.withResolvers();

    window.syncData = structuredClone(initial);
    window.syncListeners = [];
    window.releaseSyncReads = resolve;
    window.chrome ??= {};
    window.chrome.storage = {
      sync: {
        async get(key) {
          const value = structuredClone(window.syncData[key]);
          await promise;

          return { [key]: value };
        },

        async set(value) {
          for (const [key, item] of Object.entries(value)) {
            const bytes = new TextEncoder().encode(key + JSON.stringify(item)).length;

            if (window.failSyncWrites || bytes > 8192) {
              throw new Error("QUOTA_BYTES_PER_ITEM quota exceeded");
            }
          }

          Object.assign(window.syncData, structuredClone(value));
        },
      },
      onChanged: {
        addListener(listener) {
          window.syncListeners.push(listener);
        },
      },
    };
  }, synced);
}

// Stores a change from another device and reports it the way chrome.storage.onChanged does.
async function sendSyncChange(page, key, value) {
  await page.evaluate(
    ([changedKey, newValue]) => {
      window.syncData[changedKey] = newValue;

      for (const listener of window.syncListeners) {
        listener({ [changedKey]: { newValue } }, "sync");
      }
    },
    [key, value],
  );
}

// Answers the held reads and waits until the page has handled them.
async function releaseSyncReads(page) {
  await page.evaluate(async () => {
    window.releaseSyncReads();
    await new Promise((resolve) => setTimeout(resolve));
  });
}

test("loads without errors or remote requests", async ({ page }) => {
  const errors = [];
  const remote = [];

  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1")) {
      remote.push(request.url());
    }
  });

  await page.goto("/");

  await expect(page.locator("#clock")).not.toBeEmpty();
  await expect(page.locator("#date")).not.toBeEmpty();
  expect(errors).toEqual([]);
  expect(remote).toEqual([]);
});

for (const [name, colorScheme, preferences, background] of [
  ["light device", "light", {}, "rgb(255, 255, 255)"],
  ["dark device", "dark", {}, "rgb(39, 41, 41)"],
  ["forced dark", "light", { theme: "dark" }, "rgb(39, 41, 41)"],
  ["forced light", "dark", { theme: "light" }, "rgb(255, 255, 255)"],
  ["Blended dark", "dark", { background: "blend" }, "rgb(30, 32, 32)"],
]) {
  test(`paints the ${name} background`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await savePreferences(page, preferences);

    await page.reload();

    const color = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(color).toBe(background);
  });
}

test("chooses a local wallpaper, paints it without app.js, and removes it across tabs", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(219, 228, 255)");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("radio", { name: "Personal photo" }).click();
  await (await chooser).setFiles("src/assets/extension-icon-256.png");
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);
  await expect(page.getByRole("radio", { name: "Personal photo" })).toBeChecked();
  await expect(page.locator("#color-row")).toBeHidden();

  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(page.locator("html")).toHaveCSS("background-image", "none");
  await expect(page.locator("#color-row")).toBeVisible();
  await page.getByRole("radio", { name: "Personal photo" }).check();
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  await page.reload();
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);
  const displayedBytes = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);
    const response = await fetch(url);

    return Array.from(new Uint8Array(await response.arrayBuffer()));
  });
  expect(Buffer.from(displayedBytes)).toEqual(await readFile("src/assets/extension-icon-256.png"));
  await page.getByRole("button", { name: "Customize" }).click();

  const second = await context.newPage();
  await second.route("**/assets/app.js", (route) => route.abort());
  await second.goto("/");
  await expect(second.locator("html")).toHaveCSS("background-image", /data:image\/webp;base64,/);

  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator("html")).toHaveCSS("background-image", "none");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(219, 228, 255)");
  await second.unroute("**/assets/app.js");
  await second.reload();
  await expect(second.locator("html")).toHaveCSS("background-image", "none");

  await page.getByRole("radio", { name: "Shimmer", exact: true }).check();
  await page.locator("#wallpaper").setInputFiles("src/assets/extension-icon-256.png");
  await expect(second.locator("html")).toHaveCSS("background-image", /blob:/);
  await expect(second.locator("body")).toHaveCSS("content", "none", { pseudo: "before" });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(second.locator("html")).toHaveCSS("background-image", "none");
  await expect(second.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
  await second.emulateMedia({ reducedMotion: "reduce" });
  await expect(second.locator("#shimmer")).toHaveCount(0);
  await expect(second.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
});

test("a photo larger than the screen is stored at screen size, sharp, and transparent", async ({
  page,
}) => {
  await page.goto("/");
  const screenSide = await page.evaluate(
    () => Math.max(screen.width, screen.height) * devicePixelRatio,
  );
  // A portrait photo whose shorter side is twice the screen's longer side: opaque blue on the
  // left, transparent on the right.
  const largePhoto = await page.evaluate(async (side) => {
    const canvas = new OffscreenCanvas(side * 2, side * 3);
    const context = canvas.getContext("2d");
    context.fillStyle = "#3366cc";
    context.fillRect(0, 0, side, side * 3);
    const blob = await canvas.convertToBlob({ type: "image/png" });

    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, screenSide);

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#wallpaper").setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.from(largePhoto),
  });
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  const stored = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const middle = Math.round(bitmap.height / 2);
    const block = context.getImageData(bitmap.width / 4 - 16, middle - 16, 32, 32).data;
    const opaque = [0, 0, 0, 0];

    for (let i = 0; i < block.length; i++) {
      opaque[i % 4] += block[i] / (block.length / 4);
    }

    return {
      width: bitmap.width,
      height: bitmap.height,
      opaque: opaque.map(Math.round),
      transparent: context.getImageData((bitmap.width * 3) / 4, middle, 1, 1).data[3],
    };
  });

  expect(stored).toMatchObject({ width: screenSide, height: screenSide * 1.5, transparent: 0 });

  // Helium adds anti-fingerprinting noise to canvas reads, which can move even an average by
  // a level or two, so this checks the colors survive rather than exact pixels.
  for (const [channel, expected] of [51, 102, 204, 255].entries()) {
    expect(Math.abs(stored.opaque[channel] - expected)).toBeLessThanOrEqual(2);
  }

  // Half see-through, so black or white text depends on the appearance: keep the theme's.
  await expect(page.locator("html")).not.toHaveAttribute("data-photo-ink");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(39, 41, 41)");
});

test("an AVIF photo that fits the screen keeps its original bytes", async ({ page }) => {
  // 16×16 #3366cc, lossless, from avifenc.
  const avif = Buffer.from(
    "AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAA" +
      "AAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAIgAAAChpaW5mAAAAAAABAAAA" +
      "GmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAQcGl4aQAA" +
      "AAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEAAgAAgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAKm1kYXQS" +
      "AAoIOAz/2EBAgCQyFBAAAAAUub0fBgMGAnaoXQuqtn1w",
    "base64",
  );

  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#wallpaper").setInputFiles({
    name: "photo.avif",
    mimeType: "image/avif",
    buffer: avif,
  });
  await expect(page.locator("html")).toHaveCSS("background-image", /blob:/);

  const displayedBytes = await page.evaluate(async () => {
    const url = document.documentElement.style.backgroundImage.slice(5, -2);

    return Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer()));
  });
  expect(Buffer.from(displayedBytes)).toEqual(avif);
  await expect(page.locator("html")).toHaveAttribute("data-photo-ink", "light");
});

test("Shimmer keeps its static bands if WebGL is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    window.shimmerAttempts = 0;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type === "webgl2") {
        window.shimmerAttempts++;

        return null;
      }

      return getContext.call(this, type, options);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Shimmer" }).check();
  await expect.poll(() => page.evaluate(() => window.shimmerAttempts)).toBe(1);
  await expect(page.locator("html")).not.toHaveAttribute("data-shimmer-intro");
  await expect(page.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });

  await page.getByRole("radio", { name: "Dark", exact: true }).check();
  await expect(page.locator("body")).toHaveCSS("background-image", /linear-gradient/, {
    pseudo: "before",
  });
  await expect(page.locator("#shimmer")).toHaveCount(0);
  expect(await page.evaluate(() => window.shimmerAttempts)).toBe(1);
});

test("the first solid color follows the appearance and the chosen color survives switching modes", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  const swatch = page.getByLabel("Background color");

  await expect(page.locator(".solid-sample")).toHaveCSS("background-color", "rgb(36, 44, 72)");
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(swatch).toHaveValue("#242c48");
  await swatch.fill("#777777");
  await expect(page.locator("#date")).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(page.locator("#search-form")).toHaveCSS("background-color", "rgb(235, 235, 235)");
  await expect(page.locator("footer")).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(page.getByRole("dialog")).toHaveCSS("background-color", "rgb(36, 38, 38)");

  await page.getByRole("radio", { name: "Shimmer", exact: true }).check();
  await expect(swatch).toBeHidden();
  await expect(page.getByLabel("Dark background")).toBeHidden();
  await page.getByRole("radio", { name: "Solid color", exact: true }).check();
  await expect(swatch).toHaveValue("#777777");
});

test("Customize requests its stylesheet on demand and waits for it before opening", async ({
  page,
}) => {
  const stylesheet = "**/settings/panel.css";
  const requests = [];
  await page.route(stylesheet, (route) => requests.push(route));
  await page.goto("/");
  expect(requests).toHaveLength(0);

  const customize = page.getByRole("button", { name: "Customize" });
  await customize.click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await requests[0].abort();
  await expect(customize).not.toHaveAttribute("aria-busy");

  await customize.click();
  await expect.poll(() => requests.length).toBe(2);
  await requests[1].continue();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await customize.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(requests).toHaveLength(2);
});

test("settings changes apply at once and persist", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#clock-settings > summary").click();
  await page.getByRole("switch", { name: "Show clock" }).uncheck();

  await expect(page.locator("h1")).toBeHidden();
  await expect(page.getByLabel("Time format")).toBeDisabled();

  await page.keyboard.press("Escape");
  await page.reload();

  await expect(page.locator("h1")).toBeHidden();
  await expect(page.locator("#date")).toBeVisible();
});

test("reduced motion fades Customize in place instead of sliding it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  const dialog = page.getByRole("dialog");

  await expect(dialog).toHaveCSS("opacity", "1");
  await expect(dialog).toHaveCSS("transform", "none");
});

test("the dark background setting appears only with a dark appearance", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(page.getByLabel("Dark background")).toBeHidden();

  await page.getByRole("radio", { name: "Match device", exact: true }).check();

  await expect(page.getByLabel("Dark background")).toBeVisible();
});

test("Customize closes on a backdrop click but not after a dragged selection", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#font-settings > summary").click();
  await page.getByLabel("UI", { exact: true }).selectOption("custom");
  const field = page.getByLabel("UI font family");
  await field.fill("JetBrains Mono");

  // Measure the field only after the panel finishes sliding in, with the field in its middle.
  await dialog.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  await field.evaluate((element) => element.scrollIntoView({ block: "center" }));

  const box = await field.boundingBox();
  const backdrop = { x: 100, y: box.y + box.height / 2 };

  // Select the name by dragging from inside the field and releasing over the backdrop.
  await page.mouse.move(box.x + box.width - 10, backdrop.y);
  await page.mouse.down();
  await page.mouse.move(backdrop.x, backdrop.y, { steps: 8 });
  await page.mouse.up();

  // A closing panel stays visible while it fades out, so check that it is still open.
  await expect(dialog).toHaveAttribute("open");

  await page.mouse.click(backdrop.x, backdrop.y);

  await expect(dialog).not.toHaveAttribute("open");
});

test("changes from another tab apply while Customize is open and are not reverted", async ({
  context,
}) => {
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  await first.getByRole("button", { name: "Customize" }).click();
  await first.locator("#clock-settings > summary").click();
  await second.getByRole("button", { name: "Customize" }).click();
  await second.getByRole("radio", { name: "Dark", exact: true }).check();
  await second.keyboard.press("Escape");

  // The open panel shows the other tab's change instead of keeping a stale copy.
  await expect(first.getByRole("radio", { name: "Dark", exact: true })).toBeChecked();

  await first.getByRole("switch", { name: "Display seconds" }).check();

  // The second tab picks up that later change and keeps its own appearance.
  await expect(second.locator("#clock")).toHaveText(/\d:\d\d:\d\d/);
  await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");

  const saved = await second.evaluate(() => JSON.parse(localStorage.getItem("helium-tab")));

  expect(saved).toMatchObject({ theme: "dark", showSeconds: true });
});

const OLDER_SYNCED_PREFERENCES = {
  [PREFERENCES_KEY]: { theme: "dark", changedAt: 1, changedBy: "another-device" },
};

test("a late startup sync read does not revert a change made meanwhile", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByRole("radio", { name: "Light", exact: true })).toBeChecked();

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read does not revert another tab's newer change", async ({ context }) => {
  await delaySyncReads(context, OLDER_SYNCED_PREFERENCES);
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  await second.getByRole("button", { name: "Customize" }).click();
  await second.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(first.locator("html")).toHaveAttribute("data-theme", "light");

  await releaseSyncReads(first);

  await expect(first.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await first.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await first.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read does not revert another device's newer change", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await page.goto("/");

  await sendSyncChange(page, PREFERENCES_KEY, {
    theme: "light",
    changedAt: 2,
    changedBy: "another-device",
  });

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("a late startup sync read loses to a sync event that confirms the current value", async ({
  page,
}) => {
  const current = { theme: "light", changedAt: 2, changedBy: "another-device" };

  await delaySyncReads(page, OLDER_SYNCED_PREFERENCES);
  await savePreferences(page, current);
  await page.reload();

  // Sync now holds what this tab already shows, which is newer than the pending snapshot.
  await sendSyncChange(page, PREFERENCES_KEY, current);
  await releaseSyncReads(page);

  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );
  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(saved.theme).toBe("light");
  expect(synced.theme).toBe("light");
});

test("switches the interface language", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByLabel("Language").selectOption("de");

  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await expect(page.locator("#search")).toHaveAttribute("placeholder", /[Ss]uche/);
});

test("a saved language is on the page from its first paint", async ({ page }) => {
  // Record the text each frame is about to paint, from the first frame the page has any.
  await page.addInitScript(() => {
    window.paintedText = [];

    function record() {
      const hint = document.querySelector(".keyboard-hint [data-i18n]");
      const search = document.getElementById("search");

      if (hint && search) {
        window.paintedText.push(`${hint.textContent} | ${search.placeholder}`);
      }

      if (window.paintedText.length < 5) {
        requestAnimationFrame(record);
      }
    }

    requestAnimationFrame(record);
  });

  await savePreferences(page, { language: "de" });
  await page.reload();
  await page.waitForFunction(() => window.paintedText.length >= 5);

  const frames = await page.evaluate(() => window.paintedText);

  expect(new Set(frames)).toEqual(new Set(["zum Suchen | Suchen oder URL eingeben"]));
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
});

test("slash focuses search and Escape leaves it", async ({ page }) => {
  await page.goto("/");

  await page.locator("body").press("/");
  await expect(page.locator("#search")).toBeFocused();

  await page.locator("#search").press("Escape");
  await expect(page.locator("#search")).not.toBeFocused();
});

test("slash focuses search without typing itself", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.press("/");
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing on the page types into search", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
  await expect(page.locator("#search-service")).toBeHidden();

  // After Escape, more typing continues the query instead of replacing it.
  await page.keyboard.press("Escape");
  await page.keyboard.type("d");

  await expect(page.locator("#search")).toHaveValue("abcd");
});

test("typing into search updates the recognized bang service", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.type("!yt music");

  await expect(page.locator("#search")).toHaveValue("!yt music");
  await expect(page.locator("#search-service")).toHaveText("YouTube");
});

test("typing while a button has focus types into search", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).focus();
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing while a link has focus types into search", async ({ page }) => {
  await page.goto("/");

  // No link ships on the page yet, so add one the way pinned sites will.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "https://example.com/";
    link.textContent = "Example";
    document.querySelector("main").append(link);
  });

  await page.getByRole("link", { name: "Example" }).focus();
  await page.keyboard.type("abc");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("abc");
  await expect(page).toHaveURL("/");
});

test("a space keeps pressing a focused button", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.type("abc");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Customize" }).focus();
  await page.keyboard.press("Space");

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("#search")).toHaveValue("abc");
});

test("typing with Ctrl held does not reach search", async ({ page }) => {
  await page.goto("/");

  await page.keyboard.press("Control+b");

  await expect(page.locator("#search")).not.toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");
});

test("typing in Customize stays in Customize", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.type("abc");

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("#search")).toHaveValue("");
});

test("with typing to search off, only slash focuses search", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Type anywhere to search" }).uncheck();
  await page.keyboard.press("Escape");
  await page.reload();

  await page.keyboard.type("abc");

  await expect(page.locator("#search")).not.toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");

  await page.keyboard.press("/");

  await expect(page.locator("#search")).toBeFocused();
  await expect(page.locator("#search")).toHaveValue("");
});

test("names the recognized bang service before the query", async ({ page }) => {
  await page.goto("/");
  const search = page.locator("#search");
  const service = page.locator("#search-service");

  await search.fill("!yt quiet music");

  await expect(service).toBeVisible();
  await expect(service).toHaveText("YouTube");
  await expect(search).toHaveAccessibleDescription("YouTube");

  await search.fill("quiet music");

  await expect(service).toBeHidden();
  await expect(search).toHaveAccessibleDescription("");
});

for (const [input, destination] of [
  ["example.com", "https://example.com/"],
  ["localhost:9", "http://localhost:9/"],
  ["!yt quiet music", "https://www.youtube.com/results?search_query=quiet+music"],
  ["next.js", "https://duckduckgo.com/?q=next.js"],
]) {
  test(`submitting "${input}" opens ${destination}`, async ({ page }) => {
    await page.goto("/");

    await page.locator("#search").fill(input);
    const request = page.waitForRequest((request) => request.isNavigationRequest());
    await page.locator("#search").press("Enter");

    expect((await request).url()).toBe(destination);
  });
}

// Pages opened in new tabs or windows need the stub at the context level.
async function routeRemote(context) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>remote</title>" }),
  );
}

for (const [modifier, name] of [
  ["Control", "a new tab"],
  ["Meta", "a new tab"],
  ["Shift", "a new window"],
]) {
  test(`${modifier}+Enter opens the destination in ${name}`, async ({ page, context }) => {
    await routeRemote(context);
    await page.goto("/");

    await page.locator("#search").fill("!yt quiet music");
    const opened = context.waitForEvent("page");
    await page.locator("#search").press(`${modifier}+Enter`);

    const newPage = await opened;
    await newPage.waitForURL(/youtube/);

    expect(newPage.url()).toBe("https://www.youtube.com/results?search_query=quiet+music");
    await expect(page).toHaveURL("/");
  });
}

test("a modified click on the submit button opens a new tab", async ({ page, context }) => {
  await routeRemote(context);
  await page.goto("/");

  await page.locator("#search").fill("example.com");
  const opened = context.waitForEvent("page");
  await page.locator(".search-submit").click({ modifiers: ["ControlOrMeta"] });

  const newPage = await opened;
  await newPage.waitForURL("https://example.com/");

  await expect(page).toHaveURL("/");
});

test("a middle click on the submit button opens a new tab", async ({ page, context }) => {
  await routeRemote(context);
  await page.goto("/");

  await page.locator("#search").fill("example.com");
  const opened = context.waitForEvent("page");
  await page.locator(".search-submit").click({ button: "middle" });

  const newPage = await opened;
  await newPage.waitForURL("https://example.com/");

  await expect(page).toHaveURL("/");
});

const SITES_KEY = "helium-tab-sites";

// Pinned sites are off by default, so seeding turns them on unless told otherwise.
async function savePinnedSites(page, sites, preferences = { showPinnedSites: true }) {
  await savePreferences(page, preferences);
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify({ sites: value })),
    [SITES_KEY, sites],
  );
}

function pinnedLinks(page) {
  return page.getByRole("navigation", { name: "Shortcuts" }).getByRole("link");
}

test("without pinned sites the row holds only the plus that adds one", async ({ page }) => {
  await savePinnedSites(page, []);
  await page.reload();

  await expect(page.locator("#pinned-sites a")).toHaveCount(0);
  await expect(page.locator("#pinned-sites button")).toHaveCount(1);
  await expect(
    page.locator("#pinned-sites").getByRole("button", { name: "Add shortcut" }),
  ).toBeVisible();
});

test("pinned sites are off by default and keep their list while off", async ({ page }) => {
  // Note what bootstrap.js handed over before app.js takes it.
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      window.bootstrapSites ??= typeof window.__heliumTabSites;
    });
  });

  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }], {});
  await page.reload();

  await expect(page.locator("html")).toHaveAttribute("data-show-pinned-sites", "false");
  await expect(page.locator("#pinned-sites")).toBeHidden();
  await expect(page.locator("#pinned-sites a")).toHaveCount(0);
  expect(await page.evaluate(() => window.bootstrapSites)).toBe("undefined");

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  const toggle = page.getByRole("switch", { name: "Show shortcuts" });

  await expect(toggle).not.toBeChecked();
  await expect(page.getByLabel("Name for github.com")).toBeDisabled();
  await expect(
    page.locator("#settings").getByRole("button", { name: "Remove github.com" }),
  ).toBeDisabled();
  await expect(page.getByLabel("Site address")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add site" })).toBeDisabled();

  await toggle.check();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com"]);
  await expect(page.getByLabel("Site address")).toBeEnabled();
  await expect(
    page.locator("#settings").getByRole("button", { name: "Remove github.com" }),
  ).toBeEnabled();

  await toggle.uncheck();

  await expect(page.locator("#pinned-sites")).toBeHidden();

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);

  expect(saved.sites).toEqual([{ url: "https://github.com/", title: "github.com" }]);
});

test("pinned sites are on the page from its first paint without shifting it", async ({ page }) => {
  // Record the tiles and where the search field and row sit in each frame about to paint,
  // from the first frame that has the page.
  await page.addInitScript(() => {
    window.paintedSites = [];

    function record() {
      if (document.getElementById("search")) {
        const links = [...document.querySelectorAll("#pinned-sites a")];
        const searchTop = document.getElementById("search-form").getBoundingClientRect().top;
        const rowTop = document.getElementById("pinned-sites").getBoundingClientRect().top;

        window.paintedSites.push(
          `${links.map((link) => link.textContent).join(" | ")} @ ${searchTop}, ${rowTop}`,
        );
      }

      if (window.paintedSites.length < 5) {
        requestAnimationFrame(record);
      }
    }

    requestAnimationFrame(record);
  });

  await savePinnedSites(page, [
    { url: "https://github.com/", title: "github.com" },
    { url: "https://example.com/", title: "Example" },
  ]);
  await page.reload();
  await page.waitForFunction(() => window.paintedSites.length >= 5);

  const frames = await page.evaluate(() => window.paintedSites);

  expect(new Set(frames).size).toBe(1);
  expect(frames[0]).toMatch(/^Ggithub\.com \| EExample @ /);
  await expect(pinnedLinks(page).first()).toHaveAccessibleName("github.com");
  await expect(pinnedLinks(page).first()).toHaveAttribute("href", "https://github.com/");

  // The visible label names the tile, so no tooltip repeats it.
  await expect(pinnedLinks(page).first()).not.toHaveAttribute("title");
});

// The top edges of the page's parts, to compare their order down the page.
async function layout(page) {
  const top = async (selector) => (await page.locator(selector).boundingBox()).y;

  return {
    logo: await top(".helium-logo"),
    clock: await top("#clock-block"),
    search: await top("#search-form"),
    sites: await top("#pinned-sites"),
  };
}

test("the page runs logo, clock and date, search, then pinned sites", async ({ page }) => {
  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }]);
  await page.reload();

  const { logo, clock, search, sites } = await layout(page);
  const date = await page.locator("#date").boundingBox();

  expect(clock).toBeGreaterThan(logo);
  expect(search).toBeGreaterThan(date.y + date.height);
  expect(sites).toBeGreaterThan(search);
});

test("the position setting moves the clock and date below search or pinned sites", async ({
  page,
}) => {
  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }]);
  await page.reload();

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#clock-settings > summary").click();
  await page.getByLabel("Position").selectOption("Below search");

  const belowSearch = await layout(page);

  expect(belowSearch.search).toBeGreaterThan(belowSearch.logo);
  expect(belowSearch.clock).toBeGreaterThan(belowSearch.search);
  expect(belowSearch.sites).toBeGreaterThan(belowSearch.clock);

  await page.getByLabel("Position").selectOption("Below shortcuts");

  const belowSites = await layout(page);

  expect(belowSites.sites).toBeGreaterThan(belowSites.search);
  expect(belowSites.clock).toBeGreaterThan(belowSites.sites);

  // The choice is applied before the first paint of the next page.
  await page.reload();

  expect(await layout(page)).toEqual(belowSites);
});

test("the position setting is unavailable while the clock and date are hidden", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#clock-settings > summary").click();

  await expect(page.getByLabel("Position")).toBeEnabled();
  await expect(page.getByLabel("Position")).toHaveValue("above-search");

  await page.getByRole("switch", { name: "Show clock" }).uncheck();

  await expect(page.getByLabel("Position")).toBeEnabled();

  await page.getByRole("switch", { name: "Show date" }).uncheck();

  await expect(page.getByLabel("Position")).toBeDisabled();
});

test("adds, renames, reorders, and removes pinned sites in Customize", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Show shortcuts" }).check();
  const address = page.getByLabel("Site address");
  const add = page.getByRole("button", { name: "Add site" });

  await address.fill("github.com");
  await add.click();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com"]);
  await expect(pinnedLinks(page).first()).toHaveAttribute("href", "https://github.com/");
  await expect(address).toHaveValue("");
  await expect(address).toBeFocused();

  // Text the search field would search for, and duplicates, are refused where they were typed.
  await address.fill("next.js");
  await address.press("Enter");

  await expect(page.getByText("Enter a website address, such as example.com.")).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");

  await address.fill("https://github.com");
  await address.press("Enter");

  await expect(page.getByText("This site is already a shortcut.")).toBeVisible();

  await address.fill("example.com");
  await page.getByLabel("Name (optional)").fill("Example");
  await add.click();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com", "EExample"]);

  // Only moves that stay within the list are offered.
  await expect(page.getByRole("button", { name: "Move github.com up" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move github.com down" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Move Example up" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Move Example down" })).toBeDisabled();

  const name = page.getByLabel("Name for github.com");
  await name.fill("GitHub");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("GitHub");
  await expect(name).toBeFocused();

  // At the top, the up button is disabled, so focus stays on the row's other move button.
  await page.getByRole("button", { name: "Move Example up" }).click();

  await expect(pinnedLinks(page)).toHaveText(["EExample", "GGitHub"]);
  await expect(page.getByRole("button", { name: "Move Example down" })).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(pinnedLinks(page)).toHaveText(["GGitHub", "EExample"]);
  await expect(page.getByRole("button", { name: "Move Example up" })).toBeFocused();

  await page.locator("#settings").getByRole("button", { name: "Remove GitHub" }).click();

  await expect(pinnedLinks(page)).toHaveText(["EExample"]);
  await expect(
    page.locator("#settings").getByRole("button", { name: "Remove Example" }),
  ).toBeFocused();

  await page.keyboard.press("Enter");

  await expect(pinnedLinks(page)).toHaveCount(0);
  await expect(address).toBeFocused();

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);

  expect(saved.sites).toEqual([]);
});

test("pinned sites persist and follow changes from another tab", async ({ context }) => {
  const first = await context.newPage();
  const second = await context.newPage();
  await first.goto("/");
  await second.goto("/");

  // The switch reaches the other tab too, as other preferences do.
  await first.getByRole("button", { name: "Customize" }).click();
  await first.locator("#search-settings > summary").click();
  await first.getByRole("switch", { name: "Show shortcuts" }).check();
  await first.getByLabel("Site address").fill("example.com");
  await first.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(second)).toHaveText(["Eexample.com"]);

  await second.reload();

  await expect(pinnedLinks(second)).toHaveText(["Eexample.com"]);
});

const OLDER_SYNCED_SITES = {
  [SITES_KEY]: {
    sites: [{ url: "https://github.com/", title: "github.com" }],
    changedAt: 1,
    changedBy: "another-device",
  },
};

test("a late startup sync read does not revert sites pinned meanwhile", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.reload();

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByLabel("Site address").fill("example.com");
  await page.getByLabel("Site address").press("Enter");
  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);
  await expect(page.getByLabel("Name for example.com")).toHaveValue("example.com");

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read does not revert sites another tab pinned", async ({ context }) => {
  await delaySyncReads(context, OLDER_SYNCED_SITES);
  const first = await context.newPage();
  const second = await context.newPage();
  await savePinnedSites(first, []);
  await first.reload();
  await second.goto("/");

  await second.getByRole("button", { name: "Customize" }).click();
  await second.locator("#search-settings > summary").click();
  await second.getByLabel("Site address").fill("example.com");
  await second.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(first)).toHaveText(["Eexample.com"]);

  await releaseSyncReads(first);

  await expect(pinnedLinks(first)).toHaveText(["Eexample.com"]);

  const saved = await first.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await first.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read does not revert sites another device pinned", async ({ page }) => {
  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.reload();

  await sendSyncChange(page, SITES_KEY, {
    sites: [{ url: "https://example.com/", title: "example.com" }],
    changedAt: 2,
    changedBy: "another-device",
  });

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("a late startup sync read loses to a sync event that confirms the current sites", async ({
  page,
}) => {
  const current = {
    sites: [{ url: "https://example.com/", title: "example.com" }],
    changedAt: 2,
    changedBy: "another-device",
  };

  await delaySyncReads(page, OLDER_SYNCED_SITES);
  await savePinnedSites(page, []);
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
    [SITES_KEY, current],
  );
  await page.reload();

  // Sync now holds what this tab already shows, which is newer than the pending snapshot.
  await sendSyncChange(page, SITES_KEY, current);
  await releaseSyncReads(page);

  await expect(pinnedLinks(page)).toHaveText(["Eexample.com"]);

  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), SITES_KEY);
  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(saved.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
  expect(synced.sites.map((site) => site.url)).toEqual(["https://example.com/"]);
});

test("adding stops at eight pinned sites", async ({ page }) => {
  const sites = ["a", "b", "c", "d", "e", "f", "g"].map((letter) => ({
    url: `https://${letter}.example.com/`,
    title: `${letter}.example.com`,
  }));

  await savePinnedSites(page, sites);
  await page.reload();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  await page.getByLabel("Site address").fill("h.example.com");
  await page.getByLabel("Site address").press("Enter");

  await expect(pinnedLinks(page)).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Add site" })).toBeDisabled();
  await expect(page.getByLabel("Site address")).toBeDisabled();
  await expect(
    page.getByText("8 shortcuts is the limit. Remove one to add another."),
  ).toBeVisible();
  await expect(page.getByLabel("Name for h.example.com")).toBeFocused();

  await page.locator("#settings").getByRole("button", { name: "Remove a.example.com" }).click();

  await expect(page.getByRole("button", { name: "Add site" })).toBeEnabled();
});

test("adding and renaming stop when the list would be too large to sync", async ({ page }) => {
  // Four long addresses already take more than one synced item holds.
  const sites = ["a", "b", "c", "d"].map((letter) => ({
    url: `https://${letter}.example.com/${"a".repeat(1900)}`,
    title: `${letter}.example.com`,
  }));
  const tooLarge = "Your shortcuts would be too large to sync. Use a shorter address or name.";

  await savePinnedSites(page, sites);
  await page.reload();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  const address = page.getByLabel("Site address");
  await address.fill("e.example.com");
  await address.press("Enter");

  await expect(page.getByText(tooLarge)).toBeVisible();
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(pinnedLinks(page)).toHaveCount(4);

  await address.fill("");

  await expect(page.getByText(tooLarge)).toBeHidden();

  // A longer name is refused and the saved one stays; a shorter one still fits.
  const name = page.getByLabel("Name for a.example.com");
  await name.fill("A much longer name for this site");
  await name.press("Enter");

  await expect(page.getByText(tooLarge)).toBeVisible();
  await expect(name).toHaveValue("a.example.com");
  await expect(address).not.toHaveAttribute("aria-invalid");

  await name.fill("A");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("A");
});

const NOT_SYNCED = "Saved on this device, but not synced to your other devices yet.";

test("Customize says when a change is saved here but sync rejected it", async ({ page }) => {
  await delaySyncReads(page, {});
  await page.goto("/");
  await releaseSyncReads(page);
  await page.evaluate(() => {
    window.failSyncWrites = true;
  });

  await page.getByRole("button", { name: "Customize" }).click();
  const status = page.locator("#sync-status");

  await expect(status).toHaveRole("status");
  await expect(status).toBeHidden();

  await page.getByRole("radio", { name: "Dark", exact: true }).check();

  await expect(status).toBeVisible();
  await expect(status).toHaveText(NOT_SYNCED);

  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    PREFERENCES_KEY,
  );

  expect(saved.theme).toBe("dark");

  // The next write that sync takes clears the message.
  await page.evaluate(() => {
    window.failSyncWrites = false;
  });
  await page.getByRole("radio", { name: "Light", exact: true }).check();

  await expect(status).toBeHidden();

  const synced = await page.evaluate((key) => window.syncData[key], PREFERENCES_KEY);

  expect(synced.theme).toBe("light");
});

test("an older list too large for sync stays local until it is short enough", async ({ page }) => {
  // Kept from before the size limit: four long addresses exceed one synced item.
  const sites = ["a", "b", "c", "d"].map((letter) => ({
    url: `https://${letter}.example.com/${"a".repeat(2000)}`,
    title: `${letter}.example.com`,
  }));

  await delaySyncReads(page, {});
  await savePinnedSites(page, sites);
  await page.reload();
  await releaseSyncReads(page);

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  const status = page.locator("#sync-status");

  await expect(status).toHaveText(NOT_SYNCED);

  // A shorter name is kept here, but the list is still too large to sync.
  const name = page.getByLabel("Name for a.example.com");
  await name.fill("A");
  await name.press("Enter");

  await expect(pinnedLinks(page).first()).toHaveAccessibleName("A");
  await expect(status).toHaveText(NOT_SYNCED);
  expect(await page.evaluate((key) => window.syncData[key], SITES_KEY)).toBeUndefined();

  await page.locator("#settings").getByRole("button", { name: "Remove b.example.com" }).click();

  await expect(status).toBeHidden();

  const synced = await page.evaluate((key) => window.syncData[key], SITES_KEY);

  expect(synced.sites.map((site) => site.title)).toEqual(["A", "c.example.com", "d.example.com"]);
});

test("a plain click on a pinned site opens it in this tab", async ({ page }) => {
  await savePinnedSites(page, [{ url: "https://example.com/", title: "Example" }]);
  await page.reload();

  const request = page.waitForRequest((request) => request.isNavigationRequest());
  await pinnedLinks(page).first().click();

  expect((await request).url()).toBe("https://example.com/");
});

// Pinned sites are real links, so the browser itself opens modified and middle clicks elsewhere;
// the page calls no window.open. Headless Chromium does not always report those windows as pages,
// so these tests record the link activation instead: an init script listens on window, after
// any listener the page could add, and notes which link was activated, how, and whether anything
// cancelled the browser's default action.
for (const [name, options, expected] of [
  [
    "a modified click",
    { modifiers: ["ControlOrMeta"] },
    { type: "click", button: 0, tabKey: true },
  ],
  ["a middle click", { button: "middle" }, { type: "auxclick", button: 1, tabKey: false }],
  ["a Shift click", { modifiers: ["Shift"] }, { type: "click", button: 0, shiftKey: true }],
]) {
  test(`${name} on a pinned site opens it elsewhere and stays here`, async ({ page, baseURL }) => {
    const url = new URL("/?pinned", baseURL);

    await page.addInitScript(() => {
      window.linkActivations = [];

      for (const type of ["click", "auxclick"]) {
        window.addEventListener(type, (event) => {
          const link = event.target.closest?.("a");

          if (link) {
            window.linkActivations.push({
              type,
              href: link.href,
              target: link.target,
              button: event.button,
              shiftKey: event.shiftKey,
              tabKey: event.ctrlKey || event.metaKey,
              defaultPrevented: event.defaultPrevented,
            });
          }
        });
      }
    });

    await savePinnedSites(page, [{ url: url.href, title: "Preview" }]);
    await page.reload();
    await pinnedLinks(page).first().click(options);

    await expect.poll(() => page.evaluate(() => window.linkActivations.length)).toBe(1);

    const [activation] = await page.evaluate(() => window.linkActivations);

    expect(activation).toMatchObject({
      ...expected,
      href: url.href,
      target: "",
      defaultPrevented: false,
    });

    // The click left this document in place: its URL and its record of the click are unchanged.
    await expect(page).toHaveURL("/");

    const stillHere = await page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));

      return window.linkActivations.length;
    });

    expect(stillHere).toBe(1);
  });
}

// A browser that grants the bookmarks permission and has the given bookmarks bar. The preview
// has no extension APIs of its own, so Customize hides the setting without this. A test adds a
// bookmark the way the browser reports one, with window.addBookmark().
// A browser with these bookmarks on its bar, which can be read once asked for and changed like
// the real ones: every bookmark and folder has an id, and changes reach the page's listeners.
async function provideBookmarks(page, entries) {
  await page.addInitScript((initial) => {
    let nextId = 100;
    const identify = (nodes, parentId) =>
      nodes.map((node) => {
        const id = String(nextId++);
        const children = node.children ? { children: identify(node.children, id) } : {};

        return { ...node, id, parentId, ...children };
      });
    const bar = { id: "1", title: "Bookmarks bar", children: identify(initial, "1") };
    const folders = (node = bar) => [
      node,
      ...node.children.filter((child) => child.children).flatMap(folders),
    ];
    const listeners = new Set();
    const event = () => ({
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
    });

    function changed() {
      for (const listener of listeners) {
        listener();
      }
    }

    function place(id) {
      for (const folder of folders()) {
        const index = folder.children.findIndex((node) => node.id === id);

        if (index !== -1) {
          return { folder, index };
        }
      }

      throw new Error("No such bookmark");
    }

    window.addBookmark = (bookmark) => {
      bar.children.push({ ...bookmark, id: String(nextId++), parentId: "1" });
      changed();
    };

    window.bookmarkTitles = (folderTitle = "Bookmarks bar") =>
      folders()
        .find((folder) => folder.title === folderTitle)
        .children.map((node) => node.title);

    window.chrome ??= {};
    window.chrome.permissions = {
      async request() {
        sessionStorage.setItem("bookmarksGranted", "yes");

        return true;
      },

      async contains() {
        return sessionStorage.getItem("bookmarksGranted") === "yes";
      },
    };
    window.chrome.bookmarks = {
      async getTree() {
        return [{ id: "0", children: [structuredClone(bar)] }];
      },

      async create({ parentId, index, title, url }) {
        const folder = folders().find((each) => each.id === parentId);
        const node = { id: String(nextId++), parentId, title, url };

        folder.children.splice(index ?? folder.children.length, 0, node);
        changed();

        return node;
      },

      async get(id) {
        const { folder, index } = place(id);

        return [{ ...folder.children[index], index }];
      },

      async remove(id) {
        const { folder, index } = place(id);

        folder.children.splice(index, 1);
        changed();
      },

      onCreated: event(),
      onRemoved: event(),
      onChanged: event(),
      onMoved: event(),
      onChildrenReordered: event(),
      onImportEnded: event(),
    };
  }, entries);
}

async function includeBookmarks(page) {
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Include bookmarks bar" }).check();
  await page.keyboard.press("Escape");
}

const bookmark = (title) => ({ title, url: `https://${title.toLowerCase()}.example/` });

test("the bookmarks setting is hidden where bookmarks cannot be read", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  await expect(page.getByRole("switch", { name: "Show shortcuts" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Include bookmarks bar" })).toBeHidden();
});

test("bookmarks cannot be included while shortcuts are off", async ({ page }) => {
  await provideBookmarks(page, [bookmark("First")]);
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  await expect(page.getByRole("switch", { name: "Include bookmarks bar" })).toBeDisabled();
});

test("bookmarks follow the shortcuts, with folders as menus", async ({ page }) => {
  await provideBookmarks(page, [
    { title: "GitHub", url: "https://github.com/" },
    { title: "Example", url: "https://example.com/" },
    { title: "Bookmarklet", url: "javascript:void 0" },
    {
      title: "Work",
      children: [
        { title: "Docs", url: "https://docs.example/guide" },
        { title: "Team", children: [{ title: "Wiki", url: "https://wiki.example/" }] },
      ],
    },
  ]);
  await savePinnedSites(page, [{ url: "https://example.com/", title: "Pinned" }]);
  await page.reload();

  const row = page.getByRole("navigation", { name: "Shortcuts" });

  await expect(row.locator(".pinned-title")).toHaveText(["Pinned"]);

  await includeBookmarks(page);

  // A bookmark that is pinned already is not shown twice, and a bookmarklet cannot open here.
  await expect(row.locator(".pinned-title")).toHaveText(["Pinned", "GitHub", "Work"]);
  await expect(row.getByRole("link", { name: "GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/",
  );
  await expect(row.getByRole("button", { name: "Show more" })).toHaveCount(0);

  // A folder opens a menu; a folder inside it expands in place.
  await expect(row.getByRole("link", { name: "Docs" })).toBeHidden();
  await row.getByRole("button", { name: "Work" }).click();
  await expect(row.getByRole("link", { name: "Docs" })).toBeVisible();
  await expect(row.getByRole("link", { name: "Wiki" })).toBeHidden();
  await row.getByText("Team").click();
  await expect(row.getByRole("link", { name: "Wiki" })).toHaveAttribute(
    "href",
    "https://wiki.example/",
  );

  // The menu closes on Escape, like the browser's own.
  await page.keyboard.press("Escape");
  await expect(row.getByRole("link", { name: "Docs" })).toBeHidden();

  // The choice is kept for the next new tab.
  await page.reload();
  await expect(row.locator(".pinned-title")).toHaveText(["Pinned", "GitHub", "Work"]);
});

test("eight shortcuts show in a row and an arrow shows the rest, ending in the plus", async ({
  page,
}) => {
  const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

  await page.setViewportSize({ width: 1280, height: 800 });
  await provideBookmarks(page, names.map(bookmark));
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const row = page.getByRole("navigation", { name: "Shortcuts" });
  const tiles = row.locator(".pinned-site");
  const plus = row.getByRole("button", { name: "Add shortcut" });
  const more = row.getByRole("button", { name: "Show more" });

  await expect(tiles).toHaveCount(10);
  await expect(tiles.nth(7)).toBeVisible();
  await expect(tiles.nth(8)).toBeHidden();
  await expect(plus).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "false");

  const first = await tiles.first().boundingBox();
  const eighth = await tiles.nth(7).boundingBox();
  const clock = await page.locator(".clock-block").boundingBox();

  expect(eighth.y).toBe(first.y);

  // The rest open in a second row, clear of the first row's names, and the plus follows the
  // last of them.
  await more.click();

  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(tiles.nth(9)).toBeVisible();

  const ninth = await tiles.nth(8).boundingBox();
  const tenth = await tiles.nth(9).boundingBox();

  expect(ninth.y - (first.y + first.height)).toBeGreaterThanOrEqual(16);
  expect((await plus.boundingBox()).y).toBe(tenth.y);
  expect((await plus.boundingBox()).x).toBeGreaterThan(tenth.x);
  expect((await tiles.first().boundingBox()).y).toBe(first.y);

  await more.click();

  await expect(tiles.nth(8)).toBeHidden();
  await expect(plus).toBeHidden();
  expect(await page.locator(".clock-block").boundingBox()).toEqual(clock);
});

test("with eight shortcuts the plus alone waits behind the arrow", async ({ page }) => {
  const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];

  await provideBookmarks(page, names.map(bookmark));
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const row = page.getByRole("navigation", { name: "Shortcuts" });
  const plus = row.getByRole("button", { name: "Add shortcut" });

  await expect(row.locator(".pinned-site").nth(7)).toBeVisible();
  await expect(plus).toBeHidden();

  await row.getByRole("button", { name: "Show more" }).click();

  await expect(plus).toBeVisible();
});

test("eight pinned sites that cannot grow keep the whole row", async ({ page }) => {
  const sites = Array.from({ length: 8 }, (_, index) => ({
    url: `https://site${index}.example/`,
    title: `Site ${index}`,
  }));

  await savePinnedSites(page, sites);
  await page.reload();

  const row = page.getByRole("navigation", { name: "Shortcuts" });

  await expect(pinnedLinks(page).nth(7)).toBeVisible();
  await expect(row.getByRole("button", { name: "Add shortcut" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Show more" })).toHaveCount(0);
});

test("the plus pins a site, and removing it can be undone", async ({ page }) => {
  await savePinnedSites(page, [{ url: "https://github.com/", title: "github.com" }]);
  await page.reload();

  const row = page.getByRole("navigation", { name: "Shortcuts" });
  const dialog = page.getByRole("dialog", { name: "Add shortcut" });

  await row.getByRole("button", { name: "Add shortcut" }).click();

  // Without bookmarks, nothing is said about saving one.
  await expect(dialog.getByLabel("Site address")).toBeFocused();
  await expect(dialog.getByText("Also saved as a bookmark in your browser.")).toBeHidden();

  await dialog.getByLabel("Site address").fill("not a site");
  await page.keyboard.press("Enter");

  await expect(dialog.getByText("Enter a website address, such as example.com.")).toBeVisible();

  await dialog.getByLabel("Site address").fill("github.com");
  await page.keyboard.press("Enter");

  await expect(dialog.getByText("This site is already a shortcut.")).toBeVisible();

  await dialog.getByLabel("Site address").fill("example.com");
  await dialog.getByLabel("Name (optional)").fill("Example");
  await dialog.getByRole("button", { name: "Add site" }).click();

  // The dialog leaves the page, and the site is pinned like one added in Customize.
  await expect(page.locator("dialog.site-dialog")).toHaveCount(0);
  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com", "EExample"]);

  const saved = () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key)).sites, SITES_KEY);

  expect(await saved()).toEqual([
    { url: "https://github.com/", title: "github.com" },
    { url: "https://example.com/", title: "Example" },
  ]);

  await row.getByRole("button", { name: "Remove github.com" }).click();

  await expect(pinnedLinks(page)).toHaveText(["EExample"]);
  await expect(page.getByRole("status")).toContainText("github.com removed");
  expect(await saved()).toEqual([{ url: "https://example.com/", title: "Example" }]);

  // Undo puts it back where it was.
  await page.getByRole("button", { name: "Undo" }).click();

  await expect(pinnedLinks(page)).toHaveText(["Ggithub.com", "EExample"]);
  await expect(page.getByRole("status")).toBeEmpty();
});

test("Cancel and Escape close the plus's dialog without adding anything", async ({ page }) => {
  await savePinnedSites(page, []);
  await page.reload();

  const plus = page.locator("#pinned-sites").getByRole("button", { name: "Add shortcut" });
  const dialog = page.getByRole("dialog", { name: "Add shortcut" });

  await plus.click();
  await dialog.getByLabel("Site address").fill("example.com");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await expect(page.locator("dialog.site-dialog")).toHaveCount(0);

  await plus.click();
  await page.keyboard.type("example.com");
  await page.keyboard.press("Escape");

  await expect(page.locator("dialog.site-dialog")).toHaveCount(0);
  await expect(pinnedLinks(page)).toHaveCount(0);

  // What was typed went to the dialog, not to the search field behind it.
  await expect(page.getByRole("textbox", { name: "Search or type a URL" })).toHaveValue("");
});

test("with bookmarks shown, the plus saves a bookmark and removing a shortcut deletes one", async ({
  page,
}) => {
  await provideBookmarks(page, [bookmark("First"), bookmark("Second")]);
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const row = page.getByRole("navigation", { name: "Shortcuts" });
  const dialog = page.getByRole("dialog", { name: "Add shortcut" });
  const onBar = () => page.evaluate(() => window.bookmarkTitles());

  await row.getByRole("button", { name: "Add shortcut" }).click();

  await expect(dialog.getByText("Also saved as a bookmark in your browser.")).toBeVisible();

  // A site that is on the bar already is not bookmarked twice.
  await dialog.getByLabel("Site address").fill("https://first.example");
  await page.keyboard.press("Enter");

  await expect(dialog.getByText("This site is already a shortcut.")).toBeVisible();
  expect(await onBar()).toEqual(["First", "Second"]);

  await dialog.getByLabel("Site address").fill("https://later.example");
  await dialog.getByLabel("Name (optional)").fill("Later");
  await page.keyboard.press("Enter");

  await expect(row.locator(".pinned-title")).toHaveText(["First", "Second", "Later"]);
  expect(await onBar()).toEqual(["First", "Second", "Later"]);

  // The bookmark is the shortcut: nothing was pinned beside it.
  expect(await page.evaluate((key) => localStorage.getItem(key), SITES_KEY)).toBe(
    JSON.stringify({ sites: [] }),
  );

  await row.getByRole("button", { name: "Remove First" }).click();

  await expect(row.locator(".pinned-title")).toHaveText(["Second", "Later"]);
  await expect(page.getByRole("status")).toContainText("First removed");
  expect(await onBar()).toEqual(["Second", "Later"]);

  // Undo bookmarks it again in the place it had.
  await page.getByRole("button", { name: "Undo" }).click();

  await expect(row.locator(".pinned-title")).toHaveText(["First", "Second", "Later"]);
  expect(await onBar()).toEqual(["First", "Second", "Later"]);
});

test("the apps menu lists Google's apps and can be turned off", async ({ page }) => {
  await page.goto("/");

  const button = page.getByRole("button", { name: "Apps" });
  const menu = page.locator("#apps-menu");

  // Nothing is drawn until the menu is opened.
  await expect(menu.getByRole("link")).toHaveCount(0);

  await button.click();

  await expect(menu.getByRole("link")).toHaveCount(12);
  await expect(menu.getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "href",
    "https://calendar.google.com/",
  );
  await expect(menu.getByRole("link", { name: "Slides" })).toHaveAttribute(
    "href",
    "https://docs.google.com/presentation/",
  );

  // Where bookmarks cannot be read, no folder is offered.
  await expect(menu.getByLabel("Bookmarks folder")).toBeHidden();

  const box = await menu.boundingBox();
  const anchor = await button.boundingBox();

  expect(box.y).toBeGreaterThan(anchor.y + anchor.height);
  expect(Math.round(box.x + box.width)).toBe(Math.round(anchor.x + anchor.width));

  await page.keyboard.press("Escape");

  await expect(menu).toBeHidden();

  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Apps menu" }).uncheck();
  await page.keyboard.press("Escape");

  await expect(button).toBeHidden();

  await page.reload();

  await expect(button).toBeHidden();
});

test("the apps menu lists a bookmarks folder picked in it, which its plus and remove buttons change", async ({
  page,
}) => {
  await provideBookmarks(page, [
    bookmark("First"),
    { title: "School", children: [bookmark("Canvas"), { title: "Script", url: "javascript:1" }] },
  ]);
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const button = page.getByRole("button", { name: "Apps" });
  const menu = page.locator("#apps-menu");
  const folder = menu.getByRole("region", { name: "School" });
  const dialog = page.getByRole("dialog", { name: "Add shortcut" });
  const inSchool = () => page.evaluate(() => window.bookmarkTitles("School"));

  await button.click();

  await expect(folder).toBeHidden();

  await menu.getByLabel("Bookmarks folder").selectOption({ label: "\u00a0\u00a0\u00a0School" });

  await expect(folder.getByRole("link")).toHaveText(["CCanvas"]);
  await expect(folder.getByRole("link", { name: "Canvas" })).toHaveAttribute(
    "href",
    "https://canvas.example/",
  );

  // The plus bookmarks into the folder, and the menu opens again to show it.
  await folder.getByRole("button", { name: "Add shortcut" }).click();
  await dialog.getByLabel("Site address").fill("https://gradescope.example");
  await dialog.getByLabel("Name (optional)").fill("Gradescope");
  await page.keyboard.press("Enter");

  await expect(folder.getByRole("link")).toHaveText(["CCanvas", "GGradescope"]);
  expect(await inSchool()).toEqual(["Canvas", "Script", "Gradescope"]);

  await folder.getByRole("button", { name: "Remove Canvas" }).click();

  await expect(folder.getByRole("link")).toHaveText(["GGradescope"]);
  expect(await inSchool()).toEqual(["Script", "Gradescope"]);

  // Undo is outside the menu, so the click closes it. The bookmark is back when it reopens.
  await page.getByRole("button", { name: "Undo" }).click();

  await expect.poll(inSchool).toEqual(["Canvas", "Script", "Gradescope"]);

  await button.click();

  await expect(folder.getByRole("link")).toHaveText(["CCanvas", "GGradescope"]);

  // The folder is this device's choice, and is still listed in the next new tab.
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("helium-tab")).appsFolder),
  ).toMatch(/^\d+$/);

  await page.reload();
  await button.click();

  await expect(folder.getByRole("link")).toHaveText(["CCanvas"]);
});

test("a click sets the logo spinning, and reduced motion keeps it still", async ({ page }) => {
  await page.goto("/");

  const logo = page.locator(".helium-logo");
  const spins = () => logo.evaluate((element) => element.getAnimations().length);
  const endsAt = () =>
    logo.evaluate((element) => {
      const frames = element.getAnimations()[0].effect.getKeyframes();

      return Number.parseFloat(frames.at(-1).rotate);
    });

  expect(await spins()).toBe(0);

  await logo.click();

  expect(await spins()).toBe(1);

  const first = await endsAt();

  // It comes to rest the way it started, and a second click pushes it further.
  expect(first % 360).toBe(0);

  // The test's own click would wait for the turning logo to hold still first.
  await logo.dispatchEvent("click");

  expect(await spins()).toBe(1);
  expect(await endsAt()).toBeGreaterThan(first);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await logo.click();

  expect(await spins()).toBe(0);
});

test("a new bookmark appears without opening another tab", async ({ page }) => {
  await provideBookmarks(page, [bookmark("First")]);
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const row = page.getByRole("navigation", { name: "Shortcuts" });

  await expect(row.locator(".pinned-title")).toHaveText(["First"]);

  await page.evaluate(() =>
    window.addBookmark({ title: "Added later", url: "https://later.example/" }),
  );

  await expect(row.locator(".pinned-title")).toHaveText(["First", "Added later"]);
  await expect(row.getByRole("link", { name: "Added later" })).toHaveAttribute(
    "href",
    "https://later.example/",
  );
});

test("the page keeps its place while bookmarks load", async ({ page }) => {
  await provideBookmarks(page, [bookmark("First")]);
  await savePinnedSites(page, []);
  await page.reload();
  await includeBookmarks(page);

  const row = page.getByRole("navigation", { name: "Shortcuts" });

  await expect(row.locator(".pinned-title")).toHaveText(["First"]);

  const search = await page.locator("#search-form").boundingBox();
  const clock = await page.locator(".clock-block").boundingBox();

  // Before the bookmarks are read, the row already holds its place.
  await page.evaluate(() => {
    document.querySelector("#pinned-sites").replaceChildren();
    document.querySelector("#pinned-sites").hidden = true;
  });

  expect(await page.locator("#search-form").boundingBox()).toEqual(search);
  expect(await page.locator(".clock-block").boundingBox()).toEqual(clock);
});

test("bookmarks turn themselves off when their permission is gone", async ({ page }) => {
  await provideBookmarks(page, [bookmark("First")]);
  await savePreferences(page, { showPinnedSites: true, showBookmarksBar: true });
  await page.reload();

  await expect(pinnedLinks(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("helium-tab")).showBookmarksBar),
    )
    .toBe(false);
});

// The frost layer's box and cut-outs, beside the box that holds all the glass on the page.
async function frost(page) {
  return page.evaluate(() => {
    const layer = document.querySelector("#frost");
    const glass = [...document.querySelectorAll("#search-form, .site-icon.has-favicon")];
    const boxes = glass.map((element) => element.getBoundingClientRect());
    const box = layer.getBoundingClientRect();

    return {
      shown: getComputedStyle(layer).display !== "none",
      pieces: (layer.style.clipPath.match(/M /g) ?? []).length,
      layer: [box.left, box.top, box.right, box.bottom].map(Math.round),
      glass: [
        Math.min(...boxes.map((each) => each.left)),
        Math.min(...boxes.map((each) => each.top)),
        Math.max(...boxes.map((each) => each.right)),
        Math.max(...boxes.map((each) => each.bottom)),
      ].map(Math.round),
    };
  });
}

test("over Shimmer, one frosted layer is cut to the search field and site icons", async ({
  page,
}) => {
  await provideBookmarks(page, [{ title: "Work", children: [bookmark("Docs")] }]);
  await savePinnedSites(page, []);
  await page.reload();
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("radio", { name: "Shimmer" }).check();
  await page.keyboard.press("Escape");

  // The search field and the plus under it are the glass so far.
  await expect.poll(async () => (await frost(page)).pieces).toBe(2);
  await expect.poll(async () => (await frost(page)).shown).toBe(true);

  const alone = await frost(page);

  expect(alone.layer).toEqual(alone.glass);

  // A folder's icon joins them, and the layer still holds all of it and no more.
  await includeBookmarks(page);

  await expect.poll(async () => (await frost(page)).pieces).toBe(3);

  const all = await frost(page);

  expect(all.layer).toEqual(all.glass);
  expect(all.layer[2]).toBeGreaterThan(alone.layer[0]);

  // Nothing on the page blurs on its own: the layer does it once for all of the glass.
  const blurred = await page.evaluate(() =>
    [...document.querySelectorAll("body *")]
      .filter((element) => getComputedStyle(element).backdropFilter !== "none")
      .filter((element) => element.checkVisibility())
      .map((element) => element.id || element.className),
  );

  expect(blurred).toEqual(["frost"]);
});

test("a plain page has no frosted layer", async ({ page }) => {
  await page.goto("/");

  expect((await frost(page)).shown).toBe(false);
});

// A browser that grants a search engine's host when asked, and engines that answer with three
// suggestions for whatever they are asked. Returns the requests the engines received.
async function provideSuggestions(page, { grants = true } = {}) {
  const asked = [];

  await page.addInitScript((grantsHosts) => {
    const KEY = "grantedOrigins";
    const granted = () => JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    const save = (origins) => sessionStorage.setItem(KEY, JSON.stringify(origins));

    window.chrome ??= {};
    window.chrome.permissions = {
      async request({ origins = [] }) {
        if (grantsHosts) {
          save([...granted(), ...origins]);
        }

        return grantsHosts;
      },

      async contains({ origins = [] }) {
        return origins.every((origin) => granted().includes(origin));
      },

      async remove({ origins = [] }) {
        save(granted().filter((origin) => !origins.includes(origin)));

        return true;
      },
    };
  }, grants);

  await page.route(/^https:\/\/(suggestqueries\.google\.com|ac\.duckduckgo\.com)\//, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const query = url.searchParams.get("q");

    asked.push({ host: url.hostname, query, headers: request.headers() });

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify([query, [`${query} one`, `${query} two`, `${query} three`]]),
    });
  });

  return asked;
}

async function turnOnSuggestions(page) {
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Search suggestions" }).check();
  await page.keyboard.press("Escape");
}

const suggestionList = (page) => page.getByRole("listbox", { name: "Suggestions" });
// Longer than the pause the page waits for before it asks an engine.
const TYPING_PAUSE = 400;

test("the suggestions setting is hidden where no engine can be reached", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();

  await expect(page.getByRole("switch", { name: "Type anywhere to search" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Search suggestions" })).toBeHidden();
});

test("nothing is suggested or sent until suggestions are turned on", async ({ page }) => {
  const asked = await provideSuggestions(page);

  await page.goto("/");
  await page.locator("#search").fill("quiet");
  await page.waitForTimeout(TYPING_PAUSE);

  await expect(suggestionList(page)).toBeHidden();
  await expect(page.locator("#search")).not.toHaveAttribute("role", "combobox");
  expect(asked).toEqual([]);
});

test("a declined permission leaves suggestions off", async ({ page }) => {
  const asked = await provideSuggestions(page, { grants: false });

  await page.goto("/");
  await page.getByRole("button", { name: "Customize" }).click();
  await page.locator("#search-settings > summary").click();
  await page.getByRole("switch", { name: "Search suggestions" }).click();

  await expect(page.getByRole("switch", { name: "Search suggestions" })).not.toBeChecked();

  await page.keyboard.press("Escape");
  await page.locator("#search").fill("quiet");
  await page.waitForTimeout(TYPING_PAUSE);

  expect(asked).toEqual([]);
});

test("typing lists the engine's suggestions over the shortcuts without moving them", async ({
  page,
}) => {
  const asked = await provideSuggestions(page);

  await savePinnedSites(page, [{ url: "https://example.com/", title: "Example" }]);
  await page.reload();
  await turnOnSuggestions(page);

  const row = await page.locator("#pinned-sites").boundingBox();
  const field = await page.locator("#search-form").boundingBox();

  await page.locator("#search").pressSequentially("quiet", { delay: 20 });

  await expect(page.getByRole("option")).toHaveText(["quiet one", "quiet two", "quiet three"]);
  await expect(page.locator("#search")).toHaveAttribute("aria-expanded", "true");

  // One request for the whole word, with nothing that says who is asking or from where.
  expect(asked.map(({ host, query }) => [host, query])).toEqual([
    ["suggestqueries.google.com", "quiet"],
  ]);
  expect(asked[0].headers.cookie).toBeUndefined();
  expect(asked[0].headers.referer).toBeUndefined();

  const list = await suggestionList(page).boundingBox();

  expect(list.y).toBeGreaterThan(field.y + field.height);
  expect(list.y + list.height).toBeGreaterThan(row.y);
  expect(await page.locator("#pinned-sites").boundingBox()).toEqual(row);
  expect(await page.locator("#search-form").boundingBox()).toEqual(field);

  // Leaving the field puts the list away.
  await page.locator("#search").blur();

  await expect(suggestionList(page)).toBeHidden();
});

test("arrow keys put a suggestion in the field and Escape brings back what was typed", async ({
  page,
}) => {
  await provideSuggestions(page);
  await page.goto("/");
  await turnOnSuggestions(page);

  const search = page.locator("#search");

  await search.fill("quiet");
  await expect(page.getByRole("option")).toHaveCount(3);

  await search.press("ArrowDown");
  await search.press("ArrowDown");

  await expect(search).toHaveValue("quiet two");
  await expect(page.getByRole("option", { selected: true })).toHaveText("quiet two");
  await expect(search).toHaveAttribute("aria-activedescendant", "search-suggestions-1");

  // Past the first row is the typed text again, then the last row.
  await search.press("ArrowUp");
  await search.press("ArrowUp");

  await expect(search).toHaveValue("quiet");
  await expect(page.getByRole("option", { selected: true })).toHaveCount(0);

  await search.press("ArrowUp");

  await expect(search).toHaveValue("quiet three");

  // The first Escape closes the list and keeps the field; the second leaves the field.
  await search.press("Escape");

  await expect(suggestionList(page)).toBeHidden();
  await expect(search).toHaveValue("quiet");
  await expect(search).toBeFocused();

  await search.press("Escape");

  await expect(search).not.toBeFocused();
});

test("Enter searches for the highlighted suggestion and a click searches for the one clicked", async ({
  page,
}) => {
  await provideSuggestions(page);
  await page.goto("/");
  await turnOnSuggestions(page);

  await page.locator("#search").fill("quiet");
  await expect(page.getByRole("option")).toHaveCount(3);
  await page.locator("#search").press("ArrowDown");
  await page.locator("#search").press("Enter");

  await page.waitForURL("https://duckduckgo.com/?q=quiet%20one");

  await page.goBack();
  await page.locator("#search").fill("loud");
  await page.getByRole("option", { name: "loud three" }).click();

  await page.waitForURL("https://duckduckgo.com/?q=loud%20three");
});

test("after a bang, the engine is asked for the words only and the pick keeps the bang", async ({
  page,
}) => {
  const asked = await provideSuggestions(page);

  await page.goto("/");
  await turnOnSuggestions(page);
  await page.locator("#search").fill("quiet !yt");

  await expect(page.getByRole("option")).toHaveText(["quiet one", "quiet two", "quiet three"]);
  expect(asked.map(({ query }) => query)).toEqual(["quiet"]);

  await page.locator("#search").press("ArrowDown");

  await expect(page.locator("#search")).toHaveValue("!yt quiet one");
  await expect(page.locator("#search-service")).toHaveText("YouTube");

  await page.getByRole("option", { name: "quiet two" }).click();

  await page.waitForURL("https://www.youtube.com/results?search_query=quiet+two");
});

test("a bang being typed lists bangs from the catalog and asks no engine", async ({ page }) => {
  const asked = await provideSuggestions(page);

  await page.goto("/");
  await turnOnSuggestions(page);

  const search = page.locator("#search");

  await search.fill("quiet !yt");
  await expect(page.getByRole("option")).toHaveCount(3);
  await search.fill("loud !youtub");

  await expect(page.getByRole("option").first()).toHaveText("!youtubeYouTube");

  // Highlighting a bang leaves the typed text; Enter completes the bang instead of searching.
  await search.press("ArrowDown");

  await expect(search).toHaveValue("loud !youtub");

  await search.press("Enter");

  await expect(search).toHaveValue("loud !youtube ");
  await expect(search).toBeFocused();
  await expect(page.locator("#search-service")).toHaveText("YouTube");
  await expect(page.getByRole("option")).toHaveText(["loud one", "loud two", "loud three"]);
  expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1/);

  // Only the words went out, never a bang.
  expect(asked.map(({ query }) => query)).toEqual(["quiet", "loud"]);
});

test("addresses get no suggestions", async ({ page }) => {
  const asked = await provideSuggestions(page);

  await page.goto("/");
  await turnOnSuggestions(page);
  await page.locator("#search").fill("example.com/page");
  await page.waitForTimeout(TYPING_PAUSE);

  await expect(suggestionList(page)).toBeHidden();
  expect(asked).toEqual([]);
});

test("another engine is asked once it is chosen, and the first gives its permission back", async ({
  page,
}) => {
  const asked = await provideSuggestions(page);

  await page.goto("/");
  await turnOnSuggestions(page);
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByLabel("Suggestions from").selectOption("duckduckgo");
  await page.keyboard.press("Escape");
  await page.locator("#search").fill("quiet");

  await expect(page.getByRole("option")).toHaveCount(3);
  expect(asked.map(({ host }) => host)).toEqual(["ac.duckduckgo.com"]);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("grantedOrigins")))).toEqual([
    "https://ac.duckduckgo.com/*",
  ]);

  // Turning suggestions off gives that one back as well.
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("switch", { name: "Search suggestions" }).uncheck();

  await expect
    .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("grantedOrigins"))))
    .toEqual([]);
});

test("suggestions turn themselves off when the engine's permission is gone", async ({ page }) => {
  await provideSuggestions(page);
  await savePreferences(page, { showSuggestions: true });
  await page.reload();

  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("helium-tab")).showSuggestions))
    .toBe(false);
});

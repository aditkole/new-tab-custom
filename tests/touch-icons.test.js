import { afterEach, beforeEach, expect, test } from "bun:test";
import { createTouchIcons } from "../src/lib/touch-icons.js";

const OriginalImage = globalThis.Image;
let requests;
let sizes;

// Stands in for the browser's image loading: each address has a width and height, or fails.
beforeEach(() => {
  requests = [];
  sizes = {};

  globalThis.Image = class {
    set src(value) {
      this.address = value;
      requests.push(value);
    }

    async decode() {
      const size = sizes[this.address];

      if (!size) {
        throw new Error("not an image");
      }

      [this.naturalWidth, this.naturalHeight] = size;
    }
  };
});

afterEach(() => {
  globalThis.Image = OriginalImage;
});

function createStorage(initial = {}) {
  const data = structuredClone(initial);

  return {
    data,
    get: async (key) => ({ [key]: structuredClone(data[key]) }),

    async set(values) {
      Object.assign(data, structuredClone(values));
    },
  };
}

test("loads a site's large icon from its usual address without a referrer", async () => {
  const storage = createStorage();
  const icons = createTouchIcons(storage);

  sizes["https://github.com/apple-touch-icon.png"] = [180, 180];

  expect(await icons.known("https://github.com")).toBeUndefined();

  const image = await icons.load("https://github.com", 48, "site-favicon");

  expect(image.address).toBe("https://github.com/apple-touch-icon.png");
  expect(image.className).toBe("site-favicon");
  expect(image.referrerPolicy).toBe("no-referrer");
  expect(await icons.known("https://github.com")).toBe(true);
  expect(storage.data.touchIcons).toEqual({ "https://github.com": true });
});

test("a missing, small, or lopsided icon counts as none and is remembered", async () => {
  const storage = createStorage();
  const icons = createTouchIcons(storage);

  sizes["https://small.example/apple-touch-icon.png"] = [32, 32];
  sizes["https://wide.example/apple-touch-icon.png"] = [180, 90];

  expect(await icons.load("https://missing.example", 48, "icon")).toBeNull();
  expect(await icons.load("https://small.example", 48, "icon")).toBeNull();
  expect(await icons.load("https://wide.example", 48, "icon")).toBeNull();

  expect(storage.data.touchIcons).toEqual({
    "https://missing.example": false,
    "https://small.example": false,
    "https://wide.example": false,
  });
});

test("answers from earlier in the browser session are read back", async () => {
  const storage = createStorage({
    touchIcons: { "https://github.com": true, "https://x.com": false },
  });
  const icons = createTouchIcons(storage);

  expect(await icons.known("https://github.com")).toBe(true);
  expect(await icons.known("https://x.com")).toBe(false);
  expect(await icons.known("https://example.com")).toBeUndefined();
  expect(requests).toEqual([]);
});

test("sites without encryption are never asked", async () => {
  const icons = createTouchIcons(createStorage());

  expect(await icons.load("http://router.local", 48, "icon")).toBeNull();
  expect(requests).toEqual([]);
  expect(await icons.known("http://router.local")).toBeUndefined();
});

test("a failure while offline is not held against the site", async () => {
  const storage = createStorage();
  const icons = createTouchIcons(storage);
  const online = Object.getOwnPropertyDescriptor(globalThis, "navigator");

  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });

  try {
    expect(await icons.load("https://github.com", 48, "icon")).toBeNull();
  } finally {
    Object.defineProperty(globalThis, "navigator", online);
  }

  expect(await icons.known("https://github.com")).toBeUndefined();
  expect(storage.data.touchIcons).toBeUndefined();
});

test("works without session storage, remembering for this page only", async () => {
  const icons = createTouchIcons(undefined);

  expect(await icons.load("https://missing.example", 48, "icon")).toBeNull();
  expect(await icons.known("https://missing.example")).toBe(false);
});

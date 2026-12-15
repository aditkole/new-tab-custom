import { expect, test } from "bun:test";
import { googleApps } from "../src/lib/apps.js";
import { siteUrl } from "../src/lib/model.js";

test("every app has a name of its own, a secure address, a color, and a glyph", () => {
  const names = googleApps.map((app) => app.name);

  expect(new Set(names).size).toBe(names.length);

  for (const app of googleApps) {
    expect(siteUrl(app.url)).toBe(app.url);
    expect(new URL(app.url).protocol).toBe("https:");
    expect(app.color).toMatch(/^#[\da-f]{6}$/);

    // One path of absolute and relative commands on the 24px grid, and nothing else.
    expect(app.glyph).toMatch(/^M[\d\s.,a-zA-Z-]+$/);
  }
});

test("the menu fills whole rows of four", () => {
  expect(googleApps.length % 4).toBe(0);
});

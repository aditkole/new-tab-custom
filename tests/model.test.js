import { expect, test } from "bun:test";
import { readPreferences, fontFamily, fonts, resolvedFonts } from "../src/lib/model.js";

test("validates display and font preferences, ignoring legacy shortcuts", () => {
  const value = readPreferences({
    theme: "bad",
    showClock: "no",
    showSeconds: true,
    showDate: false,
    showServiceIcons: false,
    clockFont: "mono",
    dateFont: "serif",
    shortcuts: [],
  });

  expect(value.theme).toBe("system");
  expect(value.showClock).toBe(true);
  expect(value.showSeconds).toBe(true);
  expect(value.showDate).toBe(false);
  expect(value.showServiceIcons).toBe(false);
  expect(readPreferences({ showServiceIcons: "true" }).showServiceIcons).toBe(false);
  expect(value.typeToSearch).toBe(true);
  expect(readPreferences({ typeToSearch: false }).typeToSearch).toBe(false);
  expect(readPreferences({ typeToSearch: "no" }).typeToSearch).toBe(true);

  expect(value.clockFont).toBe("mono");
  expect(value.dateFont).toBe("inherit");
  expect(value.dateCustomFont).toBe("");
  expect(value.uiFont).toBe("system");

  expect(value).not.toHaveProperty("shortcuts");
  expect(readPreferences({ clockFont: "__proto__" }).clockFont).toBe("inherit");
  expect(readPreferences(null).showSeconds).toBe(false);
});

test("custom font names survive preferences and stay literal CSS families", () => {
  const saved = readPreferences({
    clockFont: "custom",
    clockCustomFont: "JetBrains Mono",
    dateCustomFont: 123,
  });

  expect(saved.clockFont).toBe("custom");
  expect(saved.clockCustomFont).toBe("JetBrains Mono");
  expect(saved.dateCustomFont).toBe("");

  expect(fontFamily(" JetBrains Mono ")).toBe(`"JetBrains Mono", ${fonts.system}`);
  expect(fontFamily("   ")).toBe(fonts.system);
  expect(fontFamily('A"B')).toBe(`"A\\"B", ${fonts.system}`);
  expect(fontFamily("Georgia, serif")).toBe(`"Georgia, serif", ${fonts.system}`);
  expect(fontFamily("日本語フォント")).toBe(`"日本語フォント", ${fonts.system}`);
});

test("global fonts cascade unless a component overrides them", () => {
  const preferences = readPreferences({
    uiFont: "custom",
    uiCustomFont: "Inter",
    monoFont: "custom",
    monoCustomFont: "JetBrains Mono",
  });

  const resolved = resolvedFonts(preferences);

  expect(resolved.clock).toBe(resolved.interface);
  expect(resolved.date).toBe(resolved.interface);
  expect(resolved.search).toBe(resolved.interface);

  preferences.dateFont = "custom";
  preferences.dateCustomFont = "Georgia";
  preferences.uiCustomFont = "Avenir";

  expect(resolvedFonts(preferences).date).toStartWith('"Georgia",');
  expect(resolvedFonts(preferences).search).toStartWith('"Avenir",');

  preferences.dateFont = "inherit";

  expect(resolvedFonts(preferences).date).toBe(resolvedFonts(preferences).interface);

  preferences.clockFont = "mono";
  preferences.monoCustomFont = "";

  expect(resolvedFonts(preferences).clock).toBe(fonts.mono);
});

test("pinned sites are off unless turned on", () => {
  expect(readPreferences(null).showPinnedSites).toBe(false);
  expect(readPreferences({ showPinnedSites: true }).showPinnedSites).toBe(true);
  expect(readPreferences({ showPinnedSites: "true" }).showPinnedSites).toBe(false);
});

test("large site icons are off unless turned on", () => {
  expect(readPreferences(null).largeSiteIcons).toBe(false);
  expect(readPreferences({ largeSiteIcons: true }).largeSiteIcons).toBe(true);
  expect(readPreferences({ largeSiteIcons: 1 }).largeSiteIcons).toBe(false);
});

test("the apps menu is on unless turned off, and lists a folder only by a bookmark id", () => {
  expect(readPreferences(null)).toMatchObject({ showApps: true, appsFolder: "" });
  expect(readPreferences({ showApps: false, appsFolder: "1432" })).toMatchObject({
    showApps: false,
    appsFolder: "1432",
  });

  expect(readPreferences({ showApps: "no" }).showApps).toBe(true);
  expect(readPreferences({ appsFolder: 12 }).appsFolder).toBe("");
  expect(readPreferences({ appsFolder: "12; drop" }).appsFolder).toBe("");
  expect(readPreferences({ appsFolder: "constructor" }).appsFolder).toBe("");
});

test("search suggestions are off unless turned on, from a known engine", () => {
  expect(readPreferences(null)).toMatchObject({
    showSuggestions: false,
    suggestionEngine: "google",
  });
  expect(readPreferences({ showSuggestions: true, suggestionEngine: "kagi" })).toMatchObject({
    showSuggestions: true,
    suggestionEngine: "kagi",
  });

  expect(readPreferences({ showSuggestions: "yes" }).showSuggestions).toBe(false);
  expect(readPreferences({ suggestionEngine: "constructor" }).suggestionEngine).toBe("google");
  expect(readPreferences({ suggestionEngine: "https://evil.example/" }).suggestionEngine).toBe(
    "google",
  );
});

test("the bookmarks bar is off unless turned on", () => {
  expect(readPreferences(null).showBookmarksBar).toBe(false);
  expect(readPreferences({ showBookmarksBar: true }).showBookmarksBar).toBe(true);
  expect(readPreferences({ showBookmarksBar: "true" }).showBookmarksBar).toBe(false);
});

test("the clock sits above the search field unless moved below it", () => {
  expect(readPreferences(null).clockPosition).toBe("above-search");
  expect(readPreferences({ clockPosition: "below-search" }).clockPosition).toBe("below-search");
  expect(readPreferences({ clockPosition: "below-sites" }).clockPosition).toBe("below-sites");
  expect(readPreferences({ clockPosition: "footer" }).clockPosition).toBe("above-search");
});

test("keeps a valid dark background style", () => {
  expect(readPreferences(null).background).toBe("helium");
  expect(readPreferences({ background: "blend" }).background).toBe("blend");
  expect(readPreferences({ background: "separate" }).background).toBe("helium");
});

test("accepts only a six-digit page color", () => {
  expect(readPreferences({}).pageColor).toBe("");
  expect(readPreferences({ pageColor: "#DDEEFF" }).pageColor).toBe("#ddeeff");
  expect(readPreferences({ backdrop: "shimmer" }).backdrop).toBe("shimmer");
  expect(readPreferences({ pageColor: "transparent" }).pageColor).toBe("");
});

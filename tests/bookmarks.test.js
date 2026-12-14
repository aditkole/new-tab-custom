import { expect, test } from "bun:test";
import { barItems, barNodes } from "../src/lib/bookmarks.js";

const link = (title, url) => ({ title, url });
const folder = (title, children, extra = {}) => ({ title, children, ...extra });

test("reads the bookmarks bar by folder type, or by its id on older browsers", () => {
  const github = link("GitHub", "https://github.com/");
  const other = link("Other", "https://example.com/");

  const typed = [
    {
      children: [
        folder("Other bookmarks", [other], { id: "1", folderType: "other" }),
        folder("Bookmarks bar", [github], { id: "7", folderType: "bookmarks-bar" }),
      ],
    },
  ];

  expect(barNodes(typed)).toEqual([github]);

  const untyped = [
    {
      children: [
        folder("Bookmarks bar", [github], { id: "1" }),
        folder("Other", [other], { id: "2" }),
      ],
    },
  ];

  expect(barNodes(untyped)).toEqual([github]);
  expect(barNodes([])).toEqual([]);
  expect(barNodes(undefined)).toEqual([]);
});

test("joins the entries of several bookmarks bars", () => {
  const first = link("First", "https://first.example/");
  const second = link("Second", "https://second.example/");
  const tree = [
    {
      children: [
        folder("Bar", [first], { id: "1", folderType: "bookmarks-bar" }),
        folder("Account bar", [second], { id: "9", folderType: "bookmarks-bar" }),
      ],
    },
  ];

  expect(barNodes(tree)).toEqual([first, second]);
});

test("keeps website links and the folders that hold them, naming unnamed links", () => {
  const items = barItems([
    link("GitHub", "https://github.com/"),
    link("", "http://localhost:3000/"),
    folder("Work", [
      link("Docs", "https://docs.example/guide"),
      folder("Deep", [link("Wiki", "https://wiki.example/")]),
    ]),
  ]);

  expect(items).toEqual([
    { title: "GitHub", url: "https://github.com/" },
    { title: "localhost", url: "http://localhost:3000/" },
    {
      title: "Work",
      children: [
        { title: "Docs", url: "https://docs.example/guide" },
        { title: "Deep", children: [{ title: "Wiki", url: "https://wiki.example/" }] },
      ],
    },
  ]);
});

test("leaves out bookmarklets, browser pages, and folders without links", () => {
  const items = barItems([
    link("Bookmarklet", "javascript:alert(1)"),
    link("Settings", "chrome://settings/"),
    link("File", "file:///tmp/notes.txt"),
    folder("Empty", []),
    folder("Only scripts", [link("Run", "javascript:void 0")]),
    folder("Nested empty", [folder("Inner", [])]),
  ]);

  expect(items).toEqual([]);
  expect(barItems(undefined)).toEqual([]);
});

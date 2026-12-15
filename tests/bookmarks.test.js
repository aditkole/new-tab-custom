import { expect, test } from "bun:test";
import {
  barFolders,
  barItems,
  barNodes,
  bookmarkFolders,
  folderSites,
} from "../src/lib/bookmarks.js";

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

// A tree like the browser's: a nameless root, the bar and the other bookmarks, all with ids.
const tree = [
  {
    id: "0",
    children: [
      folder(
        "Bookmarks bar",
        [
          { id: "5", ...link("GitHub", "https://github.com/") },
          folder(
            "School",
            [
              { id: "11", ...link("Canvas", "https://canvas.example/") },
              { id: "12", ...link("Bookmarklet", "javascript:void 0") },
              folder("Archive", [{ id: "14", ...link("Old", "https://old.example/") }], {
                id: "13",
              }),
              { id: "15", ...link("", "https://gradescope.example/") },
            ],
            { id: "10" },
          ),
        ],
        { id: "1", folderType: "bookmarks-bar" },
      ),
      folder("Other bookmarks", [], { id: "2", folderType: "other" }),
    ],
  },
];

test("a link keeps its bookmark's id, and the bar is the folder new shortcuts go to", () => {
  expect(barItems(barNodes(tree))[0]).toEqual({
    id: "5",
    title: "GitHub",
    url: "https://github.com/",
  });
  expect(barFolders(tree).map((bar) => bar.id)).toEqual(["1"]);
  expect(barFolders(undefined)).toEqual([]);
});

test("lists every folder, outermost first, with its depth", () => {
  expect(bookmarkFolders(tree)).toEqual([
    { id: "1", title: "Bookmarks bar", depth: 0 },
    { id: "10", title: "School", depth: 1 },
    { id: "13", title: "Archive", depth: 2 },
    { id: "2", title: "Other bookmarks", depth: 0 },
  ]);
  expect(bookmarkFolders(undefined)).toEqual([]);
});

test("a folder gives its name and the website links directly inside it", () => {
  expect(folderSites(tree, "10")).toEqual({
    title: "School",
    sites: [
      { id: "11", title: "Canvas", url: "https://canvas.example/" },
      { id: "15", title: "gradescope.example", url: "https://gradescope.example/" },
    ],
  });
  expect(folderSites(tree, "13").sites).toEqual([
    { id: "14", title: "Old", url: "https://old.example/" },
  ]);
  expect(folderSites(tree, "2")).toEqual({ title: "Other bookmarks", sites: [] });
});

test("a folder that is gone, a link's id, and no choice give no folder", () => {
  expect(folderSites(tree, "99")).toBeNull();
  expect(folderSites(tree, "5")).toBeNull();
  expect(folderSites(tree, "")).toBeNull();
  expect(folderSites(null, "10")).toBeNull();
});

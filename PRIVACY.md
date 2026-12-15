# Privacy

Helium New Tab stores appearance, language, clock, font, and service-icon preferences, and the
addresses and names of sites you pin, in local storage within your browser profile. It also
copies them, except the service-icon choice, to the browser's extension sync storage. If your
browser syncs extension data through your browser account, those preferences and pinned sites
follow you to your other devices; otherwise they stay on this device. Each saved copy also notes when it changed and a random identifier for the device
that changed it, so a device can tell its own older changes from newer ones. The identifier is
created on the device and identifies nothing else. It has no account, analytics, advertising,
telemetry, or backend. It does not collect or transmit browsing history.

The extension makes no external network requests, unless you turn on sharper shortcut icons
as described below. Translations, images, scripts,
and styles ship in the extension; custom fonts must already be installed on your device.

If you choose a **Personal photo**, the extension stores a local copy in your browser profile
and makes a small preview for startup. A still image is kept unchanged, including any
embedded metadata, unless its shorter side is longer than your screen's longer side; such
an image is scaled down to that size, which drops its metadata. Animated images are saved
as a single frame. Neither copy is synced.
Switching to another background keeps the saved copy on this device; selecting **Personal photo**
and choosing **Remove** deletes it. Background choices,
including Shimmer and solid colors, sync with the other appearance settings.

**Customize → Search & shortcuts → Show service icons** is off by default. Turning it on asks for the optional
`favicon` permission, which lets the extension read site icons your browser has already
saved. While you type a recognized bang, the extension looks up the destination's icon in
that local cache, and pinned sites show their icons from it. No icon service or website receives
a request. Bangs with query-dependent hostnames show no icon. Turning on **Show shortcuts**
asks for the same permission, and turns service icons on if you grant it.

**Customize → Search & shortcuts → Sharper shortcut icons** is off by default. While it is on, this page asks
each site among your shortcuts, including bookmarks shown there, for the large icon websites
publish for phone home screens, at `/apple-touch-icon.png` on that site. This is the one case
in which the extension contacts a website by itself: the site receives an ordinary image
request, without a referrer, which can carry that site's own cookies as any request to it from
your browser can. No icon service or other third party is involved. The browser keeps each icon
in its cache for as long as the site allows, so opening another new tab usually asks nobody.
Whether a site had such an icon is kept in memory until the browser closes, so a site without
one is asked once per browser session. Sites without encryption are never asked.

**Customize → Search & shortcuts → Include bookmarks bar** is off by default. Turning it on asks for the optional
`bookmarks` permission, together with `favicon` for the bookmarks' icons. While it is on, the
extension reads your bookmarks bar each time this page opens, and when your bookmarks change,
to show its sites after your shortcuts. Bookmarks are never copied into the extension's storage,
synced, or sent anywhere. The choice stays on this device.

The same permission lets the page change bookmarks, which it does only when you ask: the plus
after your shortcuts saves the address you type as a bookmark on the bookmarks bar, a
shortcut's remove button deletes the bookmark it shows, and **Undo** saves that bookmark
again. Nothing else adds, edits, moves, or deletes a bookmark.

The apps menu's links to Google's apps are part of the extension and contact nothing until
you click one. If you pick a **Bookmarks folder** in the menu, the extension reads your
bookmarks each time the menu opens to list that folder's sites, and the menu's plus and
remove buttons change that folder the same way. Which folder you picked stays on this device.

**Customize → Search & shortcuts → Search suggestions** is off by default. An extension cannot
see which search engine the browser uses, so you choose one under **Suggestions from**. Turning
the setting on asks for permission to reach that one engine's suggestion host and nothing else.
While it is on, the words in the search field are sent to that engine as you type, before you
press Enter, so it can answer with suggestions. The request carries no cookies and no referrer;
the engine still sees your IP address, as it does when you search. A recognized bang, such as
`!yt`, is left out of what is sent, and so is anything that reads as a website address. Bangs
suggested while you type one come from the bundled catalog and send nothing. Answers are kept in
memory until the page closes. Turning the setting off, or choosing another engine, gives the
permission back. The choice stays on this device.

The bang catalog ships with the extension. Maintainers update this snapshot manually
with extension releases. The extension does not download or cache bang catalogs.

When you submit a search, the extension passes your query to the browser's configured
search provider through the `search` permission. Recognized bangs, such as `!yt`, are
resolved using the local catalog and navigate directly to the destination with your
search terms. No external bang lookup or redirect service receives those queries.
Unknown bangs are passed to your configured search provider. Entering a website address
navigates to that website. Those destinations have their own privacy policies. The development
preview uses DuckDuckGo because it does not have access to the browser search API.

Uninstalling the extension removes its stored preferences. To report a privacy concern,
[open an issue](https://github.com/exsesx/helium-new-tab/issues) without including private data.

const flags = { openBasePath: 1, encodeQuery: 4, spaceToPlus: 8 };
const defaultFormat = flags.openBasePath | flags.encodeQuery | flags.spaceToPlus;

// Keep only the fields the resolver reads: service name, aliases, URL template and format flags.
export function compactCatalog(entries) {
  return entries.map(({ s, ts, u, f }) => (f === undefined ? { s, ts, u } : { s, ts, u, f }));
}

// The first bang in the text, without its "!", and the words around it.
export function splitBang(text) {
  const match = /(?:^|\s)!(\S+)/u.exec(text);

  if (!match) {
    return null;
  }

  const query = [
    text.slice(0, match.index).trim(),
    text.slice(match.index + match[0].length).trim(),
  ]
    .filter(Boolean)
    .join(" ");

  return { trigger: match[1], query };
}

// An exact trigger comes first, then the shortest, then by alphabet.
function byClosestTrigger(prefix) {
  return (a, b) =>
    Number(b.trigger === prefix) - Number(a.trigger === prefix) ||
    a.trigger.length - b.trigger.length ||
    a.trigger.localeCompare(b.trigger);
}

// The catalog by trigger: resolve(text) gives a bang's destination, has(trigger) says whether a
// bang exists, and complete(prefix, limit) lists the bangs that start with what was typed.
export function createBangs(catalog) {
  const bangs = new Map();

  for (const entry of catalog) {
    for (const trigger of entry.ts) {
      if (!bangs.has(trigger.toLowerCase())) {
        bangs.set(trigger.toLowerCase(), entry);
      }
    }
  }

  function has(trigger) {
    return bangs.has(trigger.toLowerCase());
  }

  // One row per service, under its closest trigger.
  function complete(typed, limit) {
    const prefix = typed.toLowerCase();
    const matches = [];
    const services = new Set();

    for (const [trigger, entry] of bangs) {
      if (trigger.startsWith(prefix)) {
        matches.push({ trigger, service: entry.s, entry });
      }
    }

    matches.sort(byClosestTrigger(prefix));

    const result = [];

    for (const { trigger, service, entry } of matches) {
      if (services.has(entry)) {
        continue;
      }

      services.add(entry);
      result.push({ trigger, service });

      if (result.length === limit) {
        break;
      }
    }

    return result;
  }

  function resolve(text) {
    const bang = splitBang(text);
    const entry = bang && bangs.get(bang.trigger.toLowerCase());

    if (!entry) {
      return null;
    }

    const { query } = bang;

    try {
      const template = new URL(entry.u);
      const dynamicHost = template.hostname.toLowerCase().includes("{searchterms}");

      if (dynamicHost && !query) {
        return null;
      }

      const format = entry.f ?? defaultFormat;
      let terms = format & flags.encodeQuery ? encodeURIComponent(query) : query;

      if (format & flags.spaceToPlus) {
        terms = terms.replaceAll(format & flags.encodeQuery ? "%20" : " ", "+");
      }

      const url =
        !query && format & flags.openBasePath
          ? new URL("/", template)
          : new URL(entry.u.replaceAll("{searchTerms}", () => terms));

      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hostname.startsWith(".") ||
        url.hostname.includes("..") ||
        (dynamicHost &&
          !url.hostname
            .split(".")
            .every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label)))
      ) {
        return null;
      }

      return {
        url: url.href,
        service: entry.s,
        // Query-derived hostnames never get an icon while the user is still typing.
        siteOrigin: dynamicHost ? "" : template.origin,
      };
    } catch {
      // Some bangs put the query in a hostname, where spaces are invalid.
    }

    return null;
  }

  return { resolve, has, complete };
}

export function createBangResolver(catalog) {
  return createBangs(catalog).resolve;
}

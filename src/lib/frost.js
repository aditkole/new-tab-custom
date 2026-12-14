// The blur behind the page's glass: the search field and the tiles under site icons. The
// browser redoes a blur whenever what lies behind it changes, once for every blurred element,
// and Shimmer changes on every frame. So the page blurs one layer, cut to the shape of all its
// glass, instead of each surface. style.css shows the layer only where there is something to
// soften.
const GLASS = "#search-form, .site-icon.has-favicon";

function roundedRect(x, y, width, height, radius) {
  const right = x + width;
  const bottom = y + height;
  const corner = `A ${radius} ${radius} 0 0 1`;

  return [
    `M ${x + radius} ${y}`,
    `H ${right - radius} ${corner} ${right} ${y + radius}`,
    `V ${bottom - radius} ${corner} ${right - radius} ${bottom}`,
    `H ${x + radius} ${corner} ${x} ${bottom - radius}`,
    `V ${y + radius} ${corner} ${x + radius} ${y} Z`,
  ].join(" ");
}

// Where the glass is inside the container: the smallest box that holds all of it, and the
// outline of each piece measured from that box's corner. A blur is paid for by area, so the
// layer covers this box and no more.
export function glassShape(container) {
  const origin = container.getBoundingClientRect();
  const pieces = [];

  for (const element of container.querySelectorAll(GLASS)) {
    const box = element.getBoundingClientRect();
    const isShown = box.width > 0 && box.height > 0;

    if (isShown) {
      const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;

      pieces.push({ box, radius });
    }
  }

  if (pieces.length === 0) {
    return null;
  }

  const left = Math.min(...pieces.map(({ box }) => box.left));
  const top = Math.min(...pieces.map(({ box }) => box.top));
  const right = Math.max(...pieces.map(({ box }) => box.right));
  const bottom = Math.max(...pieces.map(({ box }) => box.bottom));

  return {
    left: left - origin.left,
    top: top - origin.top,
    width: right - left,
    height: bottom - top,
    path: pieces
      .map(({ box, radius }) =>
        roundedRect(box.left - left, box.top - top, box.width, box.height, radius),
      )
      .join(" "),
  };
}

// Keeps the layer cut to the glass. The shape is measured again only when the layout can have
// changed, never per frame: the container resizes, the pinned sites row changes, or a
// preference on the root element moves things around.
export function createFrost(layer, container, row) {
  let scheduled = 0;

  function cut() {
    const shape = glassShape(container);

    scheduled = 0;

    // Nothing is laid out, as in a hidden tab; the next change measures again.
    if (!shape) {
      return;
    }

    layer.style.left = `${shape.left}px`;
    layer.style.top = `${shape.top}px`;
    layer.style.width = `${shape.width}px`;
    layer.style.height = `${shape.height}px`;
    layer.style.clipPath = `path("${shape.path}")`;
  }

  function schedule() {
    scheduled ||= requestAnimationFrame(cut);
  }

  new ResizeObserver(schedule).observe(container);
  new MutationObserver(schedule).observe(row, {
    attributes: true,
    attributeFilter: ["class", "hidden", "data-expanded"],
    childList: true,
    subtree: true,
  });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true });

  cut();
}

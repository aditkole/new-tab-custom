// A click sets the logo spinning like a fan that was just switched off: fast at once, then a
// long coast to rest. A click while it turns pushes it on. It is one animation the browser
// runs off the main thread, and nothing runs while the logo is still.
const TURN = 360;
// The turns one click adds, and the most a run of clicks can build up.
const PUSH_TURNS = 6;
const MOST_TURNS = 24;
// How long a push takes to come to rest: a base, and more for every turn on the way.
const BASE_TIME = 2600;
const TIME_PER_TURN = 220;
// Most of the turning happens at the start; the last turns take their time.
const COAST = "cubic-bezier(0.08, 0.72, 0.12, 1)";

// Where a push takes the logo from the angle it is at, given where it was already headed. It
// always ends on a whole turn, so it comes to rest the way it started.
export function nextSpin(angle, target) {
  const left = Math.max(0, target - angle);
  const turns = Math.min(MOST_TURNS, Math.floor(left / TURN) + PUSH_TURNS);
  const end = (Math.ceil(angle / TURN) + turns) * TURN;

  return { end, duration: BASE_TIME + (TIME_PER_TURN * (end - angle)) / TURN };
}

export function createLogoSpin(logo, stillness = matchMedia("(prefers-reduced-motion: reduce)")) {
  let animation;
  let target = 0;

  function push() {
    const angle = animation ? Number.parseFloat(getComputedStyle(logo).rotate) || 0 : 0;
    const { end, duration } = nextSpin(angle, animation ? target : 0);
    const spin = logo.animate(
      { rotate: [`${angle}deg`, `${end}deg`] },
      { duration, easing: COAST },
    );

    animation?.cancel();
    animation = spin;
    target = end;

    // At rest the logo is back where it began, so nothing has to be kept.
    spin.addEventListener("finish", () => {
      if (animation === spin) {
        animation = undefined;
      }
    });
  }

  logo.addEventListener("click", () => {
    if (!stillness.matches) {
      push();
    }
  });
}

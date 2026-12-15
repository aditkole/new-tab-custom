import { expect, test } from "bun:test";
import { nextSpin } from "../src/lib/logo-spin.js";

test("a push from rest ends on a whole turn after several turns", () => {
  const { end, duration } = nextSpin(0, 0);

  expect(end).toBeGreaterThanOrEqual(360 * 4);
  expect(end % 360).toBe(0);
  expect(duration).toBeGreaterThan(2000);
});

test("a push while turning carries on past where the logo was headed", () => {
  const first = nextSpin(0, 0);
  const second = nextSpin(500, first.end);

  expect(second.end).toBeGreaterThan(first.end);
  expect(second.end % 360).toBe(0);

  // More turns to go take longer to coast through.
  expect(second.duration).toBeGreaterThan(first.duration);
});

test("a run of pushes builds up to a limit", () => {
  let spin = nextSpin(0, 0);

  for (let push = 0; push < 20; push++) {
    spin = nextSpin(10, spin.end);
  }

  const settled = nextSpin(10, spin.end);

  expect(settled.end).toBe(spin.end);
  expect(settled.end).toBeLessThanOrEqual(360 * 25);
});

test("a push near the end still turns the whole way round", () => {
  const { end } = nextSpin(2150, 2160);

  expect(end - 2150).toBeGreaterThan(360 * 4);
  expect(end % 360).toBe(0);
});

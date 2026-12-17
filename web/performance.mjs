// Run with Node 24 after rebuilding web/dist. No browser or live feeds needed.
import assert from "node:assert/strict";
import { SpotStore } from "./dist/store.js";
import { arcTo, groupByStyle } from "./dist/panels/map.js";

const store = new SpotStore();
const now = 1_800_000_000_000;
const settings = { maxAgeMin: 15, sources: { disabled: false } };
store.replace([
  { rel: "me", t: now - 9 * 60000 },
  { rel: "near", t: now - 14 * 60000 },
  { rel: "me", t: now, src: "disabled" },
]);
for (const minutes of [5, 10, 15]) {
  const config = { ...settings, maxAgeMin: minutes };
  const { spots, recent } = store.displayWindows(config, now);
  assert.deepEqual(spots, store.filtered(config, now));
  assert.deepEqual(recent, store.filtered({ ...config, maxAgeMin: Math.max(minutes, 10) }, now));
  assert.equal(spots === recent, minutes >= 10);
}

const home = { lat: 42, lon: -85 };
const path = i => arcTo(home, 10, i / 100);
const oldest = path(0);
const retained = path(1);
for (let i = 2; i <= 5000; i++) path(i);
assert.equal(path(1), retained);
assert.notEqual(path(0), oldest);

const items = Array.from({ length: 3000 }, (_, i) => ({
  color: ["red", "blue"][i % 2], op: (i % 101) / 100,
}));
assert.deepEqual(groupByStyle(items.slice(0, 3)), [
  { color: "red", op: 0, items: [items[0], items[2]] },
  { color: "blue", op: 0, items: [items[1]] },
]);

store.replace(Array.from({ length: 30000 }, (_, i) => ({
  rel: i % 2 ? "me" : "near", t: now - i * 120,
})));

function bench(name, run) {
  const samples = [];
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    for (let j = 0; j < 100; j++) run();
    samples.push((performance.now() - start) / 100);
  }
  console.log(name, samples.sort((a, b) => a - b)[5].toFixed(3), "ms median");
}

bench("30k spots, two scans", () => {
  store.filtered(settings, now);
  store.filtered(settings, now);
});
bench("30k spots, shared windows", () => store.displayWindows(settings, now));
bench("3k markers, three groupings", () => {
  for (let i = 0; i < 3; i++) groupByStyle(items);
});
bench("3k markers, shared grouping", () => groupByStyle(items));

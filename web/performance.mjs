import { pageStarts } from "./dist/panels/needed.js";
import { compactGrid, gridFor } from "./dist/layout.js";
// Run with Node 24 after rebuilding web/dist. No browser or live feeds needed.
import assert from "node:assert/strict";
import { SpotStore } from "./dist/store.js";
import { arcTo, groupByStyle } from "./dist/map/geometry.js";

import { projection } from "./dist/map/projection.js";

const world = projection({}, 1920, 1080, { zoom: 0 });
assert.equal(world.copies.length, 3);
assert.equal(world.Xw(-179), world.Xw(181));
const zoom = projection({ lat: 42, lon: -85 }, 1920, 1080, { zoom: 2, center: "home" });
assert.equal(zoom.Xw(-85), 960);
assert.equal(zoom.copies.length, 1);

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


// Cross the retention limit and multiple compaction boundaries.
const live = new SpotStore();
for (let batch = 0; batch < 350; batch++) {
  live.add(Array.from({ length: 100 }, (_, i) => ({ t: now, id: batch * 100 + i, rel: "me" })));
}
assert.equal(live.size, 30000);
assert.equal(live.ratePerMin, 35000);
const kept = live.filtered(settings, now);
assert.equal(kept.length, 30000);
assert.equal(kept.at(-1).id, 5000);
assert.equal(kept[0].id, 34999);
live.prune(Math.max(Date.now(), now) + 3600001);
assert.equal(live.size, 0);
assert.equal(live.ratePerMin, 0);

// Every preset must produce a rectangular CSS grid with a single map.
for (const preset of ["wall","map","balanced","spots"]) {
  const visible = ["dedx","needed","log","mySignal","openings","space"];
  const { areas } = gridFor(preset, visible, 1366, 680, 14);
  assert.ok(areas.every(row => row.length === areas[0].length));
  for (const key of preset === "map" ? ["map"] : ["map", ...visible]) {
    const rows = areas.filter(row => row.includes(key));
    assert.ok(rows.length);
    const column = rows[0].indexOf(key);
    assert.ok(rows.every(row => row.indexOf(key) === column));
    const start = areas.indexOf(rows[0]);
    assert.deepEqual(areas.slice(start, start+rows.length), rows);
  }
}

// Wall paging includes wrapped country names and a short final page.
assert.deepEqual(pageStarts([20, 40, 20, 20, 40], 60), [0, 2, 4]);
assert.deepEqual(pageStarts([20, 20], 40), [0]);
assert.deepEqual(pageStarts([90, 15, 15], 30), [0, 1]);

// Every combination of plugin and panel settings must produce a valid
// rectangular CSS grid with the map and exactly the enabled panels.
const piPanels = ["dedx","needed","log","mySignal","openings","space"];
for (let mask = 0; mask < 64; mask++) {
  const enabled = piPanels.filter((_, i) => mask & (1 << i));
  const { areas } = compactGrid(enabled);
  assert.deepEqual(new Set(areas.flat()), new Set(["map", ...enabled]));
  for (const id of ["map", ...enabled]) {
    const rows = areas.filter(row => row.includes(id));
    const start = areas.indexOf(rows[0]);
    const left = rows[0].indexOf(id);
    const right = rows[0].lastIndexOf(id);
    rows.forEach((row, i) => {
      assert.equal(areas[start + i], row);
      assert.equal(row.indexOf(id), left);
      assert.equal(row.lastIndexOf(id), right);
      assert.ok(row.slice(left, right + 1).every(cell => cell === id));
    });
  }
}

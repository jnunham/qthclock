import { labels, display, localMode, screenLayout } from "./display.js";
import "./auth.js"; // first: lets any request ask for the admin password
import { fetchSettings, mergeSettings, saveSettings, urlOverrides } from "./settings.js";
import { SpotStore } from "./store.js";
import { connectStream } from "./stream.js";
import { initDrawer } from "./drawer.js";
import { TopBar } from "./panels/topbar.js";
import { initUpdates } from "./updates.js";
import { WorldMap, MAX_ZOOM_STEPS } from "./panels/map.js";
import { DeDx } from "./panels/dedx.js";
import { BandSummary } from "./panels/bandsummary.js";
import { Openings } from "./panels/openings.js";
import { showSetup } from "./setup.js";
import { QSOPanel } from "./panels/qsos.js";
import { NeededPanel } from "./panels/needed.js";
import { modeGroup } from "./bands.js";
import { SpaceWeather } from "./panels/space.js";
import { setUnits } from "./astro.js";
import { gridFor } from "./layout.js";
/** A station you click stays the DX this long, then the display goes back to your last QSO. */
const MANUAL_HOLD_MS = 3 * 60_000;
/** Your last Wavelog QSO is shown as the DX for this long. */
const LAST_QSO_MS = 2 * 60 * 60_000;
/** "On air" looks at spots of you from the last 10 minutes. */
const ON_AIR_MS = 10 * 60_000;
/**
 * Work out the band and mode you're on from who's hearing you, like HamSpotter
 * or HamAlert: the band/mode with the most spots of you, counting the last
 * 5 minutes fully and the 5 before that at a third.
 */
function onAirFrom(spots, now) {
    const score = new Map();
    for (const s of spots) {
        if (s.rel !== "me" || !s.b || now - s.t > ON_AIR_MS)
            continue;
        const mode = modeGroup(s.m);
        const key = s.b + "|" + mode;
        const e = score.get(key) ?? { band: s.b, mode, w: 0, last: 0, count: 0 };
        e.w += now - s.t < ON_AIR_MS / 2 ? 1 : 1 / 3;
        e.last = Math.max(e.last, s.t);
        e.count++;
        score.set(key, e);
    }
    let best;
    for (const e of score.values())
        if (!best || e.w > best.w)
            best = e;
    return best && { band: best.band, mode: best.mode, last: best.last, count: best.count };
}
// On a Raspberry Pi (or any ARM Linux browser), skip the purely decorative
// effects some themes use (glows, scanline overlay, blinking cursors, glow
// around the map): each makes every repaint costlier there. ?effects=full
// keeps them; ?effects=light drops them anywhere.
const armLinux = /Linux (aarch64|armv\d|arm64)|Raspbian/i.test(navigator.userAgent + " " + navigator.platform);
const compact = new URLSearchParams(location.search).get("compact");
function lowPowerDisplay() {
    const want = new URLSearchParams(location.search).get("effects");
    if (want === "full")
        return false;
    if (want === "light")
        return true;
    return armLinux;
}
async function main() {
    if (lowPowerDisplay())
        document.documentElement.dataset.effects = "light";
    window.qthclockStarted = true;
    try {
        sessionStorage.removeItem("qthclockRetry");
    }
    catch { /* ignore */ }
    const cfg = await fetch("api/config").then((r) => r.json());
    if (!cfg.configured && !cfg.demo) {
        await showSetup(cfg, true); // reloads the page once saved
        return;
    }
    // Shared settings (from the server) + this screen's URL overrides.
    const overrides = urlOverrides();
    let shared = await fetchSettings();
    let settings = { ...shared, ...overrides };
    const get = () => settings;
    const store = new SpotStore();
    let solar;
    let connected = false;
    let qsos = [];
    let wavelog;
    let dxhunter;
    let manual;
    const topbar = new TopBar(document.getElementById("topbar"), cfg, get);
    initUpdates(document.getElementById("topbar"));
    const map = new WorldMap(document.getElementById("map"), cfg, get);
    const dedx = new DeDx(cfg);
    const mySignal = new BandSummary("me", "My signal · who hears me", cfg.callsign ? "Nobody has reported you yet. Call CQ on FT8, or check RBN for CW." : 'Set your callsign in Settings (⚙ › Station).');
    const openings = new Openings(cfg);
    const space = new SpaceWeather(cfg);
    const qsoPanel = new QSOPanel(cfg);
    const needed = new NeededPanel(cfg);
    const legendNeed = document.querySelector("#legend .leg-need");
    if (legendNeed)
        legendNeed.hidden = !cfg.dxhunter;
    const side = document.getElementById("side");
    const sideItems = [
        [dedx, "dedx"], [needed, "needed"], [qsoPanel, "log"], [mySignal, "mySignal"], [openings, "openings"], [space, "space"],
    ];
    for (const [p] of sideItems)
        side.append(p.el);
    const ids = [[dedx, "dedx"], [needed, "needed"], [qsoPanel, "log"], [mySignal, "mySignal"], [openings, "openings"], [space, "space"]];
    const tabs = document.createElement("nav");
    tabs.id = "panelTabs";
    tabs.setAttribute("aria-label", "Display panel");
    document.getElementById("app").append(tabs);
    let selected = "openings";
    const buttons = new Map(ids.map(([, id]) => {
        const button = document.createElement("button");
        button.textContent = labels[id];
        button.onclick = () => { selected = id; applyLayout(); refresh(); };
        return [id, button];
    }));
    let quiet = true;
    const applyLayout = () => {
        const root = document.documentElement;
        const mode = localMode();
        root.dataset.mode = mode;
        const small = mode !== "Mobile" && innerWidth > innerHeight && innerWidth >= 640 &&
            (compact === "1" || (compact !== "0" && armLinux && innerWidth <= 1280 && innerHeight <= 800));
        root.toggleAttribute("data-compact", small);
        root.dataset.theme = mode === "Night" ? "night" : settings.theme;
        setUnits(settings.units);
        root.style.setProperty("--scale", String(settings.scale));
        const visible = ids
            // Plugin panels only appear when their plugin is on.
            .filter(([, id]) => settings.show[id] && (id !== "needed" || cfg.dxhunter) && (id !== "log" || cfg.wavelog))
            .map(([, id]) => id);
        const body = document.getElementById("body");
        const remPx = parseFloat(getComputedStyle(root).fontSize) || 16;
        const preset = mode === "Map" ? "map" : mode === "Wall" ? "wall" :
            mode === "Operating" ? "spots" : mode === "Default" ? settings.preset : "balanced";
        root.dataset.layout = preset;
        const order = screenLayout(visible);
        const choices = small && preset !== "map" ? order : [];
        tabs.hidden = !choices.length;
        if (choices.length) {
            if (!choices.includes(selected))
                selected = choices[0];
            const controls = choices.map(id => {
                const button = buttons.get(id);
                button.setAttribute("aria-pressed", String(id === selected));
                return button;
            });
            if (tabs.children.length !== controls.length || controls.some((b, i) => tabs.children[i] !== b))
                tabs.replaceChildren(...controls);
        }
        const g = choices.length ? {
            columns: "minmax(0,1fr) 39%", rows: "minmax(0,1fr)", areas: [["map", selected]]
        } : gridFor(preset, order, body.clientWidth || window.innerWidth, body.clientHeight || window.innerHeight * 0.9, remPx);
        if (mode !== "Custom" && preset === "balanced" && g.areas.length === 12) {
            // Hand unused rows to the log and needed list on quiet bands.
            if (quiet)
                g.areas[9][2] = "log";
            if ((dxhunter?.spots?.length ?? 0) > 4 && quiet)
                g.areas[6][2] = "needed";
        }
        if (!small && mode === "Custom" && order.length) {
            g.columns = "minmax(0,1fr) minmax(0,1fr) minmax(21rem,32%)";
            const right = order.slice(0, 4);
            const bottom = order.slice(4);
            const n = right.length;
            const total = 3 * n;
            g.rows = "repeat(" + total + ",minmax(0,1fr))";
            g.areas = Array.from({ length: total }, (_, i) => [
                ...(bottom.length && i >= 2 * n ? [bottom[0], bottom[1] || bottom[0]] : ["map", "map"]),
                right[Math.floor(i / 3)]
            ]);
        }
        body.style.gridTemplateColumns = g.columns;
        body.style.gridTemplateRows = g.rows;
        body.style.gridTemplateAreas = g.areas.map((r) => `"${r.join(" ")}"`).join(" ");
        for (const [panel, id] of ids) {
            panel.el.hidden = !g.areas.some((r) => r.includes(id));
            panel.el.style.gridArea = id;
            panel.el.style.order = String(mode === "Custom" ? order.indexOf(id) + 1 :
                ["needed", "openings", "dedx", "mySignal", "space", "log"].indexOf(id) + 1);
        }
        document.getElementById("map-wrap").style.gridArea = "map";
    };
    window.addEventListener("resize", () => { applyLayout(); refresh(); });
    applyLayout();
    const applyShared = (s) => {
        shared = s;
        settings = { ...shared, ...overrides };
        applyLayout();
        refresh();
    };
    /** Save a settings change: shared with every screen, except this screen's URL overrides. */
    const commit = (s) => {
        const toSave = { ...s };
        for (const k of Object.keys(overrides))
            toSave[k] = shared[k];
        applyShared(toSave);
        saveSettings(toSave);
    };
    initDrawer(cfg, get, () => showSetup(cfg, false), commit);
    initMapControls(get, commit);
    let radioDirty = true;
    connectStream({
        snapshot: (list) => { store.replace(list); radioDirty = true; },
        spots: (batch) => { store.add(batch); radioDirty = true; },
        solar: (s) => { solar = s; radioDirty = true; },
        qsos: (q) => {
            qsos = q;
            refresh();
        },
        wavelog: (w) => {
            wavelog = w;
            const on = !w.off || cfg.demo;
            if (on !== cfg.wavelog) {
                cfg.wavelog = on;
                applyLayout();
            }
            refresh();
        },
        dxhunter: (d) => {
            dxhunter = d;
            // Plugins are switched on/off from the UI: show or hide the panel live.
            const on = !d.off;
            if (on !== !!cfg.dxhunter) {
                cfg.dxhunter = on;
                if (legendNeed)
                    legendNeed.hidden = !on;
            }
            applyLayout();
            refresh();
        },
        settings: (s) => {
            // Another screen (e.g. your phone) changed the settings.
            if (JSON.stringify(s) !== JSON.stringify(shared))
                applyShared(mergeSettings(s));
        },
        status: async (ok) => {
            connected = ok;
            radioDirty = true;
            // Hands-off updates: if the server restarted (e.g. after a git pull),
            // reload so the monitor runs the new version without anyone touching it.
            if (ok) {
                const now = await fetch("api/config").then((r) => r.json()).catch(() => undefined);
                if (now && now.boot !== cfg.boot)
                    location.reload();
            }
        },
    });
    const select = (sel) => {
        controls.show(sel);
        manual = sel ? { sel: { ...sel, reason: "manual" }, at: Date.now() } : undefined;
        refresh();
    };
    const controls = display(cfg, map, applyLayout, refresh, select);
    // Calm display: the clock ticks every second; the map and panels redraw
    // every few seconds (or right away when you change something).
    const SLOW_MS = 5000;
    const panels = [map, ...sideItems.map(([p]) => p)];
    let lastTick = 0, lastSlow = 0;
    const tick = (force = false) => {
        const now = Date.now();
        if (!force && now - lastTick < 1000)
            return;
        lastTick = now;
        const slow = force || now - lastSlow >= SLOW_MS;
        if (!topbar.el.hidden)
            topbar.clock(now);
        // Quiet second: avoid rebuilding arrays and radio summaries for a clock tick.
        if (!slow && !radioDirty)
            return;
        radioDirty = false;
        store.prune(now);
        // Band/mode you're on, from your own spots; the display follows it.
        const { spots, recent } = store.displayWindows(settings, now);
        const onAir = onAirFrom(recent, now);
        const active = settings.followRadio && onAir ? { band: onAir.band, mode: onAir.mode } : undefined;
        // DX: a station you clicked (for a few minutes), else your last QSO.
        if (manual && now - manual.at > MANUAL_HOLD_MS)
            manual = undefined;
        const q = qsos[0];
        // The last QSO is the DX even when its location is unknown; it then
        // just isn't put on the map.
        const last = q && now - q.t < LAST_QSO_MS
            ? {
                call: q.call, reason: "last",
                ...(q.loc && q.lat != null && q.lon != null ? { lat: q.lat, lon: q.lon } : {}),
                grid: q.loc === "spot" ? q.spotGrid : q.loc === "grid" ? q.grid : undefined,
                gridFrom: q.loc === "spot" ? "spot" : q.loc === "grid" ? "log" : undefined,
            }
            : undefined;
        const dx = manual?.sel || last;
        const ctx = {
            now, spots, allCount: store.size, ratePerMin: store.ratePerMin,
            solar, connected, dx, select, qsos, wavelog, dxhunter, onAir, active,
        };
        if (slow) {
            const bands = new Set();
            for (const spot of spots) {
                if (spot.rel === "me")
                    bands.add(spot.b);
                if (bands.size > 2)
                    break;
            }
            const nowQuiet = bands.size <= 2;
            if (quiet !== nowQuiet) {
                quiet = nowQuiet;
                applyLayout();
            }
        }
        controls.update(ctx);
        run(topbar, ctx);
        if (slow) {
            lastSlow = now;
            // The rest one panel per animation frame (see drain), newest data wins.
            pending = { ctx, queue: panels.filter((p) => !p.el.hidden) };
            if (!draining) {
                draining = true;
                requestAnimationFrame(drain);
            }
        }
    };
    // Smooth display, even on a Raspberry Pi: redrawing every panel in one go
    // blocks the screen long enough to see it stutter. Panels are drawn one
    // per frame instead (several if they're quick), so the browser can paint
    // in between, and morph() (dom.ts) only touches what changed.
    let pending;
    let draining = false;
    function run(p, ctx) {
        if (p.el.hidden)
            return;
        try {
            p.update(ctx);
        }
        catch (e) {
            console.error("panel update failed", e);
        }
    }
    function drain() {
        const start = performance.now();
        while (pending?.queue.length) {
            run(pending.queue.shift(), pending.ctx);
            if (performance.now() - start > 6)
                break;
        }
        if (pending?.queue.length)
            requestAnimationFrame(drain);
        else
            draining = false;
    }
    // Several things arriving together (QSOs, DX Hunter, a click) make one
    // redraw, not several back to back.
    let soon = 0;
    function refresh() {
        if (!soon)
            soon = window.setTimeout(() => { soon = 0; tick(true); }, 120);
    }
    setInterval(() => tick(), 250);
    tick(true);
}
/** Zoom buttons on the map. They fade out with the mouse, like the gear. */
function initMapControls(get, commit) {
    const box = document.createElement("div");
    box.id = "mapctl";
    box.innerHTML = `
    <button data-z="in" title="Zoom in">+</button>
    <button data-z="out" title="Zoom out">−</button>
    <button data-z="world" title="Whole world">⌂</button>`;
    document.getElementById("map-wrap").append(box);
    box.addEventListener("click", (e) => {
        const z = e.target.dataset.z;
        if (!z)
            return;
        const s = structuredClone(get());
        if (z === "in")
            s.map.zoom = Math.min(MAX_ZOOM_STEPS, s.map.zoom + 0.5);
        if (z === "out")
            s.map.zoom = Math.max(0, s.map.zoom - 0.5);
        if (z === "world")
            s.map.zoom = 0;
        commit(s);
    });
}
main().catch((e) => {
    document.body.innerHTML = `<pre style="color:#f88;padding:2rem">QTHClock failed to start:\n${e}</pre>`;
});
//# sourceMappingURL=main.js.map
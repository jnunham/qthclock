import { MAX_ZOOM_STEPS } from "./panels/map.js";
import { bearing, distanceKm, km } from "./astro.js";
import { BANDS } from "./bands.js";
export const labels = { needed: "Needed DX", dedx: "Station & DX", log: "Log", mySignal: "My signal", openings: "Bands", space: "Weather" };
const prefs = JSON.parse(localStorage.getItem("qth.screen") || "{}");
const save = () => localStorage.setItem("qth.screen", JSON.stringify(prefs));
const id = (key) => document.getElementById(key);
const make = (tag, text = "") => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
};
function button(text, action) {
    const b = make("button", text);
    b.onclick = action;
    return b;
}
function hunter() {
    try {
        const u = new URL(prefs.hunter);
        if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password)
            return u;
    }
    catch { /* no companion configured */ }
}
export function screenLayout(visible) {
    const order = prefs.order || [];
    return prefs.mode === "Custom" ? [...new Set([...order, ...visible])].filter(x => visible.includes(x)) : visible;
}
export function localMode() { return prefs.mode || "Default"; }
export function display(cfg, map, layout, refresh, select) {
    let ctx, linked = window.opener;
    const modal = make("dialog");
    modal.id = "screenDialog";
    document.body.append(modal);
    function open(title) {
        const close = button("×", () => modal.close());
        close.setAttribute("aria-label", "Close");
        close.className = "screenClose";
        modal.replaceChildren(close, make("h2", title));
        if (!modal.open)
            modal.showModal();
    }
    const strip = make("nav");
    strip.id = "jump";
    const panels = Array.from(document.querySelectorAll("#side > .panel"));
    const redraw = () => { layout(); refresh(); };
    let drag = "";
    function move(from, to) {
        const keys = screenLayout(panels.map(p => p.dataset.panel));
        const i = keys.indexOf(from), j = keys.indexOf(to);
        if (i < 0 || j < 0 || i === j)
            return;
        keys.splice(j, 0, ...keys.splice(i, 1));
        prefs.order = keys;
        prefs.mode = "Custom";
        save();
        redraw();
    }
    function settings() {
        open("This display");
        modal.append(make("p", "Saved in this browser. Default follows the station layout. Use the gear for shared settings."));
        const modes = make("div");
        for (const mode of ["Default", "Desktop", "Wall", "Operating", "Map", "Night", "Mobile", "Custom"]) {
            const b = button(mode, () => { prefs.mode = mode; save(); redraw(); settings(); });
            b.setAttribute("aria-pressed", String(localMode() === mode));
            modes.append(b);
        }
        modal.append(modes, button("Station feeds", status), make("h3", "Custom panel order"), make("p", "Drag a panel or move it up. Only enabled panels appear."));
        const order = screenLayout(panels.map(p => p.dataset.panel));
        order.forEach((key, i) => {
            const row = make("div", labels[key]);
            row.className = "orderItem";
            row.draggable = true;
            row.ondragstart = () => drag = key;
            row.ondragover = e => e.preventDefault();
            row.ondrop = e => { e.preventDefault(); move(drag, key); settings(); };
            if (i)
                row.append(button("↑ Move up", () => { move(key, order[i - 1]); settings(); }));
            modal.append(row);
        });
        const input = make("input");
        input.type = "url";
        input.placeholder = "https://station:8096";
        input.value = prefs.hunter || "";
        input.setAttribute("aria-label", "Trusted DX Hunter URL");
        modal.append(make("h3", "Trusted DX Hunter URL"), input, button("Save address", () => {
            const before = prefs.hunter;
            prefs.hunter = input.value.trim();
            if (prefs.hunter && !hunter()) {
                prefs.hunter = before;
                input.setCustomValidity("Use an HTTP or HTTPS address without credentials.");
                input.reportValidity();
                input.oninput = () => input.setCustomValidity("");
                return;
            }
            save();
            modal.close();
        }));
    }
    function status() {
        open("Station feeds");
        const now = Date.now();
        function line(name, enabled, at, error) {
            const age = at ? Math.max(0, Math.floor((now - at) / 60000)) : null;
            const state = !enabled ? "Disabled" : error ? "Disconnected" : age == null ? "Waiting" :
                age > 30 ? "Stale" : age > 10 ? "Delayed" : "Live";
            modal.append(make("h3", name + " · " + state), make("p", error || (age == null ? "No recent reading" : "Last update " + age + " min ago")));
        }
        line("Display stream", true, ctx?.connected ? now : undefined, ctx?.connected ? "" : "Reconnecting to QTHClock");
        line("DX Hunter", !!cfg.dxhunter, ctx?.dxhunter?.at, ctx?.dxhunter?.error);
        line("Wavelog", cfg.wavelog, ctx?.wavelog?.at, ctx?.wavelog?.error);
        line("Space weather", true, ctx?.solar?.updated);
        line("Ionosphere", true, ctx?.solar?.ionoMap?.at || ctx?.solar?.iono?.at);
        if (cfg.feeds)
            for (const [name, src, on] of [["PSK Reporter", "pskr", cfg.feeds.pskreporter], ["RBN", "rbn", cfg.feeds.rbn], ["Cluster", "cluster", cfg.feeds.cluster]])
                line(name, on, ctx?.spots.find(s => s.src === src)?.t);
        modal.append(make("p", "Spot times reflect visible reports. Quiet bands and filters can hide activity. Check sources under Station and test integrations under Plugins."));
    }
    const statusEl = document.querySelector("#topbar .status");
    statusEl.tabIndex = 0;
    statusEl.setAttribute("role", "button");
    statusEl.onclick = status;
    statusEl.onkeydown = e => { if (e.key === "Enter" || e.key === " ")
        status(); };
    const displayButton = button("Display", settings);
    displayButton.id = "displayMenu";
    id("topbar").append(displayButton);
    const expand = (panel) => {
        const active = panel.classList.contains("expanded");
        document.querySelector(".expanded")?.classList.remove("expanded");
        if (!active)
            panel.classList.add("expanded");
        refresh();
    };
    for (const panel of [id("map-wrap"), ...panels]) {
        const key = panel.style.gridArea.split(" ")[0];
        const name = labels[key] || "Map";
        const b = button("⛶", () => expand(panel));
        b.className = "enlarge";
        b.title = "Expand or restore " + name;
        b.setAttribute("aria-label", b.title);
        // Some panels replace their children on refresh.
        if (key !== "dedx")
            panel.append(b);
        else
            panel.addEventListener("click", e => { if (e.target.closest(".expand-de"))
                expand(panel); });
        panel.dataset.panel = key;
        if (["map", "needed", "openings", "log", "space"].includes(key)) {
            const jump = button(key === "needed" ? "DX" : name, () => panel.scrollIntoView({ behavior: "smooth" }));
            jump.dataset.jump = key;
            strip.append(jump);
        }
        if (panel !== id("map-wrap")) {
            panel.draggable = true;
            panel.ondragstart = () => drag = key;
            panel.ondragover = e => e.preventDefault();
            panel.ondrop = e => { e.preventDefault(); move(drag, key); };
        }
    }
    strip.append(button("Feeds", status));
    document.body.append(strip);
    document.addEventListener("keydown", e => {
        if (e.key === "Escape" && !modal.open) {
            document.querySelector(".expanded")?.classList.remove("expanded");
            refresh();
        }
    });
    const card = make("aside");
    card.id = "selection";
    card.hidden = true;
    document.body.append(card);
    function show(pick) {
        card.hidden = !pick;
        if (!pick) {
            map.focus = undefined;
            return;
        }
        if (map.focus && map.focus.call !== pick.call)
            map.focus = undefined;
        const s = pick.needed || pick.spot;
        const close = button("×", () => select(undefined));
        close.setAttribute("aria-label", "Clear selection");
        close.className = "screenClose";
        card.replaceChildren(close, make("strong", pick.call), make("p", [pick.place || pick.grid, pick.approx && "Approximate location"].filter(Boolean).join(" · ")));
        if (s) {
            const summary = make("p", [s.f.toFixed(2) + " kHz", s.b, s.m, s.snr != null && s.snr + " dB", s.de].filter(Boolean).join(" · "));
            const age = make("span");
            age.dataset.spotted = String(s.t);
            summary.append(age);
            card.append(summary);
        }
        const { lat, lon } = pick;
        if (lat != null && lon != null) {
            if (cfg.lat != null && cfg.lon != null)
                card.append(make("p", km(distanceKm(cfg.lat, cfg.lon, lat, lon)) + " · " + Math.round(bearing(cfg.lat, cfg.lon, lat, lon)) + "°"));
            card.append(button("Center map", () => { map.focus = pick; id("map-wrap").scrollIntoView({ block: "nearest" }); refresh(); }));
        }
        card.append(button("View in DX Hunter", () => {
            const u = hunter();
            if (!u)
                return settings();
            u.hash = new URLSearchParams({ call: pick.call, band: s?.b || "", mode: s?.m || "" }).toString();
            linked = window.open(u.href, "stationHunter");
        }));
    }
    function fromHunter() {
        const params = new URLSearchParams(location.hash.slice(1));
        const call = params.get("call");
        if (!call || !/^[A-Z0-9/]{2,24}$/i.test(call))
            return;
        const lat = Number(params.get("lat")), lon = Number(params.get("lon"));
        const exact = ctx?.dxhunter?.spots?.find(s => s.call === call && s.b === params.get("band"));
        const valid = params.get("lat") && params.get("lon") && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        select({ call, approx: "country", needed: exact, place: exact?.entity, lat: exact?.lat ?? (valid ? lat : undefined), lon: exact?.lon ?? (valid ? lon : undefined) });
        if (!exact && params.get("band"))
            card.append(make("p", [params.get("band"), params.get("mode"), params.get("f") + " kHz"].join(" · ")));
        history.replaceState(null, "", location.pathname + location.search);
    }
    addEventListener("hashchange", fromHunter);
    setTimeout(fromHunter, 300);
    const isolate = make("select");
    isolate.setAttribute("aria-label", "Isolate map band");
    isolate.add(new Option("All bands", ""));
    BANDS.forEach(b => isolate.add(new Option(b, b)));
    isolate.onchange = () => { map.isolate = isolate.value; refresh(); };
    id("mapctl").append(isolate);
    const canvas = id("map").querySelector("canvas");
    let lastZoom = 0;
    function zoom(direction) {
        if (Date.now() - lastZoom < 160)
            return;
        lastZoom = Date.now();
        map.zoom = Math.min(MAX_ZOOM_STEPS, Math.max(0, (map.zoom ?? 0) + (direction === "in" ? 0.5 : -0.5)));
        refresh();
    }
    canvas.addEventListener("wheel", e => {
        if (innerWidth < 900 && !e.ctrlKey)
            return;
        e.preventDefault();
        zoom(e.deltaY < 0 ? "in" : "out");
    }, { passive: false });
    let span = 0;
    canvas.addEventListener("touchmove", e => {
        if (e.touches.length !== 2)
            return;
        e.preventDefault();
        const [a, b] = Array.from(e.touches), distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (span && Math.abs(distance - span) > 35) {
            zoom(distance > span ? "in" : "out");
            span = distance;
        }
        if (!span)
            span = distance;
    }, { passive: false });
    canvas.ontouchend = () => span = 0;
    id("mapctl").addEventListener("click", e => { if (e.target.dataset.z)
        map.zoom = undefined; if (e.target.dataset.z === "world") {
        map.focus = undefined;
        refresh();
    } });
    const bands = document.querySelector(".openings");
    bands.onclick = e => {
        const value = e.target.closest("[data-isolate]")?.dataset.isolate;
        if (value) {
            isolate.value = value === map.isolate ? "" : value;
            map.isolate = isolate.value;
            refresh();
        }
    };
    bands.onkeydown = e => { if (e.key === "Enter")
        e.target.click(); };
    const needed = document.querySelector(".needed");
    needed.onmouseover = e => {
        const call = e.target.closest("[data-call]")?.dataset.call || "";
        if (call !== map.hovering) {
            map.hovering = call;
            refresh();
        }
    };
    needed.onmouseleave = () => { map.hovering = ""; refresh(); };
    return { show, update(next) {
            ctx = next;
            const age = card.querySelector("[data-spotted]");
            if (age)
                age.textContent = " · " + Math.max(0, Math.floor((next.now - Number(age.dataset.spotted)) / 1000)) + "s ago";
            if (!ctx.dx || ctx.dx.reason !== "manual") {
                card.hidden = true;
                map.focus = undefined;
            }
            if (linked && !linked.closed) {
                const target = hunter();
                if (target)
                    linked.postMessage({ type: "qth-band", band: next.onAir?.band || "" }, target.origin);
            }
            for (const b of strip.querySelectorAll("[data-jump]"))
                b.hidden = !!document.querySelector('[data-panel="' + b.dataset.jump + '"]')?.hidden;
        } };
}
//# sourceMappingURL=display.js.map
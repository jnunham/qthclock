import { changePassword, signOut } from "./auth.js";
import { PRESETS, THEMES } from "./settings.js";
import { onUpdateStatus, refreshUpdates, showUpdateDialog } from "./updates.js";
import { PLUGIN_INFO, fetchPlugins, isSetUp, setEnabled, showPluginSetup } from "./plugins.js";
/**
 * The settings drawer. Kept to one short screen: layout, panels, text size,
 * theme, map and plugins.
 * Returns a function that opens the drawer.
 */
export function initDrawer(cfg, get, editStation, set) {
    const gear = document.getElementById("gear");
    const drawer = document.getElementById("drawer");
    const render = () => {
        const s = get();
        const checkbox = (key, label) => `<label class="check"><input type="checkbox" data-show="${key}" ${s.show[key] ? "checked" : ""}> ${label}</label>`;
        drawer.innerHTML = `
      <div class="drawer-head"><h2>Settings <span class="muted small">apply to every screen</span></h2><button class="close" aria-label="Close">✕</button></div>
      <button class="station">Station: <b>${cfg.callsign}</b> ${cfg.grid} · spot sources · change…</button>

      <div class="autostart" hidden>
        <h3>Windows</h3>
        <label class="check"><input type="checkbox" data-autostart> Start QTHClock when I log in to Windows</label>
      </div>

      <div class="updates" hidden>
        <h3>Updates</h3>
        <div class="plugin"><span class="uver muted small"></span><button data-update="check">Check now</button><button data-update="open" hidden>Update…</button></div>
      </div>

      <h3>Security</h3>
      <div class="plugin"><span class="muted small">Changes need the admin password</span><button data-auth="change">Change password</button><button data-auth="out">Sign out</button></div>

      <h3>Plugins</h3>
      <div class="plugins"><span class="muted small">Loading…</span></div>

      <h3>Layout</h3>
      <div class="seg">${Object.entries(PRESETS).map(([k, p]) => `<button data-preset="${k}" class="${s.preset === k ? "on" : ""}">${p.label}</button>`).join("")}</div>

      <h3>Panels</h3>
      <div class="checks">
        ${checkbox("clock", "Clock")}${checkbox("space", "Space weather")}
        ${checkbox("dedx", "DE / DX")}${checkbox("mySignal", "My signal")}
        ${checkbox("openings", "Band openings")}${checkbox("log", "QSOs (Wavelog plugin)")}
        ${checkbox("needed", "DXCC needed (DX Hunter plugin)")}
        ${checkbox("arcs", "Lines to stations hearing me")}
        ${checkbox("grayline", "Gray line")}${checkbox("solar", "Solar numbers in top bar")}
      </div>

      <h3>Map zoom <span class="muted">${s.map.zoom === 0 ? "whole world" : `+${s.map.zoom}`}</span></h3>
      <div class="seg">
        <button data-mapzoom="out">− Out</button>
        <button data-mapzoom="world" class="${s.map.zoom === 0 ? "on" : ""}">Whole world</button>
        <button data-mapzoom="in">In +</button>
      </div>
      <div class="seg" style="margin-top:0.3rem">
        <button data-mapcenter="home" class="${s.map.center === "home" ? "on" : ""}">Centre on my QTH</button>
        <button data-mapcenter="world" class="${s.map.center === "world" ? "on" : ""}">Centre on world</button>
      </div>
      <h3>Map style</h3>
      <div class="seg">
        <button data-mapstyle="theme" class="${s.map.style !== "classic" ? "on" : ""}">Match theme</button>
        <button data-mapstyle="classic" class="${s.map.style === "classic" ? "on" : ""}">Classic wall map</button>
      </div>

      <h3>Distances</h3>
      <div class="seg">
        <button data-units="mi" class="${s.units === "mi" ? "on" : ""}">Miles</button>
        <button data-units="km" class="${s.units === "km" ? "on" : ""}">Kilometres</button>
      </div>

      <h3>Text size <span class="muted" data-scale-label>${Math.round(s.scale * 100)}%</span></h3>
      <input type="range" min="0.7" max="2.5" step="0.05" value="${s.scale}" data-scale>

      <h3>Theme</h3>
      <div class="seg">${THEMES.map((t) => `<button data-theme="${t.id}" class="${s.theme === t.id ? "on" : ""}">${t.label}</button>`).join("")}</div>

      <h3>Keep spots for</h3>
      <select data-age>${[5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${s.maxAgeMin === m ? "selected" : ""}>${m} minutes</option>`).join("")}</select>

      <h3>On air</h3>
      <label class="check"><input type="checkbox" data-follow ${s.followRadio ? "checked" : ""}> Follow my spots: highlight the band I'm being heard on and fade other bands on the map</label>

      <h3>Sources</h3>
      <div class="checks">${Object.keys(s.sources).filter((k) => k !== "demo" || cfg.demo).map((k) => `<label class="check"><input type="checkbox" data-src="${k}" ${s.sources[k] ? "checked" : ""}> ${srcName(k)}</label>`).join("")}</div>
    `;
    };
    drawer.addEventListener("click", (e) => {
        const t = e.target;
        const s = structuredClone(get());
        if (t.closest(".close")) {
            drawer.hidden = true;
            return;
        }
        if (t.closest(".station")) {
            drawer.hidden = true;
            editStation();
            return;
        }
        if (t.dataset.preset)
            s.preset = t.dataset.preset;
        else if (t.dataset.theme)
            s.theme = t.dataset.theme;
        else if (t.dataset.units)
            s.units = t.dataset.units;
        else if (t.dataset.mapzoom) {
            const z = t.dataset.mapzoom;
            s.map.zoom = z === "world" ? 0 : Math.max(0, Math.min(4, s.map.zoom + (z === "in" ? 0.5 : -0.5)));
        }
        else if (t.dataset.mapcenter)
            s.map.center = t.dataset.mapcenter;
        else if (t.dataset.mapstyle)
            s.map.style = t.dataset.mapstyle === "classic" ? "classic" : "theme";
        else
            return;
        set(s);
        keepScroll(render);
    });
    drawer.addEventListener("input", (e) => {
        const t = e.target;
        const s = structuredClone(get());
        if (t.dataset.show)
            s.show[t.dataset.show] = t.checked;
        else if ("follow" in t.dataset) {
            s.followRadio = t.checked;
            set(s);
            keepScroll(render);
            return;
        }
        else if (t.dataset.src)
            s.sources[t.dataset.src] = t.checked;
        else if ("age" in t.dataset)
            s.maxAgeMin = Number(t.value);
        else if ("scale" in t.dataset) {
            s.scale = Number(t.value);
            drawer.querySelector("[data-scale-label]").textContent = `${Math.round(s.scale * 100)}%`;
        }
        else
            return;
        set(s);
    });
    const keepScroll = (fn) => {
        const top = drawer.scrollTop;
        fn();
        drawer.scrollTop = top;
        void renderPlugins();
        paintUpdates();
        void paintAutostart();
    };
    // Plugins: an on/off switch each; switching on something that isn't set up
    // yet (or pressing "Set up…") opens its form.
    let plugins = [];
    const renderPlugins = async () => {
        const box = drawer.querySelector(".plugins");
        if (!box)
            return;
        try {
            plugins = await fetchPlugins();
        }
        catch {
            box.innerHTML = `<span class="error small">Couldn't load plugins from the server.</span>`;
            return;
        }
        box.innerHTML = plugins.map((p) => `
      <div class="plugin">
        <label class="check"><input type="checkbox" data-plugin="${p.name}" ${p.enabled ? "checked" : ""}>
          <b>${PLUGIN_INFO[p.name].title}</b></label>
        <span class="muted small">${p.enabled ? (isSetUp(p) ? "on" : "not set up") : isSetUp(p) ? "off" : "not set up"}</span>
        <button data-plugin-setup="${p.name}">Set up…</button>
      </div>`).join("");
    };
    const setupPlugin = async (p) => {
        drawer.hidden = true;
        await showPluginSetup(p);
        drawer.hidden = false;
        void renderPlugins();
    };
    drawer.addEventListener("change", async (e) => {
        const t = e.target;
        const p = plugins.find((x) => x.name === t.dataset.plugin);
        if (!p)
            return;
        e.stopPropagation();
        if (t.checked && !isSetUp(p)) {
            t.checked = false;
            return setupPlugin(p);
        }
        t.disabled = true;
        await setEnabled(p, t.checked);
        void renderPlugins();
    });
    // The drawer is rebuilt on every settings change, so remember the last
    // update status and repaint it into the new DOM each time.
    let lastUpdate;
    const applyUpdate = () => {
        const u = lastUpdate;
        const box = drawer.querySelector(".updates");
        if (!box || !u)
            return;
        box.hidden = false; // always shown: "Check now" works even before the first automatic check
        // Say what's actually going on; never "up to date" after a failed check.
        box.querySelector(".uver").textContent = u.unavailable
            ? "In-app updates aren't running (see the README's Updates section)"
            : u.state === "updating" ? "Updating…"
                : u.state === "error" ? `Version ${u.current ?? "?"} · couldn't check for updates: ${u.error ?? "unknown error"}`
                    : `Version ${u.current ?? "?"} · ${u.behind ? "update available" : "up to date"}`;
        box.querySelector('[data-update="open"]').hidden = !u.behind || !!u.unavailable;
    };
    let painting = false;
    const paintUpdates = () => {
        if (!painting) {
            painting = true;
            onUpdateStatus((u) => { lastUpdate = u; applyUpdate(); });
        }
        applyUpdate();
    };
    drawer.addEventListener("click", async (e) => {
        const which = e.target.dataset.update;
        if (which === "check") {
            e.target.textContent = "Checking…";
            await refreshUpdates(true);
            e.target.textContent = "Check now";
        }
        else if (which === "open") {
            drawer.hidden = true;
            await showUpdateDialog();
        }
    });
    drawer.addEventListener("click", async (e) => {
        const which = e.target.dataset.auth;
        if (which === "change") {
            drawer.hidden = true;
            await changePassword();
        }
        else if (which === "out") {
            await signOut();
            e.target.textContent = "Signed out";
        }
    });
    drawer.addEventListener("click", (e) => {
        const name = e.target.dataset.pluginSetup;
        const p = plugins.find((x) => x.name === name);
        if (p)
            void setupPlugin(p);
    });
    // "Start with Windows" (only offered by the Windows app).
    const paintAutostart = async () => {
        const box = drawer.querySelector(".autostart");
        if (!box)
            return;
        try {
            const a = await fetch("api/autostart").then((r) => r.json());
            box.hidden = !a.supported;
            box.querySelector("[data-autostart]").checked = !!a.enabled;
        }
        catch {
            box.hidden = true;
        }
    };
    drawer.addEventListener("change", async (e) => {
        const t = e.target;
        if (!("autostart" in t.dataset))
            return;
        e.stopPropagation();
        t.disabled = true;
        await fetch("api/autostart", {
            method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: t.checked }),
        }).catch(() => undefined);
        t.disabled = false;
        void paintAutostart();
    });
    const open = () => {
        drawer.hidden = false;
        render();
        void renderPlugins();
        paintUpdates();
        void paintAutostart();
    };
    gear.addEventListener("click", () => (drawer.hidden ? open() : (drawer.hidden = true)));
    // Kiosk-friendly: the gear fades out when the mouse is idle.
    let idle;
    const wake = () => {
        document.body.classList.remove("idle");
        clearTimeout(idle);
        idle = window.setTimeout(() => document.body.classList.add("idle"), 4000);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", (e) => {
        wake();
        if (e.key === "Escape")
            drawer.hidden = true;
        if (e.key === "s" && !(e.target instanceof HTMLInputElement))
            gear.click();
    });
    wake();
    return open;
}
function srcName(k) {
    return { pskr: "PSK Reporter", rbn: "RBN", cluster: "DX cluster", demo: "Demo" }[k] ?? k;
}
//# sourceMappingURL=drawer.js.map
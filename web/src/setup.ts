import type { ServerConfig } from "./types.js";
import { toGrid } from "./astro.js";
import { PRESETS, fetchSettings, saveSettings, type Preset, type Settings } from "./settings.js";
import { PLUGIN_INFO, fetchPlugins, showPluginSetup, type PluginView } from "./plugins.js";

/** What the first-run "what do you want to see?" step offers. */
const SHOW: { key: keyof Settings["show"]; label: string; hint: string }[] = [
  { key: "clock", label: "Clock", hint: "UTC and local time" },
  { key: "dedx", label: "DE / DX", hint: "your station and the DX you're looking at" },
  { key: "mySignal", label: "My signal", hint: "who hears you, from PSK Reporter / RBN" },
  { key: "openings", label: "Band openings", hint: "which bands are open from your QTH" },
  { key: "space", label: "Space weather", hint: "SFI, K-index, aurora" },
  { key: "log", label: "Latest QSOs", hint: "needs the Wavelog plugin" },
  { key: "needed", label: "DXCC needed", hint: "needs the DX Hunter plugin" },
  { key: "arcs", label: "Map: lines to stations hearing me", hint: "" },
  { key: "grayline", label: "Map: gray line", hint: "" },
  { key: "solar", label: "Solar numbers in the top bar", hint: "" },
];

/**
 * First-run (and "Change station") dialog: callsign and grid square.
 * Saves to the server, which writes config.json and reconnects the feeds.
 */
export function showSetup(cfg: ServerConfig, firstRun: boolean): Promise<void> {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.id = "setup";
    const canLocate = window.isSecureContext && "geolocation" in navigator;
    wrap.innerHTML = `
      <form class="setup-card" autocomplete="off">
        ${firstRun ? `<p class="steps muted small">Step 1 of 2</p>` : ""}
        <h1>${firstRun ? "Welcome to QTHClock" : "Your station"}</h1>
        <p class="muted">${firstRun
          ? "QTHClock shows who hears you, what you hear and what DX you can work. First, tell it where your station is."
          : "Changing these restarts the live feeds."}</p>
        <label>Callsign
          <input name="call" required maxlength="12" placeholder="K1ABC" value="${cfg.callsign || ""}" autocapitalize="characters" spellcheck="false">
        </label>
        <label>Grid square <span class="muted">4 or 6 characters</span>
          <span class="grid-row">
            <input name="grid" required maxlength="6" placeholder="FN31pr" value="${cfg.grid || ""}" spellcheck="false">
            ${canLocate ? `<button type="button" class="locate">Use my location</button>` : ""}
          </span>
        </label>
        <p class="muted small">Don't know your grid? Look it up by address at qrz.com/gridmapper or any "Maidenhead locator" site.</p>
        <p class="error" hidden></p>
        <div class="actions">
          ${firstRun ? "" : `<button type="button" class="cancel">Cancel</button>`}
          <button type="submit" class="primary">${firstRun ? "Start" : "Save"}</button>
        </div>
      </form>`;
    document.body.append(wrap);

    const form = wrap.querySelector("form")!;
    const err = wrap.querySelector<HTMLElement>(".error")!;
    const call = form.elements.namedItem("call") as HTMLInputElement;
    const grid = form.elements.namedItem("grid") as HTMLInputElement;
    call.focus();

    wrap.querySelector(".cancel")?.addEventListener("click", () => { wrap.remove(); resolve(); });
    wrap.querySelector(".locate")?.addEventListener("click", () => {
      err.hidden = true;
      navigator.geolocation.getCurrentPosition(
        (p) => (grid.value = toGrid(p.coords.latitude, p.coords.longitude)),
        (e) => { err.textContent = `Couldn't get your location: ${e.message}`; err.hidden = false; },
        { timeout: 10000 },
      );
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.hidden = true;
      const res = await fetch("api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callsign: call.value, grid: grid.value }),
      }).catch(() => undefined);
      if (!res) {
        err.textContent = "Couldn't reach the QTHClock server.";
        err.hidden = false;
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        err.textContent = body.error ?? "Something went wrong.";
        err.hidden = false;
        return;
      }
      if (!firstRun) return location.reload(); // rebuild every panel for the new station
      wrap.remove();
      await chooseView();
      location.reload();
    });
  });
}

/**
 * First run, step 2 and 3: what to show, then which plugins to set up.
 * Everything here can be changed later in Settings.
 */
async function chooseView(): Promise<void> {
  const settings = await fetchSettings();
  const plugins = await fetchPlugins().catch(() => [] as PluginView[]);
  const wrap = document.createElement("div");
  wrap.id = "setup";
  wrap.innerHTML = `
    <form class="setup-card view-card">
      <p class="steps muted small">Step 2 of 2</p>
      <h1>What do you want to see?</h1>
      <p class="muted">Pick a layout and the panels you want. You can change all of this later in Settings (⚙ or press s).</p>
      <fieldset><legend>Layout</legend>
        <div class="seg">${Object.entries(PRESETS).map(([k, p]) =>
          `<label><input type="radio" name="preset" value="${k}" ${settings.preset === k ? "checked" : ""}><span>${p.label}</span></label>`).join("")}</div>
      </fieldset>
      <fieldset><legend>Show</legend>
        <div class="checks">${SHOW.map((o) => `
          <label><input type="checkbox" name="show" value="${o.key}" ${settings.show[o.key] ? "checked" : ""}>
            <span>${o.label}${o.hint ? ` <span class="muted small">${o.hint}</span>` : ""}</span></label>`).join("")}</div>
      </fieldset>
      ${plugins.length ? `<fieldset><legend>Plugins <span class="muted small">set up next</span></legend>
        <div class="checks">${plugins.map((p) => `
          <label><input type="checkbox" name="plugin" value="${p.name}" ${p.enabled ? "checked" : ""}>
            <span>${PLUGIN_INFO[p.name].title} <span class="muted small">${PLUGIN_INFO[p.name].blurb}</span></span></label>`).join("")}</div>
      </fieldset>` : ""}
      <div class="actions"><button type="submit" class="primary">Finish</button></div>
    </form>`;
  document.body.append(wrap);
  const form = wrap.querySelector("form")!;
  const picked = (name: string) =>
    Array.from(form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]:checked`), (i) => i.value);
  // Ticking a panel that needs a plugin ticks the plugin too.
  form.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    const need = t.name === "show" && t.checked ? ({ log: "wavelog", needed: "dxhunter" } as Record<string, string>)[t.value] : "";
    const box = need && form.querySelector<HTMLInputElement>(`input[name="plugin"][value="${need}"]`);
    if (box) box.checked = true;
  });
  await new Promise<void>((done) => form.addEventListener("submit", (e) => { e.preventDefault(); done(); }));
  const show = picked("show");
  const next: Settings = {
    ...settings,
    preset: (picked("preset")[0] as Preset) ?? settings.preset,
    show: Object.fromEntries(Object.keys(settings.show).map((k) => [k, show.includes(k)])) as Settings["show"],
  };
  await saveSettings(next);
  wrap.remove();
  for (const name of picked("plugin")) {
    const p = plugins.find((x) => x.name === name);
    if (p && !p.enabled) await showPluginSetup(p);
  }
}

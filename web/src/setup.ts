import { authState } from "./auth.js";
import type { ServerConfig } from "./types.js";
import { toGrid } from "./astro.js";
import { PRESETS, fetchSettings, saveSettings, type Preset, type Settings } from "./settings.js";
import { PLUGIN_INFO, fetchPlugins, showPluginSetup, type PluginView } from "./plugins.js";

/**
 * Setup, in the browser, so nobody edits config.json:
 *   1. Your station: callsign, grid, where spots come from, spotter distance
 *   2. What to see: layout and panels
 *   3. Optional integrations: Wavelog and/or DX Hunter (or neither)
 * Settings › Station reopens step 1 on its own.
 */

/** Panels offered in step 2. QSOs and DXCC needed come with their plugin in step 3. */
const SHOW: { key: keyof Settings["show"]; label: string; hint: string }[] = [
  { key: "clock", label: "Clock", hint: "UTC and local time" },
  { key: "dedx", label: "DE / DX", hint: "your station and the DX you're looking at" },
  { key: "mySignal", label: "My signal", hint: "who hears you, and how well" },
  { key: "openings", label: "Band openings", hint: "which bands are open from your QTH" },
  { key: "space", label: "Space weather", hint: "SFI, K-index, aurora" },
  { key: "arcs", label: "Map: lines to stations hearing me", hint: "" },
  { key: "grayline", label: "Map: gray line", hint: "" },
  { key: "solar", label: "Solar numbers in the top bar", hint: "" },
];

const KM_PER_MI = 1.609344;

function card(html: string, cls = ""): { wrap: HTMLElement; form: HTMLFormElement } {
  const wrap = document.createElement("div");
  wrap.id = "setup";
  wrap.innerHTML = `<form class="setup-card ${cls}" autocomplete="off">${html}</form>`;
  document.body.append(wrap);
  return { wrap, form: wrap.querySelector("form")! };
}

const steps = (n: number) => `<p class="steps muted small">Step ${n} of 3</p>`;

/** First run (all steps) or Settings › Station (step 1 only). */
export async function showSetup(cfg: ServerConfig, firstRun: boolean): Promise<void> {
  const settings = await fetchSettings();
  const needPassword = !(await authState()).hasPassword;
  const saved = await stationStep(cfg, settings, firstRun, needPassword);
  if (!saved) return;
  if (!firstRun) return location.reload(); // rebuild every panel for the new station
  const plugins = await fetchPlugins().catch(() => [] as PluginView[]);
  const view = await viewStep(saved);
  const use = await pluginStep(plugins);
  await saveSettings({ ...view, show: { ...view.show, log: use.includes("wavelog"), needed: use.includes("dxhunter") } });
  for (const name of use) {
    const p = plugins.find((x) => x.name === name);
    if (p && !p.enabled) await showPluginSetup(p);
  }
  location.reload();
}

/** Step 1: station and spot sources. Resolves with the (unit-updated) settings, or null if cancelled. */
function stationStep(cfg: ServerConfig, settings: Settings, firstRun: boolean, needPassword: boolean): Promise<Settings | null> {
  const f = cfg.feeds ?? { pskreporter: true, rbn: true, cluster: false, clusterAddr: "dxc.nc7j.com:7373", nearKm: 1500 };
  const units = settings.units;
  const near = Math.round(units === "mi" ? f.nearKm / KM_PER_MI : f.nearKm);
  const canLocate = window.isSecureContext && "geolocation" in navigator;
  const { wrap, form } = card(`
    ${firstRun ? steps(1) : ""}
    <h1>${firstRun ? "Welcome to QTHClock" : "Your station"}</h1>
    <p class="muted">${firstRun
      ? "QTHClock shows who hears you, what you hear and what DX you can work. First, your station and where spots should come from."
      : "Changing these reconnects the live feeds."}</p>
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
    <fieldset><legend>Where spots come from</legend>
      <div class="checks one">
        <label><input type="checkbox" name="pskreporter" ${f.pskreporter ? "checked" : ""}>
          <span>PSK Reporter <span class="muted small">who hears you on FT8, FT4 and other digital modes</span></span></label>
        <label><input type="checkbox" name="rbn" ${f.rbn ? "checked" : ""}>
          <span>Reverse Beacon Network <span class="muted small">CW, RTTY and FT8 skimmers spotting you and the DX</span></span></label>
        <label><input type="checkbox" name="cluster" ${f.cluster ? "checked" : ""}>
          <span>A DX cluster <span class="muted small">traditional telnet spots from other operators</span></span></label>
        <label class="sub" ${f.cluster ? "" : "hidden"}>Cluster address <span class="muted">host:port</span>
          <input name="clusterAddr" placeholder="dxc.nc7j.com:7373" value="${f.clusterAddr || ""}" spellcheck="false"></label>
      </div>
      <label class="near">Only show DX spotted within
        <span class="grid-row"><input name="near" type="number" min="30" max="12000" value="${near}">
          <select name="units"><option value="mi" ${units === "mi" ? "selected" : ""}>miles</option><option value="km" ${units === "km" ? "selected" : ""}>km</option></select></span>
        <span class="muted small">of you — stations heard nearby are ones you can likely work.</span></label>
    </fieldset>
    ${needPassword ? `<fieldset><legend>Admin password</legend>
      <p class="muted small">Needed to change settings later, so others on your network can't. Watching the clock doesn't need it.</p>
      <input name="username" autocomplete="username" value="qthclock" hidden>
      <label>Password <span class="muted">at least 8 characters</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
      <label>Same password again<input name="again" type="password" required minlength="8" autocomplete="new-password"></label>
    </fieldset>` : ""}
    <p class="error" hidden></p>
    <div class="actions">
      ${firstRun ? "" : `<button type="button" class="cancel">Cancel</button>`}
      <button type="submit" class="primary">${firstRun ? "Next" : "Save"}</button>
    </div>`);
  const err = form.querySelector<HTMLElement>(".error")!;
  const el = <T extends HTMLElement = HTMLInputElement>(n: string) => form.elements.namedItem(n) as unknown as T;
  el("call").focus();
  el("cluster").addEventListener("change", () => {
    (form.querySelector(".sub") as HTMLElement).hidden = !el("cluster").checked;
  });
  form.querySelector(".locate")?.addEventListener("click", () => {
    err.hidden = true;
    navigator.geolocation.getCurrentPosition(
      (p) => (el("grid").value = toGrid(p.coords.latitude, p.coords.longitude)),
      (e) => { err.textContent = `Couldn't get your location: ${e.message}`; err.hidden = false; },
      { timeout: 10000 },
    );
  });

  return new Promise((resolve) => {
    form.querySelector(".cancel")?.addEventListener("click", () => { wrap.remove(); resolve(null); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.hidden = true;
      const u = el<HTMLSelectElement>("units").value as Settings["units"];
      const n = Number(el("near").value);
      const feeds = {
        pskreporter: el("pskreporter").checked,
        rbn: el("rbn").checked,
        cluster: el("cluster").checked,
        clusterAddr: el("clusterAddr").value.trim(),
        nearKm: Math.round(u === "mi" ? n * KM_PER_MI : n),
      };
      if (needPassword && el("password").value !== el("again").value) {
        err.textContent = "The two passwords don't match.";
        err.hidden = false;
        return;
      }
      const res = await fetch("api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callsign: el("call").value, grid: el("grid").value, feeds,
          ...(needPassword ? { password: el("password").value } : {}) }),
      }).catch(() => undefined);
      const body = res ? await res.json().catch(() => ({})) : {};
      if (!res || !res.ok) {
        err.textContent = res ? body.error ?? "Something went wrong." : "Couldn't reach the QTHClock server.";
        err.hidden = false;
        return;
      }
      const next = { ...settings, units: u };
      if (u !== settings.units) await saveSettings(next);
      wrap.remove();
      resolve(next);
    });
  });
}

/** Step 2: layout and panels. */
function viewStep(settings: Settings): Promise<Settings> {
  const { wrap, form } = card(`
    ${steps(2)}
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
    <div class="actions"><button type="submit" class="primary">Next</button></div>`, "view-card");
  return new Promise((resolve) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const shown = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="show"]:checked'), (i) => i.value);
      const preset = form.querySelector<HTMLInputElement>('input[name="preset"]:checked')?.value as Preset | undefined;
      const show = { ...settings.show };
      for (const o of SHOW) show[o.key] = shown.includes(o.key);
      wrap.remove();
      resolve({ ...settings, preset: preset ?? settings.preset, show });
    });
  });
}

/** Step 3: optional integrations. Resolves with the plugin names to use. */
function pluginStep(plugins: PluginView[]): Promise<string[]> {
  if (!plugins.length) return Promise.resolve([]);
  const extra: Record<string, string> = {
    wavelog: "Adds a <b>Latest QSOs</b> panel.",
    dxhunter: "Adds a <b>DXCC needed</b> panel. Needs a DX Hunter server.",
  };
  const { wrap, form } = card(`
    ${steps(3)}
    <h1>Optional integrations</h1>
    <p class="muted">QTHClock works fully on its own. If you also use one of these, tick it and you'll be asked for its details next. Leave both unticked if you don't — you can add them later in Settings › Plugins.</p>
    <div class="checks one integrations">${plugins.map((p) => `
      <label><input type="checkbox" name="plugin" value="${p.name}" ${p.enabled ? "checked" : ""}>
        <span>I use <b>${PLUGIN_INFO[p.name].title}</b>
          <span class="muted small">${PLUGIN_INFO[p.name].blurb} ${extra[p.name] ?? ""}</span></span></label>`).join("")}</div>
    <div class="actions"><button type="submit" class="primary">Finish</button></div>`, "view-card");
  const btn = form.querySelector<HTMLButtonElement>(".primary")!;
  form.addEventListener("change", () => {
    btn.textContent = form.querySelector('input[name="plugin"]:checked') ? "Next: set them up" : "Finish";
  });
  form.dispatchEvent(new Event("change"));
  return new Promise((resolve) => {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const use = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="plugin"]:checked'), (i) => i.value);
      wrap.remove();
      resolve(use);
    });
  });
}

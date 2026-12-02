/**
 * Plugins: optional connections (Wavelog, DX Hunter) switched on and set up
 * from Settings › Plugins. The server saves them to config.json; secrets are
 * write-only (the browser only learns whether one is stored).
 */
export interface PluginView {
  name: "dxhunter" | "wavelog";
  enabled: boolean;
  url: string;
  username?: string;
  hasSecret: boolean;
  stationId?: string;
  skipTLSVerify: boolean;
}

interface PluginForm {
  enabled: boolean;
  url: string;
  username?: string;
  secret?: string;
  stationId?: string;
  skipTLSVerify: boolean;
}

export const PLUGIN_INFO: Record<PluginView["name"], { title: string; blurb: string }> = {
  dxhunter: {
    title: "DX Hunter",
    blurb: "Shows the DXCC you still need that are on the air right now: a panel, a NEED badge in the top bar and gold diamonds on the map.",
  },
  wavelog: {
    title: "Wavelog",
    blurb: "Shows your latest QSOs, and your last QSO partner as the DX.",
  },
};

export async function fetchPlugins(): Promise<PluginView[]> {
  const r = await fetch("api/plugins");
  if (!r.ok) throw new Error("couldn't load plugins");
  return r.json();
}

async function send(name: string, path: string, method: string, form: PluginForm): Promise<{ ok: boolean; body: any }> {
  const r = await fetch(`api/plugins/${name}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(form),
  }).catch(() => undefined);
  if (!r) return { ok: false, body: { error: "Couldn't reach the QTHClock server." } };
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  return { ok: r.ok, body };
}

/** Switch a plugin on or off, keeping its stored settings. */
export function setEnabled(p: PluginView, enabled: boolean) {
  return send(p.name, "", "PUT", {
    enabled, url: p.url, username: p.username, stationId: p.stationId, skipTLSVerify: p.skipTLSVerify,
  });
}

/** True when a plugin has what it needs to be switched on. */
export function isSetUp(p: PluginView): boolean {
  return !!p.url && p.hasSecret;
}

/**
 * The setup dialog for one plugin. Resolves true when it was saved (and
 * switched on), false when cancelled.
 */
export function showPluginSetup(p: PluginView): Promise<boolean> {
  return new Promise((resolve) => {
    const info = PLUGIN_INFO[p.name];
    const dx = p.name === "dxhunter";
    const wrap = document.createElement("div");
    wrap.id = "setup";
    wrap.innerHTML = `
      <form class="setup-card plugin-card" autocomplete="off">
        <h1>${info.title}</h1>
        <p class="muted">${info.blurb}</p>
        <label>${dx ? "DX Hunter address" : "Wavelog address"}
          <input name="url" type="url" required spellcheck="false"
            placeholder="${dx ? "https://192.0.2.10:8096" : "https://log.example.com"}" value="${esc(p.url)}">
        </label>
        ${dx ? `
        <label>Username <span class="muted">from DX Hunter's setup wizard</span>
          <input name="username" spellcheck="false" value="${esc(p.username || "admin")}">
        </label>
        <label>Password
          <input name="secret" type="password" autocomplete="new-password"
            placeholder="${p.hasSecret ? "Stored · leave blank to keep" : ""}">
        </label>` : `
        <label>API key <span class="muted">Wavelog 3.1+ token (wl2_…) or a read-only key</span>
          <input name="secret" type="password" autocomplete="off" spellcheck="false"
            placeholder="${p.hasSecret ? "Stored · leave blank to keep" : "wl2_…"}">
        </label>
        <label>Station location ID <span class="muted">only for a classic (non wl2_) key</span>
          <input name="stationId" inputmode="numeric" value="${esc(p.stationId || "")}">
        </label>`}
        <p class="warn small" data-plain hidden>This address uses plain http://, so your ${dx ? "password" : "API key"} crosses the network unencrypted. Use https:// if the server supports it.</p>
        <label class="inline-check"><input name="skip" type="checkbox" ${p.skipTLSVerify ? "checked" : ""}>
          <span>Accept a self-signed HTTPS certificate <span class="muted">(remembered on first connect, then nothing else is accepted${dx ? "; DX Hunter makes its own, so leave this on" : ""})</span></span></label>
        <p class="result" hidden></p>
        <div class="actions">
          <button type="button" class="test">Test</button>
          <span class="spacer"></span>
          <button type="button" class="cancel">Cancel</button>
          <button type="submit" class="primary">Save &amp; turn on</button>
        </div>
      </form>`;
    document.body.append(wrap);
    const form = wrap.querySelector("form")!;
    const result = wrap.querySelector<HTMLElement>(".result")!;
    const val = (n: string) => ((form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "").trim();
    const read = (): PluginForm => ({
      enabled: true,
      url: val("url"),
      username: dx ? val("username") : undefined,
      secret: val("secret"),
      stationId: dx ? undefined : val("stationId"),
      skipTLSVerify: (form.elements.namedItem("skip") as HTMLInputElement).checked,
    });
    const show = (ok: boolean, text: string) => {
      result.textContent = text;
      result.className = "result " + (ok ? "ok" : "error");
      result.hidden = false;
    };
    const close = (saved: boolean) => {
      wrap.remove();
      resolve(saved);
    };
    const urlInput = form.elements.namedItem("url") as HTMLInputElement;
    const plainWarn = form.querySelector<HTMLElement>("[data-plain]")!;
    const checkPlain = () => {
      const u = urlInput.value.trim().toLowerCase();
      plainWarn.hidden = !u.startsWith("http://") || /^http:\/\/(localhost|127\.|\[::1\])/.test(u);
    };
    urlInput.addEventListener("input", checkPlain);
    checkPlain();
    urlInput.focus();
    wrap.querySelector(".cancel")!.addEventListener("click", () => close(false));
    wrap.addEventListener("keydown", (e) => e.key === "Escape" && close(false));

    const test = wrap.querySelector<HTMLButtonElement>(".test")!;
    test.addEventListener("click", async () => {
      test.disabled = true;
      show(true, "Testing…");
      const r = await send(p.name, "/test", "POST", read());
      show(r.ok, r.ok ? "✓ " + r.body.message : r.body.error);
      test.disabled = false;
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await send(p.name, "", "PUT", read());
      if (!r.ok) return show(false, r.body.error);
      close(true);
    });
  });
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

import { morph } from "../dom.js";
import type { Panel, ServerConfig, Solar, UpdateContext } from "../types.js";
import type { Settings } from "../settings.js";
import { bandColor } from "../bands.js";

const pad = (n: number) => String(n).padStart(2, "0");

/** Clock, station identity, solar numbers and feed status in one slim bar. */
export class TopBar implements Panel {
  el: HTMLElement;
  private utc: HTMLElement;
  private local: HTMLElement;
  private solar: HTMLElement;
  private status: HTMLElement;
  private radio: HTMLElement;

  constructor(el: HTMLElement, cfg: ServerConfig, private settings: () => Settings) {
    this.el = el;
    el.innerHTML = `
      <div class="ident">
        <div class="call">${cfg.callsign || "NOCALL"}</div>
        <div class="grid muted">${cfg.grid || "set grid in Settings"}${cfg.demo ? ' · <span class="demo">DEMO</span>' : ""}</div>
      </div>
      <div class="clock">
        <div class="utc"></div>
        <div class="local muted"></div>
      </div>
      <div class="radio"></div>
      <div class="needed-badge" hidden></div>
      <div class="defcon" title="WarGames theme: DEFCON from the planetary K index"></div>
      <div class="solar"></div>
      <div class="status"></div>`;
    this.utc = el.querySelector(".utc")!;
    this.local = el.querySelector(".local")!;
    this.solar = el.querySelector(".solar")!;
    this.status = el.querySelector(".status")!;
    this.radio = el.querySelector(".radio")!;
    this.needed = el.querySelector(".needed-badge")!;
    this.defcon = el.querySelector(".defcon")!;
  }
  private defcon: HTMLElement;
  private needed: HTMLElement;

  clock(now: number): void {
    const s = this.settings();
    const d = new Date(now);
    const clockEl = this.el.querySelector<HTMLElement>(".clock")!;
    clockEl.hidden = !s.show.clock;
    morph(this.utc, `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}<span class="sec">:${pad(d.getUTCSeconds())}</span> <span class="z">UTC</span>`);
    this.local.textContent =
      d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) +
      " · local " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  update(ctx: UpdateContext): void {
    const s = this.settings();
    // What you're being heard on, worked out from your PSK Reporter / RBN spots.
    const o = ctx.onAir;
    if (o) {
      const mins = Math.floor((ctx.now - o.last) / 60000);
      morph(this.radio, `
        <span class="onair-label">ON AIR</span>
        <span class="band" style="--c:${bandColor(o.band)}">${o.band}</span>
        <span class="rmode">${o.mode}</span>
        <span class="rfreq muted">${mins < 1 ? "spotted just now" : `last spot ${mins} min ago`}</span>`);
      this.radio.title = `${o.count} spots of you on ${o.band} ${o.mode} in the last 10 minutes`;
    } else {
      morph(this.radio, `<span class="muted">Not spotted in the last 10 min</span>`);
      this.radio.title = "The band and mode here come from PSK Reporter / RBN stations hearing you";
    }
    // DXCC you need, on the air now (DX Hunter): count + the newest one.
    const need = ctx.dxhunter?.ok ? ctx.dxhunter.spots ?? [] : [];
    this.needed.hidden = !s.show.needed || !need.length;
    if (need.length) {
      const n = need[0];
      const total = ctx.dxhunter?.total ?? need.length;
      morph(this.needed, `<span class="onair-label">NEED</span>
        <span class="ncall">${n.call}</span>
        <span class="band" style="--c:${bandColor(n.b)}">${n.b}</span>
        <span class="muted">${n.m}${total > 1 ? ` · +${total - 1} more` : ""}</span>`);
      this.needed.title = `${n.entity} · ${n.f.toFixed(1)} kHz · ${ctx.dxhunter?.profile ?? "needed"} (DX Hunter)`;
    }
    // WarGames theme: the geomagnetic field as a DEFCON level (shown by CSS
    // only in that theme). Quiet sun = DEFCON 5, severe storm = DEFCON 1.
    const kp = ctx.solar?.kp;
    const level = kp == null ? 5 : kp >= 7 ? 1 : kp >= 5 ? 2 : kp >= 4 ? 3 : kp >= 3 ? 4 : 5;
    const defcon = `<span class="dlabel">DEFCON</span><span class="dlevel">${level}</span>`;
    if (this.defcon.dataset.level !== String(level)) {
      this.defcon.dataset.level = String(level);
      morph(this.defcon, defcon);
    }
    this.defcon.title = `WarGames theme: DEFCON ${level} from Kp ${kp?.toFixed(2) ?? "?"}`;
    this.solar.hidden = !s.show.solar;
    morph(this.solar, renderSolar(ctx.solar));

    morph(this.status, `
      <span class="dot ${ctx.connected ? "ok" : "bad"}"></span>
      <span>${ctx.connected ? "Live" : "Reconnecting…"}</span>
      <span class="muted">${count(ctx, "me")} stations hear you</span>`);
  }
}

function renderSolar(s?: Solar): string {
  if (!s) return `<span class="muted">Solar data loading…</span>`;
  const item = (label: string, value: string, level: string, title: string) =>
    `<div class="stat ${level}" title="${title}"><div class="label">${label}</div><div class="value">${value}</div></div>`;
  const sfi = s.sfi ?? NaN;
  const kp = s.kp ?? NaN;
  const sfiLevel = isNaN(sfi) ? "" : sfi >= 150 ? "good" : sfi >= 90 ? "fair" : "poor";
  const kpLevel = isNaN(kp) ? "" : kp < 3 ? "good" : kp < 5 ? "fair" : "poor";
  const xLevel = !s.xray ? "" : /^[XM]/.test(s.xray) ? "poor" : /^C/.test(s.xray) ? "fair" : "good";
  return (
    item("SFI", isNaN(sfi) ? "—" : sfi.toFixed(0), sfiLevel, "10.7 cm solar flux: higher means better HF above 20 m") +
    item("Kp", isNaN(kp) ? "—" : kp.toFixed(1), kpLevel, "Planetary K index: 5+ is a geomagnetic storm") +
    item("X-ray", s.xray ?? "—", xLevel, "GOES X-ray class: M/X flares can black out sunlit HF paths")
  );
}

function count(ctx: UpdateContext, rel: "me" | "here"): number {
  const calls = new Set<string>();
  for (const s of ctx.spots) if (s.rel === rel) calls.add(rel === "me" ? s.de : s.dx);
  return calls.size;
}


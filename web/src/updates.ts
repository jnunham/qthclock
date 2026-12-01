/**
 * In-app updates (Docker install with the updater container). Shows an
 * "Update available" button in the top bar; the dialog lists what changed
 * and runs the update. When QTHClock restarts on the new version, every open
 * screen reloads by itself (main.ts notices the new server boot time).
 */
interface Change { sha: string; subject: string; when: string }
export interface UpdateStatus {
  unavailable?: boolean;
  current?: string;
  latest?: string;
  behind?: number;
  changes?: Change[];
  state?: "idle" | "checking" | "updating" | "done" | "failed" | "rolled_back" | "error";
  step?: string;
  error?: string;
  checkedAt?: number;
  log?: string[];
}

let last: UpdateStatus = { unavailable: true };
const listeners: ((s: UpdateStatus) => void)[] = [];

async function call(path: string, method = "GET"): Promise<UpdateStatus> {
  const r = await fetch("api/update/" + path, { method });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}

function publish(s: UpdateStatus) {
  last = s;
  listeners.forEach((f) => f(s));
}

export function onUpdateStatus(f: (s: UpdateStatus) => void) {
  listeners.push(f);
  f(last);
}

export async function refreshUpdates(check = false): Promise<UpdateStatus> {
  try {
    publish(await call(check ? "check" : "status", check ? "POST" : "GET"));
  } catch {
    /* server busy or restarting: keep the last status */
  }
  return last;
}

/** Top-bar button + periodic refresh. Call once at start-up. */
export function initUpdates(topbar: HTMLElement) {
  const btn = document.createElement("button");
  btn.className = "update-chip";
  btn.hidden = true;
  topbar.append(btn);
  btn.addEventListener("click", () => void showUpdateDialog());
  onUpdateStatus((s) => {
    const busy = s.state === "updating";
    btn.hidden = !!s.unavailable || (!busy && !(s.behind && s.behind > 0));
    btn.textContent = busy ? "Updating…" : `Update available${s.behind && s.behind > 1 ? ` (${s.behind})` : ""}`;
  });
  void refreshUpdates();
  setInterval(() => void refreshUpdates(), 10 * 60_000);
}

export function showUpdateDialog(): Promise<void> {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.id = "setup";
    wrap.innerHTML = `<div class="setup-card update-card"></div>`;
    document.body.append(wrap);
    const card = wrap.querySelector<HTMLElement>(".update-card")!;
    let timer = 0;
    let restarting = false;
    const close = () => {
      clearInterval(timer);
      wrap.remove();
      resolve();
    };
    wrap.addEventListener("keydown", (e) => e.key === "Escape" && close());

    const render = (s: UpdateStatus) => {
      const changes = (s.changes ?? []).map((c) =>
        `<li><span>${esc(c.subject)}</span> <span class="muted small">${esc(c.when)} · ${esc(c.sha)}</span></li>`).join("");
      const busy = s.state === "updating" || restarting;
      const head =
        s.state === "updating" ? `<h1>Updating…</h1><p class="step">${esc(s.step || "Working")}</p>`
        : restarting ? `<h1>Restarting…</h1><p class="step">QTHClock is restarting on the new version. This page reloads by itself.</p>`
        : s.state === "rolled_back" ? `<h1>Update didn't work</h1><p class="error">${esc(s.error || "")}</p>`
        : s.state === "failed" ? `<h1>Update failed</h1><p class="error">${esc(s.error || "")}</p>`
        : s.behind ? `<h1>Update available</h1><p class="muted">${s.behind} new change${s.behind > 1 ? "s" : ""} since your version (${esc(s.current || "?")}). QTHClock restarts during the update (about a minute); your settings are kept.</p>`
        : `<h1>Up to date</h1><p class="muted">You're running ${esc(s.current || "the latest version")}.</p>`;
      card.innerHTML = `${head}
        ${changes && !busy ? `<ul class="changes">${changes}</ul>` : ""}
        ${s.log?.length && (busy || s.state === "failed" || s.state === "rolled_back")
          ? `<details ${busy ? "" : "open"}><summary class="muted small">Details</summary><pre>${esc(s.log.slice(-25).join("\n"))}</pre></details>` : ""}
        <div class="actions">
          <button type="button" class="check" ${busy ? "disabled" : ""}>Check again</button>
          <span class="spacer"></span>
          <button type="button" class="close">${busy ? "Hide" : "Close"}</button>
          ${s.behind && !busy ? `<button type="button" class="primary go">Update now</button>` : ""}
        </div>`;
      card.querySelector(".close")!.addEventListener("click", close);
      card.querySelector(".check")!.addEventListener("click", async () => render(await refreshUpdates(true)));
      card.querySelector(".go")?.addEventListener("click", async () => {
        try {
          publish(await call("start", "POST"));
        } catch (e) {
          publish({ ...last, state: "failed", error: (e as Error).message });
        }
        render(last);
        poll();
      });
    };
    const poll = () => {
      clearInterval(timer);
      timer = window.setInterval(async () => {
        try {
          const s = await call("status");
          restarting = false;
          publish(s);
          render(s);
          if (s.state === "done") setTimeout(() => location.reload(), 1500);
          if (s.state !== "updating") clearInterval(timer);
        } catch {
          // QTHClock itself is restarting on the new version.
          restarting = true;
          render(last);
        }
      }, 2000);
    };
    render(last);
    if (last.state === "updating") poll();
  });
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

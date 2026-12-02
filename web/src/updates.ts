/**
 * In-app updates (Docker install with the updater container, or the
 * Windows app's self-update). Shows "Update available" in the top bar;
 * one click on "Update now" runs it. When QTHClock restarts on the new version, every open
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
  note?: string; // why an update is offered without new commits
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

/** Starts the update. Progress shows on the top-bar chip; screens reload by themselves afterwards. */
export async function startUpdate(): Promise<void> {
  try {
    publish(await call("start", "POST"));
  } catch (e) {
    publish({ ...last, state: "failed", error: (e as Error).message });
    return;
  }
  watch();
}

let watching = 0;
function watch() {
  if (watching) return;
  watching = window.setInterval(async () => {
    try {
      const s = await call("status");
      publish(s);
      if (s.state === "done") setTimeout(() => location.reload(), 1500);
      if (s.state !== "updating") {
        clearInterval(watching);
        watching = 0;
      }
    } catch {
      // QTHClock itself is restarting on the new version; main.ts reloads
      // the page when the new server answers.
      publish({ ...last, state: "updating", step: "Restarting on the new version…" });
    }
  }, 2000);
}

/** Top-bar chip + periodic check. Call once at start-up. */
export function initUpdates(topbar: HTMLElement) {
  const btn = document.createElement("button");
  btn.className = "update-chip";
  btn.hidden = true;
  topbar.append(btn);
  btn.addEventListener("click", () => {
    if (last.state === "updating") return;
    void showUpdateDialog();
  });
  onUpdateStatus((s) => {
    const busy = s.state === "updating";
    const failed = s.state === "failed" || s.state === "rolled_back";
    btn.hidden = !!s.unavailable || (!busy && !failed && !(s.behind && s.behind > 0));
    btn.classList.toggle("busy", busy);
    btn.textContent = busy ? (s.step ? `Updating: ${s.step}` : "Updating…") : failed ? "Update failed" : "Update available";
    btn.title = busy ? "QTHClock restarts by itself when this finishes" : failed ? (s.error ?? "") : "Click to update";
  });
  void refreshUpdates().then((s) => s.state === "updating" && watch());
  setInterval(() => void refreshUpdates(), 10 * 60_000);
}

/**
 * The update dialog: one "Update now" button. The list of changes is tucked
 * behind "What's new" for anyone curious. Built once and never re-rendered,
 * so a click can't land on a button that was just replaced.
 */
export function showUpdateDialog(): Promise<void> {
  return new Promise((resolve) => {
    const s = last;
    const failed = s.state === "failed" || s.state === "rolled_back";
    const wrap = document.createElement("div");
    wrap.id = "setup";
    const changes = (s.changes ?? []).map((c) =>
      `<li>${esc(c.subject)} <span class="muted small">${esc(c.when)}</span></li>`).join("");
    wrap.innerHTML = `<div class="setup-card update-card">
      ${failed ? `<h1>Update didn't work</h1><p class="error">${esc(s.error || "")}</p><p class="muted">QTHClock is still running the previous version.</p>`
        : s.behind ? `<h1>Update available</h1>${s.note ? `<p class="muted">${esc(s.note)}</p>` : ""}<p class="muted">QTHClock restarts for about a minute; your settings are kept.</p>`
        : `<h1>Up to date</h1><p class="muted">You're running ${esc(s.current || "the latest version")}.</p>`}
      ${changes ? `<details><summary class="muted small">What's new</summary><ul class="changes">${changes}</ul></details>` : ""}
      ${failed && s.log?.length ? `<details><summary class="muted small">Details</summary><pre>${esc(s.log.slice(-25).join("\n"))}</pre></details>` : ""}
      <div class="actions"><span class="spacer"></span>
        <button type="button" class="close">${s.behind ? "Not now" : "Close"}</button>
        ${s.behind ? `<button type="button" class="primary go">${failed ? "Try again" : "Update now"}</button>` : ""}
      </div></div>`;
    document.body.append(wrap);
    const close = () => {
      wrap.remove();
      resolve();
    };
    wrap.addEventListener("keydown", (e) => e.key === "Escape" && close());
    wrap.addEventListener("click", (e) => e.target === wrap && close());
    wrap.querySelector(".close")!.addEventListener("click", close);
    const go = wrap.querySelector<HTMLButtonElement>(".go");
    go?.addEventListener("click", () => {
      close();
      void startUpdate();
    });
    (go ?? wrap.querySelector<HTMLButtonElement>(".close"))!.focus();
  });
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

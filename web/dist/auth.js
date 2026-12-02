/**
 * Admin login. Watching the clock needs no login; changing anything does.
 *
 * Rather than every caller handling "login required", fetch is wrapped once:
 * when the server answers 401 with {login: true}, a small dialog asks for the
 * admin password (or, on an install that has none yet, asks to create one),
 * then the original request is sent again. The session is an HttpOnly cookie
 * the page's scripts never see.
 */
const realFetch = window.fetch.bind(window);
let pending = null;
export async function authState() {
    try {
        return await (await realFetch("api/login")).json();
    }
    catch {
        return { signedIn: false, hasPassword: true };
    }
}
window.fetch = async (input, init) => {
    const res = await realFetch(input, init);
    if (res.status !== 401)
        return res;
    const url = String(input instanceof Request ? input.url : input);
    if (/api\/(login|password)\b/.test(url))
        return res;
    const body = await res.clone().json().catch(() => ({}));
    if (!body.login)
        return res;
    pending ??= askPassword(!!body.create).finally(() => (pending = null));
    return (await pending) ? realFetch(input, init) : res;
};
function dialog(html) {
    const wrap = document.createElement("div");
    wrap.id = "setup";
    wrap.className = "auth";
    wrap.innerHTML = `<form class="setup-card" autocomplete="on">${html}</form>`;
    document.body.append(wrap);
    return { wrap, form: wrap.querySelector("form") };
}
const field = (name, label, auto) => `<label>${label}<input name="${name}" type="password" required minlength="${name === "current" ? 1 : 8}" autocomplete="${auto}"></label>`;
/** Ask for the password (or create the first one). Resolves true when signed in. */
export function askPassword(create) {
    const { wrap, form } = dialog(create
        ? `<h1>Create an admin password</h1>
       <p class="muted">QTHClock now asks for a password before anything can be changed, so other people on your network can't alter it. Watching the clock doesn't need it.</p>
       ${field("password", "New password <span class=\"muted\">at least 8 characters</span>", "new-password")}
       ${field("again", "Same password again", "new-password")}
       <p class="error" hidden></p>
       <div class="actions"><button type="button" class="cancel">Cancel</button><button class="primary">Save password</button></div>`
        : `<h1>Admin password</h1>
       <p class="muted">Changing settings needs the admin password. This screen stays signed in for 30 days.</p>
       <input name="username" autocomplete="username" value="qthclock" hidden>
       ${field("password", "Password", "current-password")}
       <p class="error" hidden></p>
       <div class="actions"><button type="button" class="cancel">Cancel</button><button class="primary">Sign in</button></div>`);
    const err = form.querySelector(".error");
    const input = (n) => form.elements.namedItem(n);
    input("password").focus();
    return new Promise((resolve) => {
        const done = (ok) => { wrap.remove(); resolve(ok); };
        form.querySelector(".cancel").addEventListener("click", () => done(false));
        wrap.addEventListener("keydown", (e) => e.key === "Escape" && done(false));
        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            err.hidden = true;
            if (create && input("password").value !== input("again").value) {
                err.textContent = "The two passwords don't match.";
                err.hidden = false;
                return;
            }
            const res = await realFetch(create ? "api/password" : "api/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password: input("password").value }),
            }).catch(() => undefined);
            if (res?.ok)
                return done(true);
            const body = res ? await res.json().catch(() => ({})) : {};
            err.textContent = body.error ?? "Couldn't reach QTHClock.";
            err.hidden = false;
            input("password").select();
        });
    });
}
/** Settings › Security: change the password (signs every other screen out). */
export function changePassword() {
    const { wrap, form } = dialog(`
    <h1>Change admin password</h1>
    <p class="muted">Every other screen will need the new password the next time it changes something.</p>
    <input name="username" autocomplete="username" value="qthclock" hidden>
    ${field("current", "Current password", "current-password")}
    ${field("password", "New password <span class=\"muted\">at least 8 characters</span>", "new-password")}
    ${field("again", "Same new password again", "new-password")}
    <p class="error" hidden></p>
    <div class="actions"><button type="button" class="cancel">Cancel</button><button class="primary">Change password</button></div>`);
    const err = form.querySelector(".error");
    const input = (n) => form.elements.namedItem(n);
    input("current").focus();
    return new Promise((resolve) => {
        const done = () => { wrap.remove(); resolve(); };
        form.querySelector(".cancel").addEventListener("click", done);
        wrap.addEventListener("keydown", (e) => e.key === "Escape" && done());
        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            if (input("password").value !== input("again").value) {
                err.textContent = "The two new passwords don't match.";
                err.hidden = false;
                return;
            }
            const res = await realFetch("api/password", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ current: input("current").value, password: input("password").value }),
            }).catch(() => undefined);
            if (res?.ok)
                return done();
            const body = res ? await res.json().catch(() => ({})) : {};
            err.textContent = body.error ?? "Couldn't reach QTHClock.";
            err.hidden = false;
        });
    });
}
export async function signOut() {
    await realFetch("api/logout", { method: "POST" }).catch(() => undefined);
}
//# sourceMappingURL=auth.js.map
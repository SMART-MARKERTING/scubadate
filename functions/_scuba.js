/**
 * ScubaDate community backend: accounts, Google sign in, comments and the
 * Dive Log (reader dating stories).
 *
 * Storage is a Cloudflare D1 database bound to the Pages project as SCUBA_DB.
 * Tables are created on first use, so a fresh empty database just works.
 *
 * Optional environment variables (Cloudflare Pages > Settings > Variables):
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET  turn on "Sign in with Google"
 *   SCUBA_ADMINS  comma separated usernames that can delete any post/comment
 */

const SESSION_COOKIE = "scuba_session";
const OAUTH_COOKIE = "scuba_oauth";
const SESSION_DAYS = 60;
const PBKDF2_ITERATIONS = 100000; // Workers caps PBKDF2 at 100k

const LIMITS = {
  comment: 2000,
  storyTitle: 120,
  storyBody: 10000,
  username: [3, 24],
  password: [6, 200],
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_salt TEXT,
    pass_hash TEXT,
    google_sub TEXT UNIQUE,
    email TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS comments_page ON comments (page, id)`,
  `CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
];

let schemaReady = null;

async function db(env) {
  const d1 = env.SCUBA_DB;
  if (!d1) throw new HttpError(503, "Community features aren't switched on yet.");
  if (!schemaReady) {
    schemaReady = d1.batch(SCHEMA.map((sql) => d1.prepare(sql))).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
  return d1;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------- router ---------- */

export async function handle(context) {
  try {
    return await dispatch(context);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error("scuba api error", err);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

async function dispatch({ request, env, params }) {
  const parts = [].concat(params.path || []).filter(Boolean);
  const route = parts.join("/");
  const method = request.method;

  if (route === "config" && method === "GET") {
    return json({ google: googleEnabled(env), ready: Boolean(env.SCUBA_DB) });
  }
  if (route === "me" && method === "GET") {
    const user = await currentUser(request, env);
    return json({ user: user ? publicUser(user, env) : null });
  }
  if (route === "signup" && method === "POST") return signup(request, env);
  if (route === "login" && method === "POST") return login(request, env);
  if (route === "logout" && method === "POST") return logout(request, env);
  if (route === "auth/google" && method === "GET") return googleStart(request, env);
  if (route === "auth/google/callback" && method === "GET") return googleCallback(request, env);

  if (route === "comments" && method === "GET") return listComments(request, env);
  if (route === "comments" && method === "POST") return addComment(request, env);
  if (parts[0] === "comments" && parts.length === 2 && method === "DELETE") {
    return deleteOwned(request, env, "comments", parts[1]);
  }

  if (route === "stories" && method === "GET") return listStories(request, env);
  if (route === "stories" && method === "POST") return addStory(request, env);
  if (parts[0] === "stories" && parts.length === 2 && method === "GET") {
    return getStory(env, parts[1]);
  }
  if (parts[0] === "stories" && parts.length === 2 && method === "DELETE") {
    return deleteOwned(request, env, "stories", parts[1]);
  }

  return json({ error: "Not found." }, 404);
}

/* ---------- accounts ---------- */

async function signup(request, env) {
  const { username, password } = await readJson(request);
  const name = cleanUsername(username);
  const pass = String(password || "");
  if (pass.length < LIMITS.password[0]) {
    throw new HttpError(400, `Password needs at least ${LIMITS.password[0]} characters.`);
  }
  if (pass.length > LIMITS.password[1]) throw new HttpError(400, "That password is too long.");

  const d1 = await db(env);
  const taken = await d1.prepare("SELECT id FROM users WHERE username = ?").bind(name).first();
  if (taken) throw new HttpError(409, "That username is taken. Try another one.");

  const salt = randomHex(16);
  const hash = await hashPassword(pass, salt);
  let user;
  try {
    user = await d1
      .prepare(
        "INSERT INTO users (username, pass_salt, pass_hash, created_at) VALUES (?, ?, ?, ?) RETURNING *",
      )
      .bind(name, salt, hash, now())
      .first();
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new HttpError(409, "That username is taken. Try another one.");
    throw err;
  }
  return startSession(request, env, user, 201);
}

async function login(request, env) {
  const { username, password } = await readJson(request);
  const name = String(username || "").trim();
  const d1 = await db(env);
  const user = name
    ? await d1.prepare("SELECT * FROM users WHERE username = ?").bind(name).first()
    : null;
  const ok =
    user && user.pass_hash && (await hashPassword(String(password || ""), user.pass_salt)) === user.pass_hash;
  if (!ok) {
    if (user && !user.pass_hash) {
      throw new HttpError(401, "This account uses Google. Tap Sign in with Google.");
    }
    throw new HttpError(401, "Wrong username or password.");
  }
  return startSession(request, env, user, 200);
}

async function logout(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (token && env.SCUBA_DB) {
    const d1 = await db(env);
    await d1.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": cookie(request, SESSION_COOKIE, "", 0) });
}

async function startSession(request, env, user, status) {
  const d1 = await db(env);
  const token = randomHex(32);
  const maxAge = SESSION_DAYS * 86400;
  await d1
    .prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(token, user.id, Date.now() + maxAge * 1000)
    .run();
  return json({ user: publicUser(user, env) }, status, {
    "Set-Cookie": cookie(request, SESSION_COOKIE, token, maxAge),
  });
}

async function currentUser(request, env) {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !env.SCUBA_DB) return null;
  const d1 = await db(env);
  return d1
    .prepare(
      "SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token = ? AND sessions.expires_at > ?",
    )
    .bind(token, Date.now())
    .first();
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  if (!user) throw new HttpError(401, "Sign in first.");
  return user;
}

function publicUser(user, env) {
  return { id: user.id, username: user.username, admin: isAdmin(user, env) };
}

function isAdmin(user, env) {
  const admins = String(env.SCUBA_ADMINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(String(user.username).toLowerCase());
}

function cleanUsername(raw) {
  const name = String(raw || "").trim();
  const [min, max] = LIMITS.username;
  if (name.length < min || name.length > max) {
    throw new HttpError(400, `Usernames are ${min} to ${max} characters.`);
  }
  if (!/^[A-Za-z0-9_.]+$/.test(name)) {
    throw new HttpError(400, "Use letters, numbers, dots or underscores only.");
  }
  return name;
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

/* ---------- Google sign in ---------- */

function googleEnabled(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function googleRedirectUri(request) {
  return `${new URL(request.url).origin}/api/scuba/auth/google/callback`;
}

function safeNext(raw) {
  const next = String(raw || "/");
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

async function googleStart(request, env) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  if (!googleEnabled(env)) return redirect(addQuery(next, "auth_error", "google_off"));

  const state = randomHex(16);
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  auth.searchParams.set("redirect_uri", googleRedirectUri(request));
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", "openid email profile");
  auth.searchParams.set("state", state);
  auth.searchParams.set("prompt", "select_account");

  const payload = encodeURIComponent(JSON.stringify({ state, next }));
  return redirect(auth.toString(), { "Set-Cookie": cookie(request, OAUTH_COOKIE, payload, 600) });
}

async function googleCallback(request, env) {
  const url = new URL(request.url);
  let saved = {};
  try {
    saved = JSON.parse(decodeURIComponent(getCookie(request, OAUTH_COOKIE) || "")) || {};
  } catch {
    saved = {};
  }
  const next = safeNext(saved.next);
  const clear = cookie(request, OAUTH_COOKIE, "", 0);
  const fail = (reason) => redirect(addQuery(next, "auth_error", reason), { "Set-Cookie": clear });

  if (!googleEnabled(env)) return fail("google_off");
  if (url.searchParams.get("error")) return fail("google_cancelled");
  const code = url.searchParams.get("code");
  if (!code || !saved.state || url.searchParams.get("state") !== saved.state) return fail("google_state");

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: googleRedirectUri(request),
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) {
    console.error("google token exchange failed", tokenRes.status, await tokenRes.text());
    return fail("google_token");
  }
  const tokens = await tokenRes.json();
  // The ID token came straight from Google over TLS in the code exchange, so
  // its claims can be read without re-checking the signature (OIDC core 3.1.3.7).
  const claims = decodeJwt(tokens.id_token);
  const validIss = claims && ["https://accounts.google.com", "accounts.google.com"].includes(claims.iss);
  if (!claims || !validIss || claims.aud !== env.GOOGLE_CLIENT_ID || claims.exp * 1000 < Date.now()) {
    return fail("google_token");
  }

  const user = await findOrCreateGoogleUser(env, claims);
  const session = await startSession(request, env, user, 200);
  const headers = new Headers({ Location: next, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", session.headers.get("Set-Cookie"));
  headers.append("Set-Cookie", clear);
  return new Response(null, { status: 302, headers });
}

async function findOrCreateGoogleUser(env, claims) {
  const d1 = await db(env);
  const existing = await d1.prepare("SELECT * FROM users WHERE google_sub = ?").bind(claims.sub).first();
  if (existing) return existing;

  const seed =
    String(claims.given_name || (claims.email || "").split("@")[0] || "diver")
      .replace(/[^A-Za-z0-9_.]/g, "")
      .slice(0, 18) || "diver";
  const base = seed.length >= 3 ? seed : `${seed}diver`;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base}${Math.floor(Math.random() * 9000) + 100}`;
    try {
      const user = await d1
        .prepare(
          "INSERT INTO users (username, google_sub, email, created_at) VALUES (?, ?, ?, ?) RETURNING *",
        )
        .bind(candidate, claims.sub, claims.email || null, now())
        .first();
      if (user) return user;
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
      const raced = await d1.prepare("SELECT * FROM users WHERE google_sub = ?").bind(claims.sub).first();
      if (raced) return raced;
    }
  }
  throw new HttpError(500, "Couldn't create your account. Try again.");
}

function decodeJwt(token) {
  try {
    const part = String(token).split(".")[1];
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/* ---------- comments ---------- */

function cleanPage(raw) {
  const page = String(raw || "").trim();
  if (/^story:\d{1,10}$/.test(page)) return page;
  if (page.length <= 300 && /^\/[A-Za-z0-9\-_/.]*$/.test(page) && !page.includes("..")) return page;
  throw new HttpError(400, "Unknown page.");
}

async function listComments(request, env) {
  const page = cleanPage(new URL(request.url).searchParams.get("page"));
  const d1 = await db(env);
  const { results } = await d1
    .prepare(
      `SELECT comments.id, comments.body, comments.created_at, comments.user_id, users.username
       FROM comments JOIN users ON users.id = comments.user_id
       WHERE comments.page = ? ORDER BY comments.id ASC LIMIT 500`,
    )
    .bind(page)
    .all();
  return json({ comments: results });
}

async function addComment(request, env) {
  const user = await requireUser(request, env);
  const input = await readJson(request);
  const page = cleanPage(input.page);
  const body = cleanText(input.body, LIMITS.comment, "Comment");
  if (page.startsWith("story:")) {
    const d1 = await db(env);
    const story = await d1.prepare("SELECT id FROM stories WHERE id = ?").bind(page.slice(6)).first();
    if (!story) throw new HttpError(404, "That story is gone.");
  }
  const d1 = await db(env);
  const row = await d1
    .prepare("INSERT INTO comments (page, user_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING *")
    .bind(page, user.id, body, now())
    .first();
  return json({ comment: { ...row, username: user.username } }, 201);
}

/* ---------- Dive Log stories ---------- */

async function listStories(request, env) {
  const d1 = await db(env);
  const { results } = await d1
    .prepare(
      `SELECT stories.id, stories.title, substr(stories.body, 1, 280) AS excerpt,
              length(stories.body) > 280 AS more, stories.created_at, stories.user_id,
              users.username,
              (SELECT count(*) FROM comments WHERE comments.page = 'story:' || stories.id) AS comment_count
       FROM stories JOIN users ON users.id = stories.user_id
       ORDER BY stories.id DESC LIMIT 200`,
    )
    .all();
  return json({ stories: results });
}

async function getStory(env, rawId) {
  const id = cleanId(rawId);
  const d1 = await db(env);
  const story = await d1
    .prepare(
      `SELECT stories.*, users.username FROM stories JOIN users ON users.id = stories.user_id
       WHERE stories.id = ?`,
    )
    .bind(id)
    .first();
  if (!story) throw new HttpError(404, "That story is gone.");
  return json({ story });
}

async function addStory(request, env) {
  const user = await requireUser(request, env);
  const input = await readJson(request);
  const title = cleanText(input.title, LIMITS.storyTitle, "Title");
  const body = cleanText(input.body, LIMITS.storyBody, "Story");
  const d1 = await db(env);
  const story = await d1
    .prepare("INSERT INTO stories (user_id, title, body, created_at) VALUES (?, ?, ?, ?) RETURNING *")
    .bind(user.id, title, body, now())
    .first();
  return json({ story: { ...story, username: user.username } }, 201);
}

async function deleteOwned(request, env, table, rawId) {
  const user = await requireUser(request, env);
  const id = cleanId(rawId);
  const d1 = await db(env);
  const row = await d1.prepare(`SELECT user_id FROM ${table} WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "Already gone.");
  if (row.user_id !== user.id && !isAdmin(user, env)) throw new HttpError(403, "You can only delete your own posts.");
  const statements = [d1.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id)];
  if (table === "stories") {
    statements.push(d1.prepare("DELETE FROM comments WHERE page = ?").bind(`story:${id}`));
  }
  await d1.batch(statements);
  return json({ ok: true });
}

/* ---------- helpers ---------- */

function cleanId(raw) {
  if (!/^\d{1,10}$/.test(String(raw))) throw new HttpError(404, "Not found.");
  return Number(raw);
}

function cleanText(raw, max, label) {
  const text = String(raw || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) throw new HttpError(400, `${label} can't be empty.`);
  if (text.length > max) throw new HttpError(400, `${label} is too long. Keep it under ${max} characters.`);
  return text;
}

async function readJson(request) {
  const type = request.headers.get("content-type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "Send JSON.");
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    throw new HttpError(400, "Bad request.");
  }
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra },
  });
}

function redirect(location, extra = {}) {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store", ...extra } });
}

function addQuery(path, key, value) {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function cookie(request, name, value, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function randomHex(bytes) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function now() {
  return new Date().toISOString();
}

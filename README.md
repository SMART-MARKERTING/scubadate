# ScubaDate.com

**Putting it live? Read [STEVE-START-HERE.md](STEVE-START-HERE.md).**

Scuba Steve's 2008 to 2009 dating archive, plus a simple community:

- **Accounts.** Sign up with email, password and a display name, or Continue with Google.
- **Email list.** An unchecked "email me" box on sign up. Opt ins are saved with a timestamp.
  Admins download the list as a CSV, and new signups can be pushed to a CRM by webhook.
- **Comments.** Signed in readers comment on every post. Only display names show, never emails.
- **Dive Log.** Readers post their own dating stories at `/dive-log/`, and others comment on them.
- **Phone friendly.** Sticky header with a Menu button and 48px tap rows. Tested on every page
  at iPhone SE, iPhone 13, Pixel 7 and Galaxy S9+ sizes.

Plain static HTML in `public/` plus one small API in `functions/`. Runs on Cloudflare Pages
with a free Cloudflare D1 database. No build step.

## What's where

| Path | What it is |
| --- | --- |
| `public/` | The whole site. Every page is a static `index.html`. |
| `public/assets/style.css` | All styling. Colors live at the top in `:root`. |
| `public/assets/community.js` | Sign in, comments, Dive Log and the phone menu. |
| `public/join/` | Sign up and sign in page. |
| `public/dive-log/` | Reader stories. `dive-log/story/?id=N` shows one story. |
| `functions/_scuba.js` | The API: accounts, Google sign in, comments, stories, email export. |
| `functions/api/scuba/[[path]].js` | Routes every `/api/scuba/*` request to `_scuba.js`. |
| `public/_redirects` | Old WordPress URLs pointed at their new homes. |

## Settings (Cloudflare Pages > Settings)

| Name | Kind | What it does |
| --- | --- | --- |
| `SCUBA_DB` | D1 binding | **Required.** The database. Tables create themselves. |
| `SCUBA_ADMINS` | Variable | Comma separated admin emails. Admins delete anything and download the email list. |
| `SCUBA_SIGNUP_WEBHOOK` | Variable | Optional. Each new account is POSTed here as JSON for a CRM. |
| `GOOGLE_CLIENT_ID` | Variable | Optional. Turns on Continue with Google (with the secret). |
| `GOOGLE_CLIENT_SECRET` | Secret | Optional. See step 7 of the start guide. |

Redeploy after changing any of them.

## The database

One D1 database with four tables:

- `users`: email (unique), name, password hash, google_sub, marketing_opt_in, opt_in_at, source, created_at
- `sessions`: sign in sessions, 60 days
- `comments`: page, user, body. Story comments use the page `story:<id>`
- `stories`: Dive Log posts

Comment page keys are paths relative to the site root, like `/for-guys/the-naked-man/`, so data
from the mykoal.com/scuba-steve copy lines up with this site exactly.

### Moving data between databases

Same code, same tables, so a straight copy works. From a folder with this repo, logged in with
`npx wrangler login`:

```bash
# from the old site's Cloudflare account
npx wrangler d1 export OLD_DB_NAME --remote --no-schema --output scubadate-data.sql
# into the new one (a fresh database that has had at least one visit)
npx wrangler d1 execute scubadate --remote --file scubadate-data.sql
```

Back up any time with `npx wrangler d1 export scubadate --remote --output backup.sql`.

## Signup webhook payload

```json
{ "email": "jane@gmail.com", "name": "Jane", "marketing_opt_in": true,
  "opt_in_at": "2026-12-01T06:24:13Z", "source": "scubadate_signup",
  "site": "scubadate.com", "created_at": "2026-12-01T06:24:13Z" }
```

`source` is `scubadate_signup` or `scubadate_google_signup`.

## Run it on your computer

```bash
npm install
npm run dev
```

Open <http://localhost:8788>. It uses a local database, so nothing touches the live site.
For local Google or admin testing, put settings in a `.dev.vars` file, one `NAME=value` per line.

## API

All under `/api/scuba/`. JSON in, JSON out. The session is an HttpOnly cookie.

| Method | Path | Does |
| --- | --- | --- |
| GET | `config` | `{ google, ready }` |
| GET | `me` | The signed in user or `null` |
| POST | `signup` | `{ email, password, name, optin }` |
| POST | `login` | `{ email, password }` |
| POST | `logout` | Ends the session |
| GET | `auth/google?next=/path&optin=1` | Starts Google sign in |
| GET | `comments?page=/for-guys/the-naked-man/` | Comments for a page |
| POST | `comments` | `{ page, body }` (signed in) |
| DELETE | `comments/:id` | Your own, or any if admin |
| GET | `stories` | Dive Log list |
| GET | `stories/:id` | One story |
| POST | `stories` | `{ title, body }` (signed in) |
| DELETE | `stories/:id` | Your own, or any if admin |
| GET | `admin/emails.csv` | Opted in emails as CSV. `?all=1` for everyone. Admins only |

Passwords are hashed with PBKDF2. Emails are never returned by public endpoints. Comment and
story text is always shown as plain text, so nobody can inject HTML or scripts. Google accounts
link to an existing account with the same verified email instead of making a duplicate.

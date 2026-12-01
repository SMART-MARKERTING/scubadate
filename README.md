# ScubaDate.com

Scuba Steve's 2008 to 2009 dating archive, plus a simple community:

- **Accounts.** Sign up with a username and password, or Sign in with Google.
- **Comments.** Signed in readers can comment on every post.
- **Dive Log.** Readers post their own dating stories at `/dive-log/`, and others comment on them.

It's plain static HTML in `public/` with one small API in `functions/`. It runs on
Cloudflare Pages with a free D1 database. No build step.

## What's where

| Path | What it is |
| --- | --- |
| `public/` | The whole site. Every page is a static `index.html`. |
| `public/assets/style.css` | All styling. Colors live at the top in `:root`. |
| `public/assets/community.js` | Sign in, comments and Dive Log in the browser. |
| `public/join/` | Sign up and sign in page. |
| `public/dive-log/` | Reader stories list. `dive-log/story/?id=N` shows one story. |
| `functions/_scuba.js` | The API: accounts, Google sign in, comments, stories. |
| `functions/api/scuba/[[path]].js` | Routes every `/api/scuba/*` request to `_scuba.js`. |
| `public/_redirects` | Old WordPress URLs pointed at their new homes. |

## Put it online (Cloudflare Pages)

1. **Create the database.** Cloudflare dashboard > Storage & Databases > D1 > Create.
   Name it `scubadate`. Leave it empty. The tables build themselves on the first visit.
2. **Create the site.** Workers & Pages > Create > Pages > Connect to Git, pick this repo.
   - Framework preset: None
   - Build command: leave blank
   - Build output directory: `public`
3. **Connect the database.** Your Pages project > Settings > Bindings > Add > D1 database.
   Variable name `SCUBA_DB`, database `scubadate`. Add it for Production and Preview.
4. **Redeploy** (Deployments > ... > Retry deployment) so the binding takes effect.
5. **Add your domain.** Custom domains > Set up a domain > `scubadate.com`.

That's it. Sign up works right away. Google sign in turns on once you add the keys below.

## Turn on "Sign in with Google"

1. Go to <https://console.cloud.google.com/apis/credentials> and create a project if you need one.
2. Configure the OAuth consent screen: External, app name ScubaDate, your support email. Publish it.
3. Create credentials > OAuth client ID > Web application.
   - Authorized redirect URI: `https://scubadate.com/api/scuba/auth/google/callback`
   - Add your `*.pages.dev` address the same way if you want it to work there too.
4. In Cloudflare: Pages project > Settings > Variables and secrets. Add
   - `GOOGLE_CLIENT_ID` (plain text)
   - `GOOGLE_CLIENT_SECRET` (secret)
5. Redeploy. The Google button shows up on `/join/` by itself.

## Moderation

Set `SCUBA_ADMINS` to a comma separated list of usernames, like `scubasteve,mykoal`.
Those accounts get a Delete link on every comment and story. Everyone else can only
delete their own.

## Run it on your computer

```bash
npm install
npm run dev
```

Open <http://localhost:8788>. It uses a local database, so nothing touches the live site.
To try Google sign in locally, put the two Google keys in a `.dev.vars` file
(`GOOGLE_CLIENT_ID=...` one per line) and add `http://localhost:8788/api/scuba/auth/google/callback`
as a redirect URI in Google.

## API

All under `/api/scuba/`. JSON in, JSON out. The session is an HttpOnly cookie.

| Method | Path | Does |
| --- | --- | --- |
| GET | `config` | `{ google, ready }` |
| GET | `me` | The signed in user or `null` |
| POST | `signup` | `{ username, password }` |
| POST | `login` | `{ username, password }` |
| POST | `logout` | Ends the session |
| GET | `auth/google?next=/path` | Starts Google sign in |
| GET | `comments?page=/for-guys/the-naked-man/` | Comments for a page |
| POST | `comments` | `{ page, body }` (signed in) |
| DELETE | `comments/:id` | Your own, or any if admin |
| GET | `stories` | Dive Log list |
| GET | `stories/:id` | One story |
| POST | `stories` | `{ title, body }` (signed in) |
| DELETE | `stories/:id` | Your own, or any if admin |

Passwords are hashed with PBKDF2. Comment and story text is always shown as plain text,
so nobody can inject HTML or scripts.

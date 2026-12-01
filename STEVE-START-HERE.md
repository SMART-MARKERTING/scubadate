# Steve: put ScubaDate.com live

About 20 minutes of clicking. No code. Everything runs on your Cloudflare account,
and the database that stores every signup email lives there too.

You need: your GitHub login (Smannenbach), your Cloudflare login, and your Spaceship login.

## 1. Make your own copy of the code

1. Accept the GitHub invite to `SMART-MARKERTING/scubadate` (check your email).
2. Open <https://github.com/SMART-MARKERTING/scubadate>.
3. Click the green **Use this template** button, then **Create a new repository**.
4. Owner: **Smannenbach**. Name: **scubadate**. Pick **Private**. Click **Create repository**.

That copy is yours. Cloudflare will publish the site from it, and every change you
push there goes live on its own.

## 2. Create the database

1. Log in to Cloudflare. In the left menu open **Storage & Databases**, then **D1 SQL Database**.
2. Click **Create Database**. Name it **scubadate**. Click **Create**.

Leave it empty. The site builds its own tables the first time someone visits.

## 3. Publish the site

1. Left menu: **Workers & Pages**. Click **Create**, choose the **Pages** tab,
   then **Import an existing Git repository**.
2. Connect GitHub if it asks, and pick **Smannenbach/scubadate**.
3. On the build settings screen:
   * Framework preset: **None**
   * Build command: leave it **empty**
   * Build output directory: **public**
4. Click **Save and Deploy**. You'll get a test address like `scubadate.pages.dev`.

## 4. Plug the database into the site

1. Open your new **scubadate** Pages project. Go to **Settings**, then **Bindings**.
2. Click **Add**, choose **D1 database**.
3. Variable name: **SCUBA_DB** (exactly like that). Database: **scubadate**. Save.
4. Still in Settings, open **Variables and Secrets** and add:
   * `SCUBA_ADMINS` = the email you'll sign up with on the site. This makes you the admin.
5. Go to **Deployments**, open the **...** menu on the latest one, click **Retry deployment**.
   Settings only kick in after a redeploy.

Test it: open your `pages.dev` address, tap **Sign In**, create an account with that admin
email. If it lets you in, the database is working.

## 5. Point scubadate.com at it (Spaceship)

1. In Cloudflare, click **Add a domain** (on the home screen), type **scubadate.com**,
   pick the **Free** plan, and keep going. Cloudflare shows you **two nameservers**.
   Copy them.
2. Log in to Spaceship. Open **Domain Manager**, click **scubadate.com**, find
   **Nameservers**, switch to **Custom**, paste the two Cloudflare nameservers, save.
3. Wait until Cloudflare emails you that scubadate.com is active. Usually under an hour,
   sometimes longer.
4. Back in your Pages project: **Custom domains**, **Set up a custom domain**,
   type **scubadate.com**, activate. Do it once more for **www.scubadate.com**.

Heads up: if you use email on @scubadate.com, check that Cloudflare copied your MX records
during step 1 before you switch nameservers.

## 6. Get your email list

Every signup's email is saved in the database. People who tick the box
"Email me new Dive Log stories and dating tips" are marked as opted in, with the date.

* **Easiest:** sign in on scubadate.com with your admin email. Open the menu and tap
  **Download email list**. You get a spreadsheet (CSV) of everyone who opted in.
  Add `?all=1` to that link's address to get every account.
* **Straight from the database:** Cloudflare > D1 > scubadate > **Console**, then run
  `SELECT email, name, marketing_opt_in, created_at FROM users;`
* **Auto send to your CRM:** add a variable `SCUBA_SIGNUP_WEBHOOK` set to your CRM's inbound
  webhook URL, then redeploy. Every new signup gets posted there with email, name and
  opt in status.

Only market to people with `marketing_opt_in = 1`. Every marketing email needs an
unsubscribe link and your mailing address.

## 7. Optional: Sign in with Google

1. <https://console.cloud.google.com/apis/credentials>. Set up the OAuth consent screen
   (External, app name ScubaDate, your email). Google will want a privacy policy link.
2. **Create credentials**, **OAuth client ID**, **Web application**.
   Authorized redirect URI: `https://scubadate.com/api/scuba/auth/google/callback`
3. In your Pages project, **Variables and Secrets**, add `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET` (mark the secret as a secret). Redeploy.

The **Continue with Google** button appears on its own once those are set.

## Stuck?

Text Myke. Or open the repo in Claude Code and paste this file.

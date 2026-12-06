<div align="center">

<img src="public/icon-192.png" width="96" alt="Open Beans logo" />

# Open Beans

**Dial in your perfect brew.**

A minimal, mobile-first coffee tracker, made for **single dosers**: when you
weigh in beans per shot and keep several bags open at once, every bean needs
its own grinder setting, dose, and brew time. Open Beans keeps every bag on
a swipeable shelf — with a photo, a rating, and one auto-saving recipe per
brew style — so the next espresso starts where the last one left off, not
from memory. Entirely serverless on Cloudflare's free tier: no server to
run, nothing to back up, installs like an app.

[![React Router 8](https://img.shields.io/badge/React%20Router-8-f44250?logo=reactrouter&logoColor=white)](https://reactrouter.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![D1](https://img.shields.io/badge/D1-SQLite-003b57?logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Drizzle](https://img.shields.io/badge/Drizzle-ORM-c5f74f?logo=drizzle&logoColor=black)](https://orm.drizzle.team)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind-4-06b6d4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![PWA](https://img.shields.io/badge/PWA-installable-5a0fc8)](#-install-it-like-an-app)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<br />

<img src="docs/screenshots/home.png" width="260" alt="Bean carousel with photo, rating and style pills" />&nbsp;
<img src="docs/screenshots/recipes.png" width="260" alt="Recipe card with auto-saving sliders" />&nbsp;
<img src="docs/screenshots/settings.png" width="260" alt="Settings with styles and recipe templates" />

</div>

---

## Contents

- [Feature Tour](#feature-tour)
- [How It's Built](#how-its-built)
- [Self-Hosting Guide](#self-hosting-guide)
  - [1. Prerequisites](#1-prerequisites)
  - [2. Clone and Install](#2-clone-and-install)
  - [3. Create the D1 Database and R2 Bucket](#3-create-the-d1-database-and-r2-bucket)
  - [4. Run It Locally](#4-run-it-locally)
  - [5. Deploy](#5-deploy)
  - [6. Add a Custom Domain](#6-add-a-custom-domain)
  - [7. Turn On the Login Gate](#7-turn-on-the-login-gate)
  - [8. Optional: Host a Second Instance](#8-optional-host-a-second-instance)
  - [9. Optional: Connect an Espresso Machine Display](#9-optional-connect-an-espresso-machine-display)
  - [10. Optional: Scan Bags with Claude](#10-optional-scan-bags-with-claude)
- [Migrating from the Flask Version](#migrating-from-the-flask-version)
- [Install It Like an App](#-install-it-like-an-app)
- [Security Model](#security-model)
- [Development](#development)
- [Project Structure](#project-structure)
- [License](#license)

---

## Feature Tour

### 🫘 Your Open Bags, One Shelf

<img align="right" src="docs/screenshots/home.png" width="235" alt="Bean carousel" />

Every bag you're currently brewing is a full-height card in a snap-scrolling
carousel: photo of the bag, a 1–3 star rating, and pills showing which brew
styles you've dialled in for it. Swipe between bags, tap one to get to its
recipes — and when a bag is empty, one tap archives it. New bags join the
end of the shelf; drag them into the order you like under **Settings →
Shelf order**.

<br clear="right" />

### 📦 The Archive Remembers Every Bag

<img align="left" src="docs/screenshots/archive.png" width="235" alt="Searchable archive with ratings and restore" />

Archived beans aren't gone — they're the app's memory. Every bag you've ever
finished sits in a searchable list with its rating, its style chips, and all
of its recipes fully intact.

This is where the app pays off: rebuy a bean months later, hit **Restore**,
and it's back on the shelf with the exact grinder setting, dose, and brew
time you'd dialled in last time. No re-dialling, no guessing which of the
three-star bags it was — the search box finds it by brand or name.

<br clear="left" />

### ⏱️ Recipes That Save Themselves

<img align="right" src="docs/screenshots/recipes.png" width="235" alt="Recipe sliders" />

Each bean holds one recipe per template — single espresso, double espresso,
filter — as cards in a carousel. A recipe is four sliders: **bean amount**,
**grinder setting**, **cup weight**, and **brew time**, each with +/− buttons
for single-step nudges.

There is no save button. Move a slider and the value is persisted moments
later; walk away mid-adjustment and nothing is lost. Ranges, step sizes and
starting values all come from the recipe template.

<br clear="right" />

### 🏷️ Styles and Templates, Yours to Shape

<img align="left" src="docs/screenshots/settings.png" width="235" alt="Settings" />

**Styles** are brew methods — Espresso, Filter, whatever you drink — and
group the recipe templates. **Templates** define a specific brew (e.g.
*Espresso Small*): min, max, step, and default for each of the four sliders.
Add as many as you like, drag to reorder them, and each template can be
added once per bean.

The theme — light, dark, or follow-the-system — lives here too, stored in
the database so every device agrees.

<br clear="left" />

### 🌀 Recalibrate After a Clean

Cleaning a single-doser grinder means unscrewing the burrs, and the zero
point drifts every time — a recipe that used to say "dial to 8" might need
6 or 10 to grind the same after a clean. Settings has a running grinder
offset for this: tell it what a known setting used to read and what it
reads now, and every recipe's "dial to" number shifts automatically.
Recipes themselves are never rewritten, so nothing about your dial-in
history is lost, and repeated recalibrations compose — no mental math
required.

### 📷 Scan a Bag Instead of Typing

Adding a bag can start with a photo of its label: Claude reads the roaster
and the coffee's name, searches the web for the roaster's page, and brings
back the shop's photo of the bag. You check what was read, pick the shop's
photo or your own, and add the bean. Optional, with your own Anthropic API
key ([setup](#10-optional-scan-bags-with-claude)).

### 🔐 One Passphrase, Once per Device

The Worker ships a built-in login gate: enter your passphrase once on each
device and a signed cookie keeps you in for a year. Pages, data, and photos
are all behind it — no Cloudflare Access, no OAuth dance, no session that
expires mid-espresso. Changing the secret logs out every device at once.

---

## How It's Built

**No servers, no containers.** One Cloudflare Worker serves the
server-rendered React app, gates every request behind the login cookie, and
talks to D1 (SQLite) through Drizzle. Bean photos are downscaled in the
browser before upload and streamed out of a private R2 bucket by the same
Worker. Pushing to `main` deploys via Workers Builds.

```mermaid
flowchart LR
    subgraph Device["📱 Browser / installed PWA"]
        UI[React UI]
    end
    subgraph Worker["Cloudflare Worker · open-beans"]
        Gate[Login gate<br/>signed cookie]
        RR[React Router<br/>loaders + actions]
        IMG["/images/:key"]
    end
    UI --> Gate
    Gate --> RR
    Gate --> IMG
    RR -->|Drizzle ORM| D1[(D1 · SQLite)]
    IMG --> R2[[R2 · bean photos]]
    UI -.->|hashed JS/CSS/icons| Assets[Static assets]
    GH[GitHub push to main] -->|Workers Builds:<br/>migrate + deploy| Worker
```

| Layer | Choice |
|---|---|
| Framework | React Router 8 (framework mode, SSR) + React 19 + TypeScript |
| Runtime | Cloudflare Workers |
| Database | Cloudflare D1 (SQLite) via Drizzle ORM, migrations via `drizzle-kit` + `wrangler` |
| Photos | Cloudflare R2, private bucket; client-side canvas downscale before upload |
| Styling | Tailwind CSS 4, the original app's design tokens ported to `@theme` |
| Drag & drop | dnd-kit (shelf order and template reordering) |
| Auth | Hand-rolled passphrase gate in the Worker — HMAC-signed year-long cookie |
| CI/CD | Cloudflare Workers Builds — build, apply D1 migrations, deploy on push |

The schema intentionally keeps the table and column names of the original
Flask/SQLAlchemy app, so data from a legacy instance imports without any
transformation.

---

## Self-Hosting Guide

One Worker, one D1 database, one R2 bucket — all comfortably inside
Cloudflare's free tier.

### 1. Prerequisites

- A [Cloudflare](https://dash.cloudflare.com) account
- Node.js **20+** and npm
- A GitHub account, if you want push-to-deploy

### 2. Clone and Install

```bash
git clone <your-fork-url>
cd open-beans
npm install
```

### 3. Create the D1 Database and R2 Bucket

```bash
npx wrangler login
npx wrangler d1 create open-beans-db
npx wrangler r2 bucket create open-beans-images
```

Copy the `database_id` that `d1 create` prints into
[`wrangler.jsonc`](wrangler.jsonc), then create the tables:

```bash
npm run db:migrate:remote
```

### 4. Run It Locally

```bash
npm run db:migrate:local   # tables in the local D1 emulator
npm run dev                # http://localhost:5173
```

On an empty database the app seeds the default styles (Espresso, Filter) and
three recipe templates on first request — add a bean and you're brewing.

### 5. Deploy

**Push-to-deploy (recommended).** In the dashboard: **Workers & Pages →
Create → Import a repository**, pick your fork, and configure:

| Setting | Value |
|---|---|
| Project name | `open-beans` (must match `name` in `wrangler.jsonc`) |
| Build command | `npm run build` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |

Every push to `main` now builds, applies pending migrations, and deploys.
Future schema changes are just: edit `app/db/schema.ts`, `npm run
db:generate`, commit.

**Or from your machine:** `npm run deploy`.

> `wrangler.jsonc` sets `workers_dev: false` — the Worker is only reachable
> through the custom domain you attach next, and deploys can't silently
> re-enable the `workers.dev` URL.

### 6. Add a Custom Domain

Dashboard → your Worker → **Settings → Domains & Routes → Add → Custom
domain**. Cloudflare creates the DNS record and certificate; the app is live
seconds later.

The domain must already be an **active zone on your Cloudflare account** —
i.e. added under Websites with its nameservers pointed at Cloudflare. A
domain hosted elsewhere won't appear here. (Prefer a `workers.dev` URL
instead? Remove `workers_dev: false` from `wrangler.jsonc` and redeploy —
but set the login gate below first.)

### 7. Turn On the Login Gate

Dashboard → your Worker → **Settings → Variables and Secrets** → add a
**Secret** named `AUTH_PASSPHRASE` with a passphrase you can type on a phone
keyboard. It takes effect immediately — no redeploy.

Until the secret exists the gate is off (fail-open), so a fresh deploy can
never lock you out.

### 8. Optional: Host a Second Instance

The app is single-user, so a friend gets their own instance — separate
Worker, D1 database, R2 bucket and passphrase — defined as a Wrangler
environment in [`wrangler.jsonc`](wrangler.jsonc) (see `env.second`).
D1 and R2 bindings don't inherit into environments, so they're repeated
there. As with the main instance, the custom domain is attached in the
dashboard rather than in the config.

The Cloudflare Vite plugin picks the environment **at build time**, so
select it with `CLOUDFLARE_ENV` when building; `wrangler deploy` then
deploys whatever was built (don't pass `--env` to it).

**Setting one up:**

1. Copy the `env` block under a new name, then create its D1 database and
   R2 bucket and fill in their names and the `database_id`.
2. `CLOUDFLARE_ENV=<env> npm run build && npx wrangler deploy` — with no
   domain attached, the Worker isn't reachable yet.
3. `npx wrangler secret put AUTH_PASSPHRASE --name <worker-name>`. The login
   gate is off until this secret exists, so set it **before** attaching a
   domain.
4. Attach the custom domain (Worker → **Settings → Domains & Routes**).

**Push-to-deploy:** in the dashboard, connect the same repository to the
new Worker (**Settings → Build**) with:

| Setting | Value |
|---|---|
| Build command | `CLOUDFLARE_ENV=<env> npm run build` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote --env <env> && npx wrangler deploy` |

The `--env` on the migration step matters: unlike `wrangler deploy`,
`wrangler d1 migrations` doesn't follow the build output's config and
always reads `wrangler.jsonc` itself. Without `--env` it would migrate the
**main** instance's database (usually already done, so it reports "No
migrations to apply") and then deploy code expecting a schema the second
database doesn't have yet.

Every push to `main` then builds, migrates and deploys each instance
independently. To deploy by hand instead:

```bash
npm run deploy:all                  # both instances
npm run db:migrate:remote:all       # apply pending migrations to both DBs
```

---

### 9. Optional: Connect an Espresso Machine Display

A display on the espresso machine (such as the
[MaraX Timer](https://github.com/thkleinert/maraXcode)) can show the open
bags with their recipes, adjust a recipe after a shot, and add a bag it
scanned with its camera. It can't use the
passphrase login, so it gets its own token: add a **Secret** named
`DISPLAY_TOKEN` (e.g. from `openssl rand -hex 32`) the same way as the
passphrase, and put the same value into the display's configuration.

Without the secret the display API doesn't exist (every route answers
404), so this is off until you turn it on. Rotating the secret locks out
the display and nothing else.

The display sends `Authorization: Bearer <token>` with every request:

| Request | Answer |
|---|---|
| `GET /api/display` | The open bags with their recipes, as below. Send the last `ETag` in `If-None-Match` to get a bodiless `304` while nothing has changed. |
| `GET /api/display/images/<key>` | The bag photo a bean's `image` names, only for open bags. Usually a JPEG of at most 1280 px, but small uploads, GIFs and imported photos keep their original format and size, so check `Content-Type`. Add `?size=120` or `?size=240` for a square PNG thumbnail of that many pixels, cropped to fill it, which any display can decode. |
| `PATCH /api/display/recipes/<id>` | Body with one or more of `dose`, `yield`, `grind`, `time`, e.g. `{"grind": 13}`. Values snap to the nearest slider step. Answers the updated recipe; `400` with an `error` message for a value outside the recipe's limits. |
| `POST /api/display/scan` | A bag photo as the raw body (`Content-Type: image/jpeg`, at most 3.75 MB) is [scanned](#10-optional-scan-bags-with-claude) like on the Add page; this can take up to 2.5 minutes. Answers `{"brand", "name", "productUrl", "shopImageUrl", "shopImageSignature"}`, empty strings for what wasn't found; `404` while scanning is off, `422` with an `error` message when the photo can't be read, `413` for a larger photo. |
| `POST /api/display/beans` | Adds an open bag at the end of the shelf, like the Add page. A `multipart/form-data` body with `brand` and `name` (required, at most 100 characters each), the scan's `shopImageUrl` with its `shopImageSignature`, and the scanned photo as the file `photo`. The bag gets the shop's photo, or the scanned photo when there's none or it can't be fetched. Answers `201` with the new bag in the list's shape (no recipes yet); `400` with an `error` message for missing fields or a shop photo without a valid signature. |

```json
{
  "beans": [{
    "id": 3, "brand": "Roastery A", "name": "Ethiopia Guji", "rating": 3,
    "image": "/api/display/images/0f1c…_guji.jpg",
    "recipes": [{
      "id": 7, "name": "Espresso Small", "style": "Espresso",
      "dose": 18, "yield": 36, "grind": 12, "time": 28,
      "limits": {
        "dose":  { "min": 10, "max": 25, "step": 0.5 },
        "yield": { "min": 20, "max": 60, "step": 0.5 },
        "grind": { "min": 0,  "max": 25, "step": 1 },
        "time":  { "min": 20, "max": 45, "step": 1 }
      }
    }]
  }]
}
```

Beans come in the shelf order set in the app (Settings → Shelf order),
recipes in the same order as on the bean's page. `grind` is what to
dial the grinder to, with the [recalibration offset](#-recalibrate-after-a-clean)
applied, and so are its limits; a changed setting is stored without the
offset, exactly like a slider move in the app. Values the database doesn't
hold, or holds as text that isn't a number, show the template's defaults.
The app saves only the sliders you move, so a bean page left open on a
phone doesn't undo a change made on the display.

A display with a camera scans a bag in two steps: it sends the photo to
`/scan`, shows what was read, and on a tap sends brand, name and the photo
again to `/beans`. `shopImageSignature` is an HMAC of the shop photo's
address keyed by the display token: `/beans` fetches a shop photo only with
it, so the token can't make the Worker fetch an address of its own choosing.

### 10. Optional: Scan Bags with Claude

The **Scan the bag** button on the Add page sends the photo to Claude
(Anthropic's API) from the Worker. Claude reads brand and name from the
label and uses web search to find the roaster's page for that coffee; the
Worker then takes the photo the page announces for link previews
(`og:image`). Nothing is saved until you add the bean, and the shop's photo
is copied into your R2 bucket then, so the bean doesn't depend on the shop.

1. Create an API key in the [Anthropic Console](https://console.anthropic.com/)
   (it needs credit on the account). If scans find no shop pages, check that
   web search is enabled in the Console's settings for the organization.
2. Add it as a **Secret** named `ANTHROPIC_API_KEY`, the same way as the
   passphrase.

Without the secret the button doesn't show and `/scan` answers 404, as does
the display's `/api/display/scan`. It also
stays off while the login gate is open (no `AUTH_PASSPHRASE`), so nobody else
can run up your API bill. A scan
uses Claude Opus 5.5 with up to three web searches and costs roughly
$0.10–0.20; the model is set in `app/lib/scan.server.ts`.

---

## Migrating from the Flask Version

Coming from the original self-hosted Flask/SQLite version of Open Beans?
Your data ports losslessly. Do this **before** first visiting the deployed
app — an empty database seeds default styles/templates on first request,
which would collide with imported IDs (if that happened, the wipe command is
below).

```bash
# 1. Export the old data as D1-ready SQL (explicit column names,
#    image paths rewritten from /static/uploads/* to /images/*)
python3 scripts/export-data.py /path/to/old/instance/db.sqlite > data.sql

# 2. Import into D1
npx wrangler d1 execute open-beans-db --remote --file=data.sql

# 3. Upload the bean photos to R2 (filenames must stay unchanged —
#    the database references them, and the file extension determines
#    the content type they're served with)
cd /path/to/old/static/uploads
for f in *; do npx wrangler r2 object put "open-beans-images/$f" --file "$f" --remote; done
```

Stop the old container before copying `db.sqlite` so nothing writes to it
mid-copy. If the app seeded defaults before your import, clear them first:

```bash
npx wrangler d1 execute open-beans-db --remote --command \
  "DELETE FROM recipe; DELETE FROM recipe_template; DELETE FROM tag; DELETE FROM app_settings;"
```

Databases from before the styles/recipes feature carry recipes that aren't
linked to any template — they show up with generic slider ranges and no
style. Link them by name, in this order:

1. **Open the app once.** An imported database with no styles gets the
   default styles and recipe templates seeded on that first request; nothing
   exists to link to before it.
2. **Look up the real template IDs** — don't assume they're 1, 2, 3:

   ```bash
   npx wrangler d1 execute open-beans-db --remote \
     --command "SELECT id, name FROM recipe_template ORDER BY id;"
   ```

3. **Link the recipes**, substituting those IDs:

   ```bash
   npx wrangler d1 execute open-beans-db --remote --command \
     "UPDATE recipe SET template_id=1, name='Espresso Small' WHERE template_id IS NULL AND name IN ('Small','small');
      UPDATE recipe SET template_id=2, name='Espresso Large' WHERE template_id IS NULL AND name='Large';
      UPDATE recipe SET template_id=3 WHERE template_id IS NULL AND name='Filter';"
   ```

Adjust the names on the right to match whatever your old install called its
brews. Anything left unlinked still works — it just falls back to generic
slider ranges, and you can point it at a template later.

If step 2 returns no rows, your import brought styles but no templates
(seeding skips a database that already has styles): create the recipes you
want in **Settings → Recipes** first, then use their IDs here.

To rehearse the whole thing safely, run the same commands with `--local` and
check the result with `npm run dev`.

---

## 📲 Install It Like an App

Open Beans is an installable PWA. On your phone, open your domain in the
browser, log in once, and use **Add to Home Screen** (iOS Safari) or the
install prompt (Android Chrome). You get a full-screen app with
pull-to-refresh, and the login cookie means you won't see the gate again on
that device for a year.

The service worker is deliberately a pass-through — it exists for
installability and never caches data, so the app always shows the current
state and two devices never disagree.

---

## Security Model

- **Everything dynamic sits behind the login gate.** The Worker checks the
  cookie before React Router ever runs: pages, form actions, data requests,
  and the `/images/*` photo proxy all require it. Only the static build
  assets (JS/CSS bundles, icons, manifest, service worker) are public —
  Cloudflare serves those ahead of the Worker, and they contain no data.
- **The cookie is an expiry timestamp signed with HMAC-SHA256** (keyed by
  your passphrase), `HttpOnly`, `Secure`, `SameSite=Lax`, valid for one
  year. There is no session store to leak or maintain; **rotating the
  passphrase invalidates every cookie instantly**. Login responses compare
  HMACs rather than raw strings, so timing doesn't leak the passphrase.
- **Fail-open by design, once.** With no `AUTH_PASSPHRASE` secret set the
  gate is disabled — that's what makes the first deploy safe. Set the secret
  as part of setup and verify you get the login page before putting real
  data in.
- **Photos are private.** The R2 bucket has no public access; images are
  streamed through the authenticated Worker route with immutable cache
  headers (keys are unique per upload), plus `nosniff` and a sandboxing CSP
  so a stored file can never execute as a document. Uploads are validated
  server-side against a MIME allow-list (JPEG/PNG/WebP/GIF/AVIF — notably
  *not* SVG, which can carry script) with an 8 MB cap, and downscaled
  client-side to ≤1280 px JPEG.
- **The display token reaches little.** Requests under `/api/display` skip
  the cookie gate and need the `DISPLAY_TOKEN` bearer token instead
  (compared as SHA-256 digests, so timing doesn't leak it). With it a
  device can read the open bags, their recipes and their photos, change
  the four recipe values of an open bag within the template's limits, scan
  a bag photo (with scanning on) and add a new bag with brand, name and
  photo — nothing archived, no settings or templates, and it can't change
  or archive a bag. The shop photo a new bag gets must carry the signature
  the scan gave it. Unlike the login gate this fails closed: no secret, no
  API.
- **Scanning sends only the photo.** With `ANTHROPIC_API_KEY` set, a scan
  sends the bag photo to Anthropic's API, nothing from the database. The
  key stays a Worker secret and never reaches the browser. The Worker
  fetches only public `https` addresses on named hosts for the shop page and
  photo, with timeouts and size caps, and stores a shop photo only if it is
  JPEG/PNG/WebP/AVIF.
- **The database is never exposed.** D1 is reachable only through the
  Worker's Drizzle queries; all mutations are POST actions.
- **Single-user by scope.** There are no accounts or roles — one passphrase
  guards one household's coffee data. If you need per-user data or audit
  trails, put Cloudflare Access in front instead (and accept its
  session-expiry UX inside an installed PWA).

---

## Development

```bash
npm run dev                # Vite dev server + local D1/R2 emulators
npm run db:migrate:local   # apply migrations to the local database
npm run db:generate        # generate a migration from schema.ts changes
npm run typecheck          # wrangler types + react-router typegen + tsc
npm test                   # unit tests (Node's built-in runner)
npm run build              # production build
npm run deploy             # build + deploy from your machine
```

Put `AUTH_PASSPHRASE=whatever` in `.dev.vars` (gitignored) to exercise the
login gate locally; leave it unset to skip it. Likewise `DISPLAY_TOKEN=…`
turns on the display API locally, and `ANTHROPIC_API_KEY=…` scanning
(real API calls, billed).

---

## Project Structure

```
app/
  root.tsx               Layout, theme script, pull-to-refresh, SW registration
  routes.ts              Route config
  app.css                Tailwind 4 theme — the legacy design tokens
  db/
    schema.ts            Drizzle schema (legacy-compatible names)
    index.ts             D1 client + first-run seeding
  lib/
    images.server.ts     R2 upload with type/size validation
    image-client.ts      Canvas downscale before upload
    image-types.ts       Photo content types and response headers
    display.ts           Recipes in the display's shape, checks its changes
    display-add.ts       The display's scan and new bag: body limits, fields, signature
    scan.ts              Scan answer format, its checks, the shop page's photo
    scan.server.ts       Scanning a bag photo with Claude and web search
    template-form.server.ts  Shared recipe-template form parsing
  components/            RecipeCard (sliders), StarRating, TemplateForm,
                         ThemeToggle, carousel dots, icons
  routes/                home, bean, add, archive, settings,
                         template-new/edit, images (R2 proxy), scan, theme
workers/app.ts           Worker entry: login gate + React Router handler
workers/display-api.ts   Token-protected API for an espresso machine display
test/                    Unit tests (npm test)
drizzle/                 Generated SQL migrations (applied by wrangler)
scripts/export-data.py   Legacy SQLite → D1 export
public/                  PWA manifest, icons, pass-through service worker
docs/screenshots/        README screenshots
wrangler.jsonc           Bindings: DB (D1), IMAGES (R2); workers_dev off
```

---

## License

[MIT](LICENSE) © Thomas Kleinert — fork it, self-host it, make it yours.

---

<div align="center">
  <sub>
    Built with <a href="https://reactrouter.com">React Router</a>,
    <a href="https://workers.cloudflare.com">Cloudflare Workers</a> &
    <a href="https://orm.drizzle.team">Drizzle</a>.
  </sub>
</div>

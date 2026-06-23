# Deploying Dragon Tiger Companion to GitHub + Vercel (manual)

A complete, beginner-friendly walkthrough for putting this static PWA on GitHub and then
live on Vercel with HTTPS. There is **no build step** — Vercel just serves the files.

Your project lives at: `C:\Users\ethan\OneDrive\Documents\Projects\Dragon_Tiger`

---

## 0. What's already prepared for you

Three deploy files were added at the repo root:

- **`vercel.json`** — sends the security headers as real HTTP headers in production:
  the **Content-Security-Policy** (identical to the in-page `<meta>`, including
  `connect-src 'none'` so the no-network guarantee is browser-enforced), plus
  `no-cache` on `/service-worker.js` (so app updates reach users), the correct
  manifest content-type, and hardening headers (`nosniff`, `no-referrer`,
  `X-Frame-Options: DENY`, a locked-down `Permissions-Policy`, COOP/CORP).
- **`.gitignore`** — keeps OS junk, `.claude/`, Python caches, and `.vercel/` out of git.
- **`.vercelignore`** — keeps dev-only `tools/`, `tests/`, and `*.md` out of the **public
  deploy** (they stay in your GitHub repo). `tests/test.html` ships a *relaxed* CSP for
  its harness, which would clash with the strict production header — so it isn't deployed.

You do **not** need a `package.json`, a build command, or any npm install.

---

## Prerequisites

- A **GitHub account** (free): https://github.com/signup
- A **Vercel account** (free "Hobby" plan) — you'll sign in *with GitHub*, so make GitHub first.
- **Git** — already installed (2.43). Use **Git Bash** (comes with Git for Windows).

---

## PART 1 — Put the code on GitHub

### 1A. Create an EMPTY repository on GitHub (browser)

1. Go to **https://github.com/new**.
2. **Repository name**: `dragon-tiger-companion` (any name is fine).
3. Choose **Public** or **Private** (either works with Vercel's free plan).
4. **Leave it completely empty** — do **NOT** tick *Add a README*, do **NOT** add a
   *.gitignore*, set *License* to **None**. (You already have files locally; adding any of
   these creates a commit on GitHub that will reject your first push.)
5. Click **Create repository**. On the next page, copy the **HTTPS URL** at the top:
   `https://github.com/<your-username>/dragon-tiger-companion.git`. Keep the tab open.

### 1B. Create a Personal Access Token (PAT) — your push "password" (once)

GitHub no longer accepts your account password for `git push`. You paste a token instead.

1. GitHub → your **profile picture** (top-right) → **Settings** → **Developer settings**
   (bottom of the left sidebar) → **Personal access tokens** → **Fine-grained tokens** →
   **Generate new token**. (Direct: https://github.com/settings/personal-access-tokens )
2. **Token name**: anything (e.g. `dragon-tiger push`). **Expiration**: e.g. 90 days.
   **Resource owner**: your account. **Repository access**: *Only select repositories* →
   pick `dragon-tiger-companion`.
3. **Permissions** → **Repository permissions** → set **Contents = Read and write**
   (*Metadata: Read-only* turns on automatically — that's fine).
4. **Generate token**, then **copy it** (`github_pat_...`) somewhere safe — GitHub won't
   show it again.

### 1C. Initialize, commit, and push (Git Bash)

Open **File Explorer** to `C:\Users\ethan\OneDrive\Documents\Projects\Dragon_Tiger`,
right-click empty space → **Open Git Bash here**. Then run, one block at a time:

```bash
# confirm you're in the right folder (should end with /Dragon_Tiger)
pwd

# start the repo on a branch called "main"
git init -b main

# (optional) confirm who commits will be attributed to
git config user.name
git config user.email

# stage everything and make the first commit
git add -A
git commit -m "Initial commit: Dragon Tiger Companion PWA"

# connect to GitHub — replace <your-username>
git remote add origin https://github.com/<your-username>/dragon-tiger-companion.git

# push
git push -u origin main
```

When it prompts for credentials:
- If a **terminal username/password** prompt appears: username = your **GitHub username**;
  password = **paste the PAT** (not your real password). Nothing shows as you paste — that's
  normal; paste once (right-click or Shift+Insert) and press Enter.
- If a **"Git Credential Manager"** window with *"Sign in with your browser"* appears, just
  click it and sign in. Either way works, and Windows remembers it after the first time.

Refresh the GitHub page — your files should be there. **Future updates** are just:
```bash
git add -A && git commit -m "describe your change" && git push
```

---

## PART 2 — Deploy to Vercel (browser dashboard)

1. Go to **https://vercel.com** → **Sign Up** (or Log In) → **Continue with GitHub** →
   authorize. Choose **Personal / Hobby** (free) if asked about account type.
2. If prompted to **install the Vercel GitHub App**, click **Install** and grant access to
   either *All repositories* or *Only select repositories* → tick `dragon-tiger-companion`.
   (This is what lets Vercel see the repo and auto-redeploy on every push.)
3. In the dashboard, click **Add New…** (top-right) → **Project**.
4. On **Import Git Repository**, find `dragon-tiger-companion` → **Import**. (If it's not
   listed, click **Adjust GitHub App Permissions** and grant access to it, then return.)
5. On **Configure Project**, set:
   - **Framework Preset** = **Other** (the no-framework option — disables auto-build).
   - **Root Directory** = `./` (leave as the repo root; do not point at a subfolder).
   - Expand **Build and Output Settings** and leave them **empty**:
     **Build Command** = empty, **Output Directory** = **empty** (an empty output dir makes
     Vercel serve files straight from the repo root — exactly what you want), **Install
     Command** = empty. Leave **Environment Variables** empty (the app needs no secrets).
6. Click **Deploy**. It finishes in seconds (no install/build to run) and shows
   *"Congratulations"*.
7. Click **Continue to Dashboard** / **Visit**. Your live URL is
   `https://<project-name>.vercel.app`. HTTPS is automatic — so the service worker and the
   PWA install prompt work immediately.

`vercel.json` is applied automatically on every deploy — no dashboard setting needed.

---

## PART 3 — Verify the live deployment

1. Open your `https://<project>.vercel.app` URL; do a **hard refresh** (Ctrl+Shift+R).
2. **PWA / offline**: DevTools (F12) → **Application** → **Service Workers**: it should be
   *activated* with scope `/`. → **Manifest**: loads with the icons. You should see an
   install / "Add to Home Screen" affordance in the address bar (Chrome/Edge).
3. **Offline test**: DevTools → **Network** → tick **Offline** → reload. The app must still
   load and be interactive.
4. **Security headers** (the privacy guarantee): in DevTools → **Network**, click the
   document request and check **Response Headers** for `content-security-policy:` with
   `connect-src 'none'`. Or from Git Bash:
   ```bash
   curl -I https://<your-project>.vercel.app/
   ```
   You should see the `content-security-policy`, `x-content-type-options`,
   `referrer-policy`, etc. headers.

---

## PART 4 — Updating the live site later

Edit files locally, then:
```bash
git add -A
git commit -m "what changed"
git push
```
Pushing to **main** auto-triggers a new production deploy at the same URL within seconds.
Pushes to other branches (or pull requests) get their own temporary **Preview** URL and do
not touch production. (After a deploy, hard-refresh to get past the cached service worker.)

---

## Optional extras

- **Custom domain**: Vercel project → **Settings → Domains** → add your domain and follow
  the DNS instructions. HTTPS is still automatic.
- **Vercel CLI** (instead of the dashboard): `npm i -g vercel`, then from the repo root run
  `vercel` (preview) and `vercel --prod` (production). Note: CLI uploads from your machine
  do **not** auto-redeploy on `git push` — only the dashboard GitHub import does.

---

## Troubleshooting

- **Push rejected ("remote contains work…")**: the GitHub repo wasn't empty. Easiest fix:
  delete the repo on GitHub and recreate it empty (Part 1A), then push again. Or:
  `git pull --rebase origin main` then `git push`.
- **Push asks for a password and your real password fails**: it wants the **PAT**, not your
  login password. Re-do Part 1B and paste the token.
- **Auth broke after the token expired (403)**: Windows **Credential Manager** → *Windows
  Credentials* → remove `git:https://github.com`, then push again and paste a new PAT.
- **OneDrive file-lock errors during git**: pause OneDrive (tray icon → *Pause syncing*) and
  retry, or move the project outside the OneDrive folder.
- **Vercel deploy error "No Output Directory named 'public'/'dist' found"**: you set an
  Output Directory — clear it (leave empty) so Vercel serves the repo root.
- **The repo doesn't appear in Vercel's import list**: Vercel → GitHub App permissions →
  grant access to the repo.
- **Old version still showing after a deploy**: the service worker is serving its cache.
  Hard-refresh, or DevTools → Application → Service Workers → *Update*/*Unregister*. The
  `no-cache` header on `service-worker.js` makes new versions propagate on the next visit.

# Nexus Event QR Attendance & Ticketing System

A zero-cost, full-stack Event Logistics, QR Ticketing, and Multi-Round Attendance Platform built specifically for **GitHub + Cloudflare Pages + Cloudflare D1**.

## Architecture (100% Zero-Cost Tier)

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React + Vite + Tailwind CSS + PWA Service Worker (`public/sw.js`) |
| **Backend API** | Cloudflare Pages Functions (`functions/api/[[route]].js`) using Hono + native Web Crypto |
| **Database** | Cloudflare D1 (SQLite) with `UNIQUE(participant_id, round_id)` duplicate-scan protection |
| **Authentication** | Google OAuth 2.0 ID Token verification + HS256 JWT role routing (`ADMIN`, `OC`, `STUDENT`) |
| **Custom Branded QR** | `qr-code-styling` (Level `H`, rounded dots, 45° `#001220` → `#0077b6` gradient, Nexus SVG center logo) |
| **Email Queue Dispatch** | Rate-limited (1 email / 2.5s) Cloudflare → Google Apps Script (`gas/EmailRelay.gs`) inline CID PNG attachment |
| **Web Push Alerts** | Browser-native RFC 8291/8292 VAPID Web Push implemented in pure Web Crypto |

---

## Step-by-Step Deployment via GitHub + Cloudflare

### 1. Push Project to GitHub
```bash
git init
git add .
git commit -m "Initial commit: Nexus Event QR Attendance platform"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/nexus-qr-attendance.git
git push -u origin main
```

### 2. Create the Cloudflare D1 Database
Install Wrangler (or use `npx`) and create your database:
```bash
npm install
npx wrangler login
npx wrangler d1 create nexus-attendance-db
```
Copy the printed `database_id` into `wrangler.toml`, then apply the schema migration:
```bash
npm run db:migrate:remote
```

### 3. Connect GitHub to Cloudflare Pages
1. Open the **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select your `nexus-qr-attendance` GitHub repository.
3. Configure build settings:
   - **Framework preset:** `Vite`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Under **Settings → Functions → D1 database bindings**, add:
   - **Variable name:** `DB`
   - **D1 database:** `nexus-attendance-db`

### 4. Configure Environment Variables (Cloudflare Pages → Settings → Environment Variables)
Add the following variables for **Production** (and Preview if desired):

| Variable | Description |
| :--- | :--- |
| `JWT_SECRET` | Random 64-character secret string |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 Web Client ID from Google Cloud Console (add your `*.pages.dev` origin to Authorized JavaScript Origins) |
| `BOOTSTRAP_ADMIN_EMAILS` | Comma-separated Admin emails (e.g., `president@gmail.com,techlead@gmail.com`) — auto-provisioned on first login |
| `ENABLE_STUDENT_DASHBOARD` | `"true"` to enable Student Portal, or `"false"` to disable it while keeping Admin & OC active |
| `ENABLE_DEV_LOGIN` | Set `"false"` in production (`"true"` only for local dev) |
| `EVENT_NAME` | Displayed in header & emails (e.g., `Nexus Club Annual Summit`) |
| `GAS_EMAIL_WEBHOOK_URL` | Deployed Google Apps Script Web App URL (from Step 5) |
| `GAS_WEBHOOK_SECRET` | Shared secret matching `WEBHOOK_SECRET` in Google Apps Script |
| `VAPID_PUBLIC_KEY` | Generated via `npm run vapid:gen` |
| `VAPID_PRIVATE_KEY` | Generated via `npm run vapid:gen` |
| `VAPID_SUBJECT` | `mailto:admin@nexusclub.edu` |

### 5. Deploy the Zero-Cost Gmail QR Relay (`gas/EmailRelay.gs`)
1. Open [script.google.com](https://script.google.com) → **New Project**.
2. Paste the contents of `gas/EmailRelay.gs` into `Code.gs`.
3. Open **Project Settings → Script Properties** and add `WEBHOOK_SECRET` (same value as `GAS_WEBHOOK_SECRET` in Cloudflare).
4. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
5. Authorize Gmail permission and copy the Web App URL into `GAS_EMAIL_WEBHOOK_URL` in Cloudflare Pages.

> **Alternative:** If you prefer Gmail App Passwords via Node.js instead of Google Apps Script, see `scripts/email-worker-nodemailer.js` and `scripts/qr-generator.js`.

### 6. Optional: Automated GitHub Actions Deployment
If you want GitHub Actions (`.github/workflows/deploy.yml`) to auto-apply D1 migrations and deploy on every push to `main`, add two GitHub Repository Secrets:
- `CLOUDFLARE_API_TOKEN` (with Cloudflare Pages + D1 Edit permissions)
- `CLOUDFLARE_ACCOUNT_ID`

---

## Local Development & Dry-Run Testing
```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run cf:dev
```
Open `http://127.0.0.1:8788`. With `ENABLE_DEV_LOGIN="true"` in `.dev.vars`, you can immediately test **Admin**, **OC Staff**, and **Student** views in one click, import `sample-participants.csv`, scan passes, and test the **Clear Progress / Reset Logs** control.

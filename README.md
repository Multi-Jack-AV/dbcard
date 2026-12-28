# DBCard.page — Digital Business Card Platform

Zero-monthly-fee digital business card platform built for **Netlify (Static Frontend)** + **Firebase (Magic-Link Auth + Cloud Firestore)**, powering `https://dbcard.page`.

## Routes
- **`/` or `/demo`** — 15-theme, 3-sector street showcase (**Realtors**, **Auto / Motor Mile**, **Builders & Trades**) with 3 layouts (**Portrait**, **Corner**, **Pure Type**).
- **`/<FirstnameLastname>`** — Clean public client card (case-insensitive lookup with PascalCase URL preservation, zero visible edit buttons, live `.vcf` vCard download, automatic Texas TREC footer for realtors).
- **`/<FirstnameLastname>/edit`** — Magic-Link Owner Edit login for that card's owner.
- **Secret Owner Gesture** — 2-second long-press or triple-tap on the bottom card footer opens Magic-Link Owner Login invisibly.
- **`/admin`** — Private Admin Dashboard locked strictly to `jackson@multi-jack.tech` (via Firebase Magic Link + `firestore.rules`).

---

## 5-Minute Go-Live Checklist

### 1. Create Firebase Project (`$0/mo` Spark Plan)
1. Go to [Firebase Console](https://console.firebase.google.com/) → **Add project** (e.g., `dbcard-page`).
2. **Authentication → Sign-in method → Email/Password:**
   - Enable **Email/Password** AND toggle ON **Email link (passwordless sign-in)**.
3. **Authentication → Settings → Authorized domains:**
   - Add `dbcard.page` (and your temporary `*.netlify.app` preview domain).
4. **Firestore Database → Create database** (Production mode, `us-south1` Dallas or `nam5`).
5. **Firestore → Rules:** Paste the contents of [`firestore.rules`](./firestore.rules) and click **Publish**.
6. **Project Settings → Your apps → Web (`</>`)**: Register `dbcard-web` and paste the `firebaseConfig` object into [`site/firebase-config.js`](./site/firebase-config.js).

### 2. Deploy to Netlify & Connect `dbcard.page`
1. Push this folder to a new GitHub repo (e.g., `dbcard`).
2. In **Netlify → Add new site → Import from GitHub**, select the repo (`netlify.toml` auto-sets `publish = "site"` and SPA redirects).
3. In **Netlify → Domain management → Add custom domain**, add `dbcard.page` and point your registrar's DNS records as prompted. Netlify provisions HTTPS automatically.

### 3. Create Your First Live Card
1. Visit `https://dbcard.page/admin`, enter `jackson@multi-jack.tech`, and tap the magic link in your email.
2. Create `JacksonHolloway`, then test:
   - Public card: `https://dbcard.page/JacksonHolloway`
   - Owner Edit: `https://dbcard.page/JacksonHolloway/edit` (or 2-second long-press on the bottom footer!)

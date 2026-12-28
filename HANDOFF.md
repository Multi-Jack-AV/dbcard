# dbCard.page — Web Module 1.1 Handoff Summary (`v2.8`)

> **Desktop-First & Versioned Workflow:** Build and refine the complete flow on desktop/landscape tablet (`1280px+`) first, then run a dedicated mobile optimization pass once all pages are complete. Every visual or feature iteration **must** bump the `.version-badge` in UI, save a full copy under `C:\Users\cbhol\Sites_MultiJack\dbcard-mvp\versions\<version-folder>\`, and log an entry in `versions\VERSIONS.md` so any change can be reverted cleanly.

---

## 1. Workspace, Live Server & Preview Hardware

- **Active Project Root:** `C:\Users\cbhol\Sites_MultiJack\dbcard-mvp\`
  - Live app source: `site\index.html`, `site\styles.css`, `site\app.js`, `site\themes.js`, `site\qr.js`
  - Brand SVG marks: `site\dbcard-logo-horizontal.svg` and `site\dbcard-logo-vertical.svg` (sourced from `C:\Users\cbhol\Desktop\DBCard-Graphics\Brand\`)
  - Spatial commenting SVG mirror: `signup-redline.svg`
  - Version history & snapshots (`v1.0` -> `v2.8`): `versions\VERSIONS.md`
- **Prior Reference Conversations:**
  - `d74b7374-6b16-4439-a8e3-b6eedceb7929` ("Dbcard.page Web Module") — core platform architecture & locked-chassis rules (`C:\Users\cbhol\.gemini\antigravity\brain\d74b7374-6b16-4439-a8e3-b6eedceb7929\dbcard_web_module_blueprint.md`)
  - `ce66aad1-eb83-4cfc-9f8e-69939e77dab9` ("Dbcard.page Graphics Module") — official neon `dBCard` logos
  - `56773713-5cf8-4244-81c9-bf5504100f67` ("dbCard.page Web Module 1.1") — `/Create` + 4-door `/Style` build (`v1.0` -> `v2.8`)
- **Live-Reload Dev Server (`http://localhost:4500`):**
  - Script: `C:\Users\cbhol\.gemini\antigravity\brain\d74b7374-6b16-4439-a8e3-b6eedceb7929\scratch\dev-server-mvp.mjs`
  - Serves `site/`, injects `/___livereload` SSE, and falls back to `site/index.html` for extensionless client routes (`/Create`, `/Style`).
- **USB Tablet Preview (ADB):**
  - Device: Samsung Galaxy Tab Ultra (`SM_X940`, serial `R5GL81K9TXD`)
  - Forward port `4500` via `adb -s R5GL81K9TXD reverse tcp:4500 tcp:4500`.

---

## 2. Locked Visual & Architectural Rules

1. **Unified Split Branding (`v2.2+`):**
   - Deep obsidian top brand header (`#070414`) where the neon `dBCard` logo pops naturally alongside the live `• YOUR LINK dbcard.page/YourName` pill, separated from a crisp, familiar `#ffffff` form/workspace below by a `3px` horizontal prismatic gradient bar (`#ff2a54 -> #a855f7 -> #0ea5e9 -> #00ffaa`).
2. **Hard-Locked Card Page Chassis ("Doesn't Break the Page"):**
   - Every customer page shares one locked structural HTML chassis, hit-target geometry, contact-save action, and compliance footer.
   - **Universal button geometry** (`13px` border-radius) across all cards, while button & page colors (`--dbc-accent`, `--dbc-btn-bg`, `--dbc-btn-text`) adapt automatically to the selected card skin or extracted card palette.
   - **Security boundary for Pro Designers & AI:** Partner designers and AI endpoints **never** author raw HTML/CSS/JS—they strictly supply front/back CR80 card artwork and validated palette/typography tokens inside the locked chassis.

---

## 3. What Is Built & Verified Today (`v2.8`)

### Step 1: `/Create` (`http://localhost:4500/Create`)
- **Fields & Draft Persistence:** Full Name, Job Title, Business Name, Phone (`(512) 555-5678` format), Account E-Mail + optional separate Public Card E-Mail toggle, Website, and progressive extra links. Auto-saves live to `localStorage` under `dbcard_mvp_signup_draft` and routes smoothly to `/Style` via History API (`pushState`/`popstate`).
- **Live Slug & Duplicate-Name Collision Handling:**
  - Auto-derives PascalCase `dbcard.page/FirstnameLastname` as the user types; clicking `Edit` allows custom slugs including `_`, `-`, and `.` (`John_Smith`, `John-Smith`, `John.Smith` remain distinct lookup keys).
  - Pre-Firebase collision demo (`DEMO_TAKEN_SLUGS = new Set(["johnsmith"])`): turns the top `• YOUR LINK` pill crimson (`Taken`) and surfaces 1-tap smart alternatives derived from area code, business name, role, and separators (`/JohnSmith512`, `/JohnSmithRealty`, `/John_Smith`, `/John-Smith`).
- **Progressive `+ Add Link` Grid & 6th-Link Easter Egg:**
  - Smooth FLIP animations (`1.6s` spawn fade-in, `1.0s` box expand/collapse, zero top-left jump on removal).
  - Clicking the 6th `+ Add Link` triggers a deadpan `Really?` (`Yes` / `No`) prompt -> `Cool.` (`900ms`) -> reveals link inputs.

### Step 2: `/Style` (`http://localhost:4500/Style`) — 4-Door Architecture
1. **Door 1 — Pick a Template (Included):** 6 industry-neutral aesthetic collections x 5 finishes (30 templates total: *Classic & Boutique*, *Bold & Metallic*, *Architectural & Craft*, *Modern & Electric*, *Warm & Editorial*, *Signature Essentials*). Includes `Hero Photo` / `Corner Photo` / `No Headshot` layout toggle + conditional headshot uploader with zoom & vertical framing sliders.
2. **Door 2 — Upload My Card (Free raw file):** Drag/drop an existing finished card graphic onto the 3D CR80 card front; browser canvas automatically extracts matching page & button colors at zero API cost, with `Cover` / `Fit` toggle.
3. **Door 3 — AI Brand-Match (AI Pass):** Website/social URL input + progressive *"Or Drop Existing Media"* stack (`v2.8`) that glides open `+ Add Another Source` (`1.6s` / `1.0s` animations) up to 3 files max. Tapping `+ Add Another Source` a 4th time smoothly expands a friendly inline nudge offering a 1-tap switch to **Pro Designer** (carrying their URL and 3 uploaded files over automatically).
4. **Door 4 — Pro Designer (Custom Build):** Lead/brief intake for a vetted partner freelance graphic designer to custom-build front/back CR80 card artwork + matched page palette while an instant clean starter card goes live immediately.

---

## 4. Newly Decided Product & Pricing Specs (Next Up for `v2.9+`)

1. **Door 2 Upgrade — AI Digitize & Portrait/Landscape Re-orient (Immediate Next UI/Flow Task):**
   - ~90% of business owners do not have a print-ready PNG of their card handy—they have a physical paper card in their wallet or on their desk, and some cards are **Portrait** while others are **Landscape**.
   - Add **AI Digitize My Card** inside Door 2 (snap/upload a phone photo of a physical card -> AI flattens, cleans up, and rebuilds crisp digital artwork).
   - Add **Portrait vs. Landscape support + AI Re-orient** inside Door 2 (reflow portrait <-> landscape cleanly without stretching/squishing logos and text).
2. **Pricing & Try-Before-You-Buy Model:**
   - **$0 / Included:** Door 1 (**Pick a Template**), plain print-ready card file upload in Door 2, browser-side palette matching, live QR generation, and custom link setup.
   - **~$7-$9 One-Time Bundled AI Pass (No Subscription, No Nickel-and-Diming):** One flat impulse add-on covers **AI Digitize**, **AI Re-orient**, and **AI Brand-Match** together (actual Gemini API cost is ~$0.05-$0.25/customer).
   - **~$49-$69 One-Time Pro Designer (Door 4):** Vetted Upwork/partner graphic designer custom build inside locked chassis guidelines (anchors the $7-$9 AI Pass as an obvious bargain).
   - **Pay at Checkout + 2-Try Free Preview Cap (No Watermark):**
     - Customers pay at checkout after seeing their live 3D card preview.
     - **No watermark** on the preview—keep it completely clean at standard web screen resolution so it looks sharp and sells the order.
     - Cap free pre-checkout AI previews to **2 generations** (1 initial run + 1 tweak/re-orient per session/IP/email), unlocking extra tweaks after purchase.

---

## 5. Subsequent Milestones After Door 2 Upgrade

1. **Step 3 — Proof Sign-Off, NFC Card Quantity & Checkout (`/Order` or `/Checkout`)**
2. **Serverless Gemini Backend (`/.netlify/functions/`)** with 2-preview pre-checkout rate limit & WCAG contrast guardrails
3. **Firebase Magic-Link Auth & Firestore Persistence** (delegate `firestore.rules` changes to `firestore-rules-author` subagent)
4. **Mobile Responsive Optimization Pass** once desktop flow is complete

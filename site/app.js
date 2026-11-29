import { INDUSTRIES, THEMES } from "./themes.js";
import { FIREBASE_CONFIG, ADMIN_EMAIL, isFirebaseConfigured } from "./firebase-config.js";

// ============================================================================
// Route Parsing:
//   / or /demo            -> 15-Theme Street Showcase
//   /admin                -> Private Admin Dashboard (Admin Magic-Link only)
//   /<slug>               -> Live Client Card (public, zero edit button)
//   /<slug>/edit          -> Live Client Card + Magic-Link Owner Edit Login
// ============================================================================
const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, "");
const segments = rawPath ? rawPath.split("/") : [];

let routeMode = "demo"; // "demo" | "live" | "admin"
let routeSlug = "";
let routeWantsEdit = false;

if (segments.length === 0 || segments[0].toLowerCase() === "demo") {
  routeMode = "demo";
} else if (segments[0].toLowerCase() === "admin") {
  routeMode = "admin";
} else {
  routeMode = "live";
  routeSlug = segments[0].toLowerCase();
  routeWantsEdit = segments[1]?.toLowerCase() === "edit";
}

// ============================================================================
// State & Firebase Handles
// ============================================================================
let fb = null; // { auth, db, ...fns }
let currentUser = null;
let activeIndustry = "realtors";
let activeThemeKey = "minimalist";
let activeLayout = "hero";
let activeCardData = null; // Live Firestore card OR demo customized profile
let pendingPhotoDataUrl = null;
let adminEditingSlug = null;

const viewport = document.getElementById("dbcViewport");
const card3d = document.getElementById("card3d");
const cardScene = document.getElementById("cardScene");
const themePillsEl = document.getElementById("themePills");
const toastEl = document.getElementById("toast");
let toastTimer = null;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

function initialsFor(name) {
  return (name || "DB")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");
}

function cleanPhoneDigits(phone) {
  return (phone || "").replace(/[^+\d]/g, "");
}

function normalizeUrl(url) {
  const u = (url || "").trim();
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  return `https://${u}`;
}

function sanitizeSlug(raw) {
  return (raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ============================================================================
// Retina Headshot Compressor (600px max, WebP/JPEG <= ~80KB)
// ============================================================================
function compressImageFile(file, maxDim = 600) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);

        let dataUrl = canvas.toDataURL("image/webp", 0.82);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/jpeg", 0.84);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// Lazy-Load Firebase Modular v11 SDK (only when FIREBASE_CONFIG is filled in)
// ============================================================================
async function initFirebase() {
  if (!isFirebaseConfigured()) return null;
  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js"),
  ]);
  const app = initializeApp(FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  const db = fsMod.getFirestore(app);
  fb = { auth, db, ...authMod, ...fsMod };

  // Complete Email-Link Sign-In if returning from a Magic Link
  if (fb.isSignInWithEmailLink(auth, window.location.href)) {
    let email = window.localStorage.getItem("dbcard_magic_email");
    if (!email) {
      email = window.prompt("Confirm your email address to finish signing in:") || "";
    }
    if (email) {
      try {
        const cred = await fb.signInWithEmailLink(auth, email.trim(), window.location.href);
        currentUser = cred.user;
        window.localStorage.removeItem("dbcard_magic_email");
        // Clean Firebase query params from URL
        window.history.replaceState({}, document.title, window.location.pathname);
        showToast(`Signed in as ${currentUser.email}`);
      } catch (err) {
        console.error(err);
        showToast("Magic link expired or invalid — request a fresh link.");
      }
    }
  }

  await new Promise((resolve) => {
    const unsub = fb.onAuthStateChanged(auth, (user) => {
      currentUser = user;
      unsub();
      resolve();
    });
  });

  return fb;
}

function isAdminUser() {
  return Boolean(currentUser?.email && currentUser.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

function canEditCurrentCard() {
  if (routeMode === "demo") return true;
  if (!currentUser?.email || !activeCardData) return false;
  const userEmail = currentUser.email.toLowerCase();
  return userEmail === ADMIN_EMAIL.toLowerCase() || userEmail === (activeCardData.ownerEmail || "").toLowerCase();
}

// ============================================================================
// Light-Dismiss Dialogs + Mandatory Safari Fallback
// ============================================================================
function attachLightDismissFallback(dialog) {
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (inside) return;
      dialog.close();
    });
  }
}

const customizeDialog = document.getElementById("customizeDialog");
const ownerLoginDialog = document.getElementById("ownerLoginDialog");
const qrDialog = document.getElementById("qrDialog");
[customizeDialog, ownerLoginDialog, qrDialog].forEach(attachLightDismissFallback);

document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.closeDialog).close();
  });
});

// ============================================================================
// Card Rendering (Demo + Live Modes)
// ============================================================================
function getDisplayData() {
  const base = THEMES[activeThemeKey]?.defaults || THEMES.minimalist.defaults;
  return activeCardData ? { ...base, ...activeCardData } : base;
}

function renderThemePills() {
  const ind = INDUSTRIES[activeIndustry];
  themePillsEl.innerHTML = "";
  ind.themes.forEach((t) => {
    const btn = document.createElement("button");
    btn.className = "pill-btn";
    btn.type = "button";
    btn.dataset.selectTheme = t.key;
    btn.setAttribute("aria-pressed", String(t.key === activeThemeKey));
    btn.innerHTML = `<span class="pill-swatch" style="background:${t.swatch}"></span>${t.label}`;
    btn.addEventListener("click", () => {
      activeThemeKey = t.key;
      card3d.classList.remove("is-flipped");
      renderCard();
    });
    themePillsEl.appendChild(btn);
  });
}

function renderCard() {
  const theme = THEMES[activeThemeKey] || THEMES.minimalist;
  const data = getDisplayData();
  const indKey = data.industry || theme.industry || activeIndustry;
  const ind = INDUSTRIES[indKey] || INDUSTRIES.realtors;

  viewport.dataset.theme = activeThemeKey;
  viewport.dataset.scheme = theme.scheme;
  viewport.dataset.layout = activeLayout;

  document.title = routeMode === "live" ? `${data.name} | DBCard.page` : "DBCard.page — Digital Business Cards";

  document.querySelectorAll("[data-select-theme]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.selectTheme === activeThemeKey));
  });
  document.querySelectorAll("[data-layout-btn]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.layoutBtn === activeLayout));
  });

  document.getElementById("topBrokerage").textContent = data.brokerage || "";
  document.getElementById("cardBrokerage").textContent = data.brokerage || "";
  document.getElementById("cardHeroBrokerage").textContent = data.brokerage || "";
  document.getElementById("cardBackBrand").textContent = data.brokerage || data.name;
  document.getElementById("cardName").textContent = data.name;
  document.getElementById("cardRole").textContent = data.role || "";
  document.getElementById("cardPhone").textContent = data.phone || "";
  document.getElementById("cardLocation").textContent = data.location || "";

  const legalEl = document.getElementById("cardLegal");
  legalEl.textContent = data.legal || "";
  legalEl.style.display = data.legal ? "block" : "none";
  document.getElementById("trecBar").hidden = indKey !== "realtors";

  const shareUrl =
    routeMode === "live"
      ? `https://dbcard.page/${segments[0]}`
      : `https://dbcard.page/${sanitizeSlug(data.name) || "demo"}`;
  document.getElementById("cardBackSlug").textContent = shareUrl.replace(/^https?:\/\//, "");
  document.getElementById("qrUrlPreview").textContent = shareUrl;

  const avatarEl = document.getElementById("cardAvatar");
  const heroContentEl = document.getElementById("cardHeroContent");
  const photo = data.photoDataUrl || "";
  if (photo) {
    avatarEl.innerHTML = "";
    const img = document.createElement("img");
    img.src = photo;
    img.alt = data.name;
    avatarEl.appendChild(img);

    heroContentEl.innerHTML = "";
    heroContentEl.className = "";
    heroContentEl.style.width = "100%";
    heroContentEl.style.height = "100%";
    const heroImg = document.createElement("img");
    heroImg.src = photo;
    heroImg.alt = data.name;
    heroContentEl.appendChild(heroImg);
  } else {
    avatarEl.textContent = initialsFor(data.name);
    heroContentEl.className = "card-hero-placeholder";
    heroContentEl.innerHTML = `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="32" cy="24" r="11"/><path d="M13 54c3-11 11-16 19-16s16 5 19 16"/></svg><span>Upload Portrait</span>`;
  }

  const digits = cleanPhoneDigits(data.phone);
  document.getElementById("callBtn").href = `tel:${digits}`;
  document.getElementById("textBtn").href = `sms:${digits}`;
  document.getElementById("emailBtn").href = `mailto:${data.email || ""}`;
  document.getElementById("emailMeta").textContent = data.email || "";

  const ctaBtn = document.getElementById("ctaBtn");
  if (data.website) {
    ctaBtn.hidden = false;
    ctaBtn.href = normalizeUrl(data.website);
    document.getElementById("ctaLabel").textContent = data.ctaLabel || "Visit Website";
  } else {
    ctaBtn.hidden = true;
  }

  document.getElementById("footerLicense").textContent = ind.footerText;
  document.getElementById("specTitle").textContent = theme.specTitle;
  document.getElementById("specDesc").textContent = theme.specDesc;
  document.getElementById("specFit").textContent = theme.specFit;
  document.getElementById("specStock").textContent = theme.specStock;
  document.getElementById("pitchHeading").textContent = ind.pitchHeading;
  document.getElementById("pitchBody").textContent = ind.pitchBody;
}

// ============================================================================
// Card Interactions (3D Flip, Pointer Sheen, vCard, Share QR)
// ============================================================================
function toggleFlip() {
  card3d.classList.toggle("is-flipped");
}
cardScene.addEventListener("click", toggleFlip);
cardScene.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    toggleFlip();
  }
});
cardScene.addEventListener("pointermove", (e) => {
  const rect = cardScene.getBoundingClientRect();
  card3d.style.setProperty("--mx", `${(((e.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
  card3d.style.setProperty("--my", `${(((e.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
});

document.getElementById("saveVcfBtn").addEventListener("click", () => {
  const d = getDisplayData();
  const parts = d.name.trim().split(/\s+/);
  const first = parts[0] || d.name;
  const last = parts.slice(1).join(" ");
  const vcf = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${last};${first};;;`,
    `FN:${d.name}`,
    `ORG:${d.brokerage || ""}`,
    `TITLE:${d.role || ""}`,
    `TEL;TYPE=CELL:${d.phone || ""}`,
    `EMAIL;TYPE=INTERNET:${d.email || ""}`,
    `URL:${normalizeUrl(d.website)}`,
    "END:VCARD",
  ].join("\r\n");

  const blob = new Blob([vcf], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sanitizeSlug(d.name) || "contact"}.vcf`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Saved ${d.name} contact card (.vcf)`);
});

document.getElementById("openQrBtn").addEventListener("click", () => qrDialog.showModal());
document.getElementById("copySlugBtn").addEventListener("click", async () => {
  const url = document.getElementById("qrUrlPreview").textContent;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Copied ${url}`);
  } catch {
    showToast(url);
  }
});

// ============================================================================
// Demo Studio Controls
// ============================================================================
document.querySelectorAll("[data-industry]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeIndustry = btn.dataset.industry;
    document.querySelectorAll("[data-industry]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.industry === activeIndustry));
    });
    activeThemeKey = INDUSTRIES[activeIndustry].themes[0].key;
    activeLayout = INDUSTRIES[activeIndustry].defaultLayout;
    card3d.classList.remove("is-flipped");
    renderThemePills();
    renderCard();
  });
});

document.querySelectorAll("[data-layout-btn]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeLayout = btn.dataset.layoutBtn;
    card3d.classList.remove("is-flipped");
    renderCard();
  });
});

document.getElementById("hideBarBtn").addEventListener("click", () => document.body.classList.add("preview-only"));
document.getElementById("restoreBarBtn").addEventListener("click", () => document.body.classList.remove("preview-only"));
document.getElementById("openCustomizeBtn").addEventListener("click", () => openEditorDialog("Customize Live for Prospect"));

// ============================================================================
// Secret Owner Gesture on Footer (2s Long-Press OR Triple-Tap — Zero Visible UI!)
// ============================================================================
const footerEl = document.getElementById("cardFooter");
let holdTimer = null;
let tapCount = 0;
let tapResetTimer = null;

function triggerOwnerLogin() {
  if (canEditCurrentCard() && routeMode === "live") {
    openEditorDialog(`Owner Edit Mode (${currentUser.email})`);
    return;
  }
  const d = getDisplayData();
  document.getElementById("ownerEmailInput").value = routeMode === "demo" ? d.email || "" : "";
  document.getElementById("magicStepEmail").hidden = false;
  document.getElementById("magicStepSent").hidden = true;
  ownerLoginDialog.showModal();
}

footerEl.addEventListener("pointerdown", (e) => {
  if (e.target.closest("a")) return;
  holdTimer = setTimeout(() => {
    holdTimer = null;
    triggerOwnerLogin();
  }, 1800);
});

["pointerup", "pointerleave", "pointercancel"].forEach((evt) => {
  footerEl.addEventListener(evt, () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  });
});

footerEl.addEventListener("click", (e) => {
  if (e.target.closest("a")) return;
  tapCount += 1;
  clearTimeout(tapResetTimer);
  if (tapCount >= 3) {
    tapCount = 0;
    triggerOwnerLogin();
  } else {
    tapResetTimer = setTimeout(() => (tapCount = 0), 750);
  }
});

// ============================================================================
// Magic-Link Owner Login Flow (Real Firebase Auth + Demo Mode Fallback)
// ============================================================================
document.getElementById("sendMagicLinkBtn").addEventListener("click", async () => {
  const email = document.getElementById("ownerEmailInput").value.trim().toLowerCase();
  if (!email) {
    showToast("Enter your registered email address");
    return;
  }

  const banner = document.getElementById("magicSentBanner");
  const simBtn = document.getElementById("simulateMagicVerifyBtn");

  if (fb && routeMode === "live") {
    try {
      const continueUrl = `${window.location.origin}/${segments[0]}/edit`;
      await fb.sendSignInLinkToEmail(fb.auth, email, { url: continueUrl, handleCodeInApp: true });
      window.localStorage.setItem("dbcard_magic_email", email);
      banner.innerHTML = `<strong>Magic link sent to ${email}!</strong><br>Open your email and tap the 1-tap sign-in link to unlock editing.`;
      simBtn.hidden = true;
    } catch (err) {
      console.error(err);
      showToast(err.message || "Could not send login link");
      return;
    }
  } else {
    banner.innerHTML = `<strong>Demo Preview Mode:</strong> Once Firebase keys are added to <code>firebase-config.js</code>, a real 1-tap email link is sent to <u>${email}</u>.`;
    simBtn.hidden = false;
  }

  document.getElementById("magicStepEmail").hidden = true;
  document.getElementById("magicStepSent").hidden = false;
});

document.getElementById("magicBackBtn").addEventListener("click", () => {
  document.getElementById("magicStepEmail").hidden = false;
  document.getElementById("magicStepSent").hidden = true;
});

document.getElementById("simulateMagicVerifyBtn").addEventListener("click", () => {
  const email = document.getElementById("ownerEmailInput").value.trim();
  ownerLoginDialog.close();
  openEditorDialog(`Owner Edit Preview (${email})`);
  showToast("Owner Edit Preview unlocked");
});

// ============================================================================
// Owner / Demo Card Editor Modal
// ============================================================================
function openEditorDialog(title) {
  const d = getDisplayData();
  pendingPhotoDataUrl = null;
  document.getElementById("customizeTitle").textContent = title;
  document.getElementById("inName").value = d.name || "";
  document.getElementById("inRole").value = d.role || "";
  document.getElementById("inBrokerage").value = d.brokerage || "";
  document.getElementById("inPhone").value = d.phone || "";
  document.getElementById("inEmail").value = d.email || "";
  document.getElementById("inLocation").value = d.location || "";
  document.getElementById("inLegal").value = d.legal || "";
  document.getElementById("inCtaLabel").value = d.ctaLabel || "";
  document.getElementById("inWebsite").value = d.website || "";
  document.getElementById("inPhoto").value = "";
  document.getElementById("resetDemoBtn").hidden = routeMode !== "demo";
  customizeDialog.showModal();
}

document.getElementById("inPhoto").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    pendingPhotoDataUrl = await compressImageFile(file);
    showToast("Photo compressed & ready");
  } catch {
    showToast("Could not process image");
  }
});

document.getElementById("customizeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const updates = {
    name: document.getElementById("inName").value.trim(),
    role: document.getElementById("inRole").value.trim(),
    brokerage: document.getElementById("inBrokerage").value.trim().toUpperCase(),
    phone: document.getElementById("inPhone").value.trim(),
    email: document.getElementById("inEmail").value.trim(),
    location: document.getElementById("inLocation").value.trim(),
    legal: document.getElementById("inLegal").value.trim(),
    ctaLabel: document.getElementById("inCtaLabel").value.trim(),
    website: normalizeUrl(document.getElementById("inWebsite").value),
    updatedAt: new Date().toISOString(),
  };
  if (pendingPhotoDataUrl) {
    updates.photoDataUrl = pendingPhotoDataUrl;
  }

  if (routeMode === "live" && fb && activeCardData) {
    try {
      const ref = fb.doc(fb.db, "cards", routeSlug);
      await fb.updateDoc(ref, updates);
      activeCardData = { ...activeCardData, ...updates };
      renderCard();
      customizeDialog.close();
      showToast("Saved live to dbcard.page!");
    } catch (err) {
      console.error(err);
      showToast("Save failed — verify you are signed in as the card owner.");
    }
    return;
  }

  activeCardData = { ...(activeCardData || {}), ...updates };
  renderCard();
  customizeDialog.close();
  showToast("Updated live preview!");
});

document.getElementById("resetDemoBtn").addEventListener("click", () => {
  activeCardData = null;
  pendingPhotoDataUrl = null;
  renderCard();
  customizeDialog.close();
  showToast("Reset to theme default");
});

// ============================================================================
// Private Admin Dashboard (/admin)
// ============================================================================
function populateAdminThemes(indKey) {
  const sel = document.getElementById("admTheme");
  sel.innerHTML = "";
  (INDUSTRIES[indKey]?.themes || []).forEach((t) => {
    const opt = document.createElement("option");
    opt.value = t.key;
    opt.textContent = t.label;
    sel.appendChild(opt);
  });
}

document.getElementById("admIndustry").addEventListener("change", (e) => {
  const ind = e.target.value;
  populateAdminThemes(ind);
  document.getElementById("admLayout").value = INDUSTRIES[ind].defaultLayout;
});

let adminPendingPhoto = "";
document.getElementById("admPhoto").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    adminPendingPhoto = await compressImageFile(file);
    showToast("Photo compressed & ready");
  } catch {
    showToast("Could not compress photo");
  }
});

async function loadAdminCardList() {
  const listEl = document.getElementById("adminCardList");
  if (!fb) {
    listEl.innerHTML = `<p style="color:#9ca3af;font-size:13px;margin:0">Add your Firebase keys to <code>site/firebase-config.js</code> to load and publish live cards.</p>`;
    return;
  }
  const snap = await fb.getDocs(fb.collection(fb.db, "cards"));
  if (snap.empty) {
    listEl.innerHTML = `<p style="color:#9ca3af;font-size:13px;margin:0">No client cards yet. Create your first one above!</p>`;
    return;
  }
  listEl.innerHTML = "";
  snap.forEach((docSnap) => {
    const c = docSnap.data();
    const row = document.createElement("div");
    row.className = "admin-row";
    row.innerHTML = `
      <div>
        <div class="admin-row-title">${c.name} <span style="color:#7dd3fc;font-weight:500">/${c.slug}</span></div>
        <div class="admin-row-sub">${c.brokerage || ""} • Owner: ${c.ownerEmail} • ${c.theme} (${c.layout})</div>
      </div>
      <div class="admin-row-actions">
        <a class="action-chip" href="/${c.slug}" target="_blank" rel="noopener">Open ↗</a>
        <button class="action-chip" type="button" data-adm-edit="${c.slug}">Edit</button>
        <button class="action-chip action-chip--danger" type="button" data-adm-del="${c.slug}">Delete</button>
      </div>
    `;
    row.querySelector("[data-adm-edit]").addEventListener("click", () => {
      adminEditingSlug = c.slug;
      adminPendingPhoto = c.photoDataUrl || "";
      document.getElementById("adminFormTitle").textContent = `Editing /${c.slug}`;
      document.getElementById("admSlug").value = c.slug;
      document.getElementById("admSlug").disabled = true;
      document.getElementById("admOwnerEmail").value = c.ownerEmail || "";
      document.getElementById("admIndustry").value = c.industry || "realtors";
      populateAdminThemes(c.industry || "realtors");
      document.getElementById("admTheme").value = c.theme || "minimalist";
      document.getElementById("admLayout").value = c.layout || "hero";
      document.getElementById("admName").value = c.name || "";
      document.getElementById("admRole").value = c.role || "";
      document.getElementById("admBrokerage").value = c.brokerage || "";
      document.getElementById("admPhone").value = c.phone || "";
      document.getElementById("admEmail").value = c.email || "";
      document.getElementById("admLocation").value = c.location || "";
      document.getElementById("admLegal").value = c.legal || "";
      document.getElementById("admCtaLabel").value = c.ctaLabel || "";
      document.getElementById("admWebsite").value = c.website || "";
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    row.querySelector("[data-adm-del]").addEventListener("click", async () => {
      if (!window.confirm(`Delete dbcard.page/${c.slug}?`)) return;
      await fb.deleteDoc(fb.doc(fb.db, "cards", c.slug));
      showToast(`Deleted /${c.slug}`);
      loadAdminCardList();
    });
    listEl.appendChild(row);
  });
}

document.getElementById("adminNewResetBtn").addEventListener("click", () => {
  adminEditingSlug = null;
  adminPendingPhoto = "";
  document.getElementById("adminFormTitle").textContent = "Create New Client Card";
  document.getElementById("adminCardForm").reset();
  document.getElementById("admSlug").disabled = false;
  populateAdminThemes("realtors");
});

document.getElementById("adminCardForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!fb) {
    showToast("Paste your Firebase config in site/firebase-config.js first");
    return;
  }
  const slug = adminEditingSlug || sanitizeSlug(document.getElementById("admSlug").value);
  if (!/^[a-z0-9][a-z0-9_-]{1,62}[a-z0-9]$/.test(slug)) {
    showToast("Slug must be 3–64 lowercase letters, numbers, hyphens, or underscores");
    return;
  }
  const now = new Date().toISOString();
  const payload = {
    slug,
    ownerEmail: document.getElementById("admOwnerEmail").value.trim().toLowerCase(),
    industry: document.getElementById("admIndustry").value,
    theme: document.getElementById("admTheme").value,
    layout: document.getElementById("admLayout").value,
    name: document.getElementById("admName").value.trim(),
    role: document.getElementById("admRole").value.trim(),
    brokerage: document.getElementById("admBrokerage").value.trim().toUpperCase(),
    phone: document.getElementById("admPhone").value.trim(),
    email: document.getElementById("admEmail").value.trim(),
    location: document.getElementById("admLocation").value.trim(),
    legal: document.getElementById("admLegal").value.trim(),
    ctaLabel: document.getElementById("admCtaLabel").value.trim(),
    website: normalizeUrl(document.getElementById("admWebsite").value),
    photoDataUrl: adminPendingPhoto || "",
    updatedAt: now,
  };
  if (!adminEditingSlug) {
    payload.createdAt = now;
  }

  try {
    await fb.setDoc(fb.doc(fb.db, "cards", slug), payload, { merge: true });
    showToast(`Published dbcard.page/${slug}!`);
    document.getElementById("adminNewResetBtn").click();
    loadAdminCardList();
  } catch (err) {
    console.error(err);
    showToast(err.message || "Error saving card");
  }
});

document.getElementById("adminSendLinkBtn").addEventListener("click", async () => {
  const email = document.getElementById("adminEmailInput").value.trim().toLowerCase();
  const banner = document.getElementById("adminStatusBanner");
  banner.hidden = false;

  if (!fb) {
    banner.innerHTML = `<strong>Firebase not connected yet.</strong> Paste your Firebase Web App config into <code>site/firebase-config.js</code>, then reload <code>/admin</code>.`;
    return;
  }
  if (email !== ADMIN_EMAIL.toLowerCase()) {
    banner.innerHTML = `Only the configured admin email (<code>${ADMIN_EMAIL}</code>) can sign into <code>/admin</code>.`;
    return;
  }
  try {
    await fb.sendSignInLinkToEmail(fb.auth, email, {
      url: `${window.location.origin}/admin`,
      handleCodeInApp: true,
    });
    window.localStorage.setItem("dbcard_magic_email", email);
    banner.innerHTML = `<strong>Admin magic link sent to ${email}!</strong> Tap the link in your inbox to open the dashboard.`;
  } catch (err) {
    console.error(err);
    banner.textContent = err.message || "Could not send admin magic link.";
  }
});

document.getElementById("adminSignOutBtn").addEventListener("click", async () => {
  if (fb) await fb.signOut(fb.auth);
  window.location.reload();
});

// ============================================================================
// App Boot
// ============================================================================
async function boot() {
  await initFirebase();

  if (routeMode === "admin") {
    document.body.classList.add("mode-admin");
    document.getElementById("cardStageWrap").hidden = true;
    document.getElementById("adminShell").hidden = false;
    document.getElementById("adminEmailInput").value = ADMIN_EMAIL;
    populateAdminThemes("realtors");

    if (isAdminUser()) {
      document.getElementById("adminGate").hidden = true;
      document.getElementById("adminWorkspace").hidden = false;
      document.getElementById("adminSignOutBtn").hidden = false;
      await loadAdminCardList();
    }
    return;
  }

  if (routeMode === "live") {
    document.body.classList.add("mode-live");
    if (fb) {
      const snap = await fb.getDoc(fb.doc(fb.db, "cards", routeSlug));
      if (snap.exists()) {
        activeCardData = snap.data();
        activeIndustry = activeCardData.industry || "realtors";
        activeThemeKey = activeCardData.theme || "minimalist";
        activeLayout = activeCardData.layout || "hero";
        renderCard();
        if (routeWantsEdit) {
          triggerOwnerLogin();
        }
        return;
      }
      showToast(`Card /${routeSlug} not found — showing template demo`);
    } else {
      showToast("Connect Firebase in site/firebase-config.js to load live cards");
    }
    // Fallback to clean single-card preview if slug not found / Firebase not yet configured
    renderCard();
    if (routeWantsEdit) triggerOwnerLogin();
    return;
  }

  // Default: Demo Showcase (/ or /demo)
  renderThemePills();
  renderCard();
}

boot();

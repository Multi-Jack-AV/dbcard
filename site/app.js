import { INDUSTRIES, THEMES } from "./themes.js";
import {
  BUTTON_STYLES,
  FX_UPGRADES,
  REFILL_DECKS,
  CHARACTER_LIMITS,
  sanitizeHex,
  applyCustomTokensToViewport,
} from "./catalog.js";
import { renderQrSvg } from "./qr.js";
import { FIREBASE_CONFIG, ADMIN_EMAIL, isFirebaseConfigured } from "./firebase-config.js";

// ============================================================================
// Multi-Domain & Route Parsing:
//   / or /demo                 -> Storefront & Live Studio Showcase
//   /admin                     -> Private Production Queue & Admin Manager
//   /<FirstnameLastname>       -> Live Client Card (public, zero edit clutter)
//   /<FirstnameLastname>/edit  -> Live Client Card + Owner Account & Card Catalog
// ============================================================================
const currentHost = (window.location.hostname || "dbcard.page").toLowerCase();
const activeDomain =
  currentHost === "localhost" || currentHost === "127.0.0.1" || currentHost.endsWith(".netlify.app")
    ? "dbcard.page"
    : currentHost.replace(/^www\./, "");

const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, "");
const segments = rawPath ? rawPath.split("/") : [];

function normalizeSlug(raw) {
  return (raw || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function pascalFromName(raw) {
  const baseName = (raw || "").split(",")[0].trim();
  const tokens = baseName.match(/[A-Za-z0-9]+/g) || [];
  return tokens
    .map((w) => {
      if (w.length > 1 && w === w.toUpperCase()) {
        return w[0].toUpperCase() + w.slice(1).toLowerCase();
      }
      return w[0].toUpperCase() + w.slice(1);
    })
    .join("");
}

function canonicalDisplaySlug(data, rawSegment = "") {
  const fromName = pascalFromName(data?.name || "");
  const targetNorm = data?.slug || normalizeSlug(rawSegment) || normalizeSlug(fromName);
  if (fromName && normalizeSlug(fromName) === targetNorm) {
    return fromName;
  }
  const cleanedSeg = (rawSegment || "").trim().replace(/^@+/, "").replace(/[^A-Za-z0-9]+/g, "");
  if (cleanedSeg && normalizeSlug(cleanedSeg) === targetNorm) {
    return cleanedSeg;
  }
  return fromName || cleanedSeg || data?.slug || "Demo";
}

let routeMode = "demo"; // "demo" | "live" | "admin"
let routeSlug = "";
let routeWantsEdit = false;

if (segments.length === 0 || segments[0].toLowerCase() === "demo") {
  routeMode = "demo";
} else if (segments[0].toLowerCase() === "admin") {
  routeMode = "admin";
} else {
  routeMode = "live";
  routeSlug = normalizeSlug(segments[0]);
  routeWantsEdit = segments[1]?.toLowerCase() === "edit";
}

// ============================================================================
// State & Firebase Handles
// ============================================================================
let fb = null;
let currentUser = null;
let activeIndustry = "realtors";
let activeThemeKey = "minimalist";
let activeLayout = "hero";
let activeStageOrder = "thumb"; // "thumb" (main actions top, 3D card in lower thumb zone) | "classic"
let activeButtonStyle = "clean";
let activeFxKey = "none";
let activeCustomTokens = null;
let activeCardData = null;

// Cropper state
let rawCropImage = null;
let pendingPhotoDataUrl = null;
let photoCleared = false;

// Linktree editor buffer
let editingLinksBuffer = [];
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
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2700);
}

function clampText(str, max) {
  return String(str || "").trim().slice(0, max);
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
  if (/^(javascript|data|vbscript):/i.test(u)) return "";
  if (/^https?:\/\//i.test(u)) return u;
  return `https://${u}`;
}

function normalizeLinksArray(data) {
  if (Array.isArray(data?.links) && data.links.length > 0) {
    return data.links
      .map((item, idx) => ({
        id: item.id || `lnk_${idx + 1}`,
        label: clampText(item.label || "Visit Link", CHARACTER_LIMITS.linkLabel),
        url: normalizeUrl(item.url),
      }))
      .filter((item) => item.label && item.url)
      .slice(0, CHARACTER_LIMITS.maxLinks);
  }
  if (data?.website) {
    return [
      {
        id: "lnk_1",
        label: clampText(data.ctaLabel || "Visit Website", CHARACTER_LIMITS.linkLabel),
        url: normalizeUrl(data.website),
      },
    ];
  }
  return [];
}

// ============================================================================
// Fixed-Frame Portrait / Logo Cropper + Retina Compressor (<= ~80KB WebP/JPEG)
// ============================================================================
const cropCanvas = document.getElementById("cropCanvas");
const cropCtx = cropCanvas.getContext("2d");

function renderCropCanvas(targetSize = 520) {
  if (!rawCropImage) return "";
  const zoom = Number(document.getElementById("cropZoom").value || 1);
  const offsetY = Number(document.getElementById("cropOffsetY").value || 0);

  const outCanvas = targetSize === 240 ? cropCanvas : document.createElement("canvas");
  outCanvas.width = targetSize;
  outCanvas.height = targetSize;
  const ctx = outCanvas.getContext("2d");

  const minSide = Math.min(rawCropImage.width, rawCropImage.height);
  const cropSide = minSide / zoom;
  const maxShiftY = Math.max(0, (rawCropImage.height - cropSide) / 2);
  const sx = (rawCropImage.width - cropSide) / 2;
  const sy = Math.min(
    rawCropImage.height - cropSide,
    Math.max(0, (rawCropImage.height - cropSide) / 2 + offsetY * maxShiftY)
  );

  ctx.clearRect(0, 0, targetSize, targetSize);
  ctx.drawImage(rawCropImage, sx, sy, cropSide, cropSide, 0, 0, targetSize, targetSize);

  // Keep preview canvas synced
  if (outCanvas !== cropCanvas) {
    cropCtx.clearRect(0, 0, 240, 240);
    cropCtx.drawImage(outCanvas, 0, 0, 240, 240);
  }

  let dataUrl = outCanvas.toDataURL("image/webp", 0.82);
  if (!dataUrl.startsWith("data:image/webp")) {
    dataUrl = outCanvas.toDataURL("image/jpeg", 0.84);
  }
  return dataUrl;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => resolve(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function compressImageFile(file, maxDim = 560) {
  const img = await loadImageElement(file);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(img, 0, 0, w, h);
  let dataUrl = canvas.toDataURL("image/webp", 0.82);
  if (!dataUrl.startsWith("data:image/webp")) {
    dataUrl = canvas.toDataURL("image/jpeg", 0.84);
  }
  return dataUrl;
}

// ============================================================================
// Lazy-Load Firebase Modular v11 SDK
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
// Native Light-Dismiss Dialogs + Safari Fallback
// ============================================================================
function attachLightDismissFallback(dialog) {
  if (!dialog) return;
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    });
  }
}

const customizeDialog = document.getElementById("customizeDialog");
const orderDialog = document.getElementById("orderDialog");
const ownerLoginDialog = document.getElementById("ownerLoginDialog");
const qrDialog = document.getElementById("qrDialog");
[customizeDialog, orderDialog, ownerLoginDialog, qrDialog].forEach(attachLightDismissFallback);

document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.closeDialog)?.close();
  });
});

// ============================================================================
// Card Rendering (Hard-Locked Chassis + Token Loadout + Scannable SVG QR)
// ============================================================================
function getDisplayData() {
  const base = THEMES[activeThemeKey]?.defaults || THEMES.minimalist.defaults;
  if (!activeCardData) return base;
  return {
    ...base,
    ...activeCardData,
    links: activeCardData.links ? activeCardData.links : base.links,
  };
}

function buildLinkButtonEl(link) {
  const a = document.createElement("a");
  a.className = "dbc-btn";
  a.href = normalizeUrl(link.url) || "#";
  a.target = "_blank";
  a.rel = "noopener";
  const left = document.createElement("span");
  left.className = "dbc-btn-left";
  const labelSpan = document.createElement("span");
  labelSpan.textContent = clampText(link.label, CHARACTER_LIMITS.linkLabel);
  left.appendChild(labelSpan);
  const arrow = document.createElement("span");
  arrow.className = "dbc-btn-meta";
  arrow.textContent = "↗";
  a.append(left, arrow);
  return a;
}

function renderThemePills() {
  const ind = INDUSTRIES[activeIndustry] || INDUSTRIES.realtors;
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
      activeCustomTokens = null;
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
  viewport.dataset.stageOrder = activeStageOrder;
  viewport.dataset.btnStyle = activeButtonStyle;
  viewport.dataset.fx = activeFxKey;

  // Apply custom Power User / Gemini tokens with automatic WCAG contrast protection
  applyCustomTokensToViewport(viewport, activeCustomTokens);

  document.title = routeMode === "live" ? `${data.name} | ${activeDomain}` : "DBCard.page — Digital Business Cards";

  document.querySelectorAll("[data-select-theme]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.selectTheme === activeThemeKey));
  });
  document.querySelectorAll("[data-layout-btn]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.layoutBtn === activeLayout));
  });
  document.querySelectorAll("[data-order-btn]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.orderBtn === activeStageOrder));
  });

  const safeName = clampText(data.name || "Elena Carter", CHARACTER_LIMITS.name);
  const safeRole = clampText(data.role || "", CHARACTER_LIMITS.role);
  const safeBrokerage = clampText(data.brokerage || "", CHARACTER_LIMITS.brokerage);
  const safePhone = clampText(data.phone || "", CHARACTER_LIMITS.phone);
  const safeEmail = clampText(data.email || "", CHARACTER_LIMITS.email);
  const safeLocation = clampText(data.location || "", CHARACTER_LIMITS.location);
  const safeLegal = clampText(data.legal || "", CHARACTER_LIMITS.legal);

  document.getElementById("topBrokerage").textContent = safeBrokerage || safeName.toUpperCase();
  document.getElementById("cardBrokerage").textContent = safeBrokerage;
  document.getElementById("cardHeroBrokerage").textContent = safeBrokerage || safeName.toUpperCase();
  document.getElementById("cardBackBrand").textContent = safeBrokerage || safeName;
  document.getElementById("cardName").textContent = safeName;
  document.getElementById("cardRole").textContent = safeRole;
  document.getElementById("cardPhone").textContent = safePhone;
  document.getElementById("cardLocation").textContent = safeLocation;

  // Screenshot-safe top identity strip
  document.getElementById("stripName").textContent = safeName;
  document.getElementById("stripRole").textContent = safeRole;
  document.getElementById("stripPhone").textContent = safePhone;
  document.getElementById("stripEmail").textContent = safeEmail;

  const legalEl = document.getElementById("cardLegal");
  legalEl.textContent = safeLegal;
  legalEl.style.display = safeLegal ? "-webkit-box" : "none";
  document.getElementById("trecBar").hidden = indKey !== "realtors";

  const cardDomain = (data.domain || activeDomain || "dbcard.page").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const displaySlug =
    routeMode === "live" ? canonicalDisplaySlug(data, segments[0]) : pascalFromName(safeName) || "Demo";
  const shareUrl = `https://${cardDomain}/${displaySlug}`;

  document.getElementById("cardBackSlug").textContent = `${cardDomain}/${displaySlug}`;
  document.getElementById("qrUrlPreview").textContent = shareUrl;

  // Live Scannable QR SVG on Card Back & Share Modal
  const qrSvg = renderQrSvg(shareUrl, { dark: "#111111", light: "#ffffff", margin: 1 });
  document.getElementById("cardBackQrBox").innerHTML = qrSvg;
  document.getElementById("modalQrBox").innerHTML = qrSvg;

  // Avatar & Hero Portrait
  const avatarEl = document.getElementById("cardAvatar");
  const stripAvatarEl = document.getElementById("stripAvatar");
  const heroContentEl = document.getElementById("cardHeroContent");
  const photo = data.photoDataUrl || "";
  if (photo) {
    [avatarEl, stripAvatarEl].forEach((el) => {
      el.innerHTML = "";
      const img = document.createElement("img");
      img.src = photo;
      img.alt = safeName;
      el.appendChild(img);
    });

    heroContentEl.innerHTML = "";
    heroContentEl.className = "";
    heroContentEl.style.width = "100%";
    heroContentEl.style.height = "100%";
    const heroImg = document.createElement("img");
    heroImg.src = photo;
    heroImg.alt = safeName;
    heroContentEl.appendChild(heroImg);
  } else {
    const initials = initialsFor(safeName);
    avatarEl.textContent = initials;
    stripAvatarEl.textContent = initials;
    heroContentEl.className = "card-hero-placeholder";
    heroContentEl.innerHTML = `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="32" cy="24" r="11"/><path d="M13 54c3-11 11-16 19-16s16 5 19 16"/></svg><span>Portrait</span>`;
  }

  // Contact Dock (with pre-filled SMS handshake draft so owner gets visitor's number back!)
  const digits = cleanPhoneDigits(safePhone);
  document.getElementById("callBtn").href = `tel:${digits}`;
  const greeting = (data.smsGreeting || "").trim();
  document.getElementById("textBtn").href = greeting
    ? `sms:${digits}?&body=${encodeURIComponent(greeting)}`
    : `sms:${digits}`;
  document.getElementById("emailBtn").href = `mailto:${safeEmail}`;

  // Multi-Button Linktree Stack:
  // In "thumb" mode, top 2 featured links sit right above the thumb-zone 3D card and additional links peek cleanly below it.
  const links = normalizeLinksArray(data);
  const primaryStack = document.getElementById("primaryLinksStack");
  const overflowStack = document.getElementById("overflowLinksStack");
  primaryStack.innerHTML = "";
  overflowStack.innerHTML = "";

  if (activeStageOrder === "thumb") {
    links.slice(0, 2).forEach((l) => primaryStack.appendChild(buildLinkButtonEl(l)));
    links.slice(2).forEach((l) => overflowStack.appendChild(buildLinkButtonEl(l)));
  } else {
    links.forEach((l) => primaryStack.appendChild(buildLinkButtonEl(l)));
  }

  document.getElementById("footerLicense").textContent = ind.footerText;
  document.getElementById("specTitle").textContent = activeCustomTokens
    ? `${theme.specTitle} • Custom Token Loadout`
    : theme.specTitle;
  document.getElementById("specDesc").textContent = theme.specDesc;
  document.getElementById("specFit").textContent = theme.specFit;
  document.getElementById("specStock").textContent = theme.specStock;
  document.getElementById("pitchHeading").textContent = ind.pitchHeading;
  document.getElementById("pitchBody").textContent = ind.pitchBody;
}

// ============================================================================
// Card Interactions (3D Flip, Pointer Tilt Sheen, vCard, Share / Native Share)
// ============================================================================
function toggleFlip() {
  card3d.classList.toggle("is-flipped");
}
cardScene.addEventListener("click", toggleFlip);
document.getElementById("flipHintBtn").addEventListener("click", toggleFlip);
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
  const parts = (d.name || "").trim().split(/\s+/);
  const first = parts[0] || d.name;
  const last = parts.slice(1).join(" ");
  const links = normalizeLinksArray(d);
  const primaryUrl = links[0]?.url || `https://${activeDomain}/${pascalFromName(d.name)}`;

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${last};${first};;;`,
    `FN:${d.name}`,
    `ORG:${d.brokerage || ""}`,
    `TITLE:${d.role || ""}`,
    `TEL;TYPE=CELL:${d.phone || ""}`,
    `EMAIL;TYPE=INTERNET:${d.email || ""}`,
    `URL:${primaryUrl}`,
  ];
  links.slice(1, 4).forEach((l, i) => {
    lines.push(`ITEM${i + 1}.URL:${l.url}`);
    lines.push(`ITEM${i + 1}.X-ABLabel:${l.label}`);
  });
  lines.push("END:VCARD");

  const blob = new Blob([lines.join("\r\n")], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${pascalFromName(d.name) || "Contact"}.vcf`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Ready to save ${d.name} to Contacts`);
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
document.getElementById("nativeShareBtn").addEventListener("click", async () => {
  const d = getDisplayData();
  const url = document.getElementById("qrUrlPreview").textContent;
  if (navigator.share) {
    try {
      await navigator.share({ title: `${d.name} — Digital Business Card`, url });
      return;
    } catch {
      // user cancelled
    }
  }
  await navigator.clipboard?.writeText(url).catch(() => {});
  showToast(`Copied ${url}`);
});

// ============================================================================
// Demo Studio Bar Controls
// ============================================================================
document.querySelectorAll("[data-industry]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeIndustry = btn.dataset.industry;
    document.querySelectorAll("[data-industry]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.industry === activeIndustry));
    });
    activeThemeKey = INDUSTRIES[activeIndustry].themes[0].key;
    activeLayout = INDUSTRIES[activeIndustry].defaultLayout;
    activeCustomTokens = null;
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

document.querySelectorAll("[data-order-btn]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeStageOrder = btn.dataset.orderBtn;
    renderCard();
  });
});

document.getElementById("hideBarBtn").addEventListener("click", () => document.body.classList.add("preview-only"));
document.getElementById("restoreBarBtn").addEventListener("click", () => document.body.classList.remove("preview-only"));

document.getElementById("openCustomizeBtn").addEventListener("click", () => openWorkspaceDialog("links"));
document.getElementById("openCatalogBtn").addEventListener("click", () => openWorkspaceDialog("catalog"));
document.getElementById("sideOpenCatalogBtn").addEventListener("click", () => openWorkspaceDialog("catalog"));
document.getElementById("openOrderBtn").addEventListener("click", () => openOrderFlowDialog());
document.getElementById("sideOpenOrderBtn").addEventListener("click", () => openOrderFlowDialog());

// ============================================================================
// Secret Owner Gesture on Footer (2s Long-Press OR Triple-Tap — Zero Visible UI!)
// ============================================================================
const footerEl = document.getElementById("cardFooter");
let holdTimer = null;
let tapCount = 0;
let tapResetTimer = null;

function triggerOwnerLogin() {
  if (canEditCurrentCard() && routeMode === "live") {
    openWorkspaceDialog("links", `Owner Account (${currentUser.email})`);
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
// Magic-Link Owner Login Flow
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
      const displaySlug = canonicalDisplaySlug(activeCardData, segments[0]);
      const continueUrl = `${window.location.origin}/${displaySlug}/edit`;
      await fb.sendSignInLinkToEmail(fb.auth, email, { url: continueUrl, handleCodeInApp: true });
      window.localStorage.setItem("dbcard_magic_email", email);
      banner.innerHTML = `<strong>Magic link sent to ${email}!</strong><br>Tap the link in your email to edit your links or equip skins from the Card Catalog.`;
      simBtn.hidden = true;
    } catch (err) {
      console.error(err);
      showToast(err.message || "Could not send login link");
      return;
    }
  } else {
    banner.innerHTML = `<strong>Preview Mode:</strong> Once Firebase keys are pasted in <code>firebase-config.js</code>, a real 1-tap login link is emailed to <u>${email}</u>.`;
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
  openWorkspaceDialog("catalog", `Owner Account (${email})`);
  showToast("Owner Account & Card Catalog unlocked");
});

// ============================================================================
// Two-Tab Owner Account Workspace: Tab 1 (Links & Profile) + Tab 2 (Card Catalog)
// ============================================================================
function switchWorkspaceTab(tabKey) {
  document.querySelectorAll("[data-ws-tab]").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.wsTab === tabKey));
  });
  document.querySelectorAll("[data-ws-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.wsPane !== tabKey;
  });
  if (tabKey === "catalog") {
    renderCardCatalogDrawer();
  }
}

document.querySelectorAll("[data-ws-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchWorkspaceTab(btn.dataset.wsTab));
});

function switchCatalogDivider(divKey) {
  document.querySelectorAll("[data-cat-tab]").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.catTab === divKey));
  });
  document.querySelectorAll("[data-cat-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.catPane !== divKey;
  });
}

document.querySelectorAll("[data-cat-tab]").forEach((btn) => {
  btn.addEventListener("click", () => switchCatalogDivider(btn.dataset.catTab));
});

function renderLinkEditorRows() {
  const wrap = document.getElementById("linkEditorRows");
  wrap.innerHTML = "";
  editingLinksBuffer.forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "linktree-edit-row";

    const labelIn = document.createElement("input");
    labelIn.type = "text";
    labelIn.maxLength = CHARACTER_LIMITS.linkLabel;
    labelIn.placeholder = "Button Name (e.g. Current Listings)";
    labelIn.value = item.label;
    labelIn.addEventListener("input", (e) => {
      editingLinksBuffer[idx].label = e.target.value;
    });

    const urlIn = document.createElement("input");
    urlIn.type = "text";
    urlIn.placeholder = "https://...";
    urlIn.value = item.url;
    urlIn.addEventListener("input", (e) => {
      editingLinksBuffer[idx].url = e.target.value;
    });

    const ctrls = document.createElement("div");
    ctrls.className = "link-row-ctrls";

    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "mini-icon-btn";
    upBtn.title = "Move up";
    upBtn.textContent = "↑";
    upBtn.disabled = idx === 0;
    upBtn.addEventListener("click", () => {
      if (idx === 0) return;
      [editingLinksBuffer[idx - 1], editingLinksBuffer[idx]] = [editingLinksBuffer[idx], editingLinksBuffer[idx - 1]];
      renderLinkEditorRows();
    });

    const downBtn = document.createElement("button");
    downBtn.type = "button";
    downBtn.className = "mini-icon-btn";
    downBtn.title = "Move down";
    downBtn.textContent = "↓";
    downBtn.disabled = idx === editingLinksBuffer.length - 1;
    downBtn.addEventListener("click", () => {
      if (idx >= editingLinksBuffer.length - 1) return;
      [editingLinksBuffer[idx + 1], editingLinksBuffer[idx]] = [editingLinksBuffer[idx], editingLinksBuffer[idx + 1]];
      renderLinkEditorRows();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "mini-icon-btn";
    delBtn.title = "Remove button";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", () => {
      editingLinksBuffer.splice(idx, 1);
      renderLinkEditorRows();
    });

    ctrls.append(upBtn, downBtn, delBtn);
    row.append(labelIn, urlIn, ctrls);
    wrap.appendChild(row);
  });
}

document.getElementById("addLinkRowBtn").addEventListener("click", () => {
  if (editingLinksBuffer.length >= CHARACTER_LIMITS.maxLinks) {
    showToast(`Maximum ${CHARACTER_LIMITS.maxLinks} Linktree buttons per card`);
    return;
  }
  editingLinksBuffer.push({
    id: `lnk_${Date.now()}`,
    label: "",
    url: "",
  });
  renderLinkEditorRows();
});

function openWorkspaceDialog(initialTab = "links", customTitle = "Card Account & Catalog") {
  const d = getDisplayData();
  const indKey = d.industry || THEMES[activeThemeKey]?.industry || activeIndustry;
  rawCropImage = null;
  pendingPhotoDataUrl = null;
  photoCleared = false;

  document.getElementById("customizeTitle").textContent = customTitle;
  document.getElementById("workspaceAccountBadge").textContent =
    d.accountType === "company" ? "Company Seat Account" : "Career-Portable Owner Account";
  document.getElementById("inName").value = d.name || "";
  document.getElementById("inRole").value = d.role || "";
  document.getElementById("inBrokerage").value = d.brokerage || "";
  document.getElementById("inIndustry").value = indKey;
  document.getElementById("inPhone").value = d.phone || "";
  document.getElementById("inEmail").value = d.email || "";
  document.getElementById("inLocation").value = d.location || "";
  document.getElementById("inLegal").value = d.legal || "";
  document.getElementById("inSmsGreeting").value = d.smsGreeting || "";
  document.getElementById("inPhoto").value = "";
  document.getElementById("cropperStage").hidden = true;
  document.getElementById("resetDemoBtn").hidden = routeMode !== "demo";

  editingLinksBuffer = normalizeLinksArray(d).map((item) => ({ ...item }));
  if (editingLinksBuffer.length === 0) {
    editingLinksBuffer.push({ id: "lnk_1", label: "Visit Website", url: "https://example.com" });
  }
  renderLinkEditorRows();

  switchWorkspaceTab(initialTab);
  customizeDialog.showModal();
}

// Cropper listeners
document.getElementById("inPhoto").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    rawCropImage = await loadImageElement(file);
    photoCleared = false;
    document.getElementById("cropZoom").value = "1";
    document.getElementById("cropOffsetY").value = "0";
    document.getElementById("cropperStage").hidden = false;
    renderCropCanvas(240);
    pendingPhotoDataUrl = renderCropCanvas(520);
    showToast("Adjust zoom & framing below");
  } catch {
    showToast("Could not process image");
  }
});

["cropZoom", "cropOffsetY"].forEach((id) => {
  document.getElementById(id).addEventListener("input", () => {
    if (!rawCropImage) return;
    renderCropCanvas(240);
    pendingPhotoDataUrl = renderCropCanvas(520);
  });
});

document.getElementById("clearPhotoBtn").addEventListener("click", () => {
  rawCropImage = null;
  pendingPhotoDataUrl = "";
  photoCleared = true;
  document.getElementById("inPhoto").value = "";
  document.getElementById("cropperStage").hidden = true;
  showToast("Photo cleared — showing monogram");
});

async function persistCardUpdates(updates, toastMsg = "Updated live card!") {
  if (routeMode === "live" && fb && activeCardData) {
    try {
      const ref = fb.doc(fb.db, "cards", routeSlug);
      await fb.updateDoc(ref, { ...updates, updatedAt: new Date().toISOString() });
      activeCardData = { ...activeCardData, ...updates };
      renderCard();
      showToast("Saved live to dbcard.page!");
    } catch (err) {
      console.error(err);
      showToast("Save failed — verify you are signed in as the card owner.");
    }
    return;
  }

  activeCardData = { ...(activeCardData || getDisplayData()), ...updates };
  renderCard();
  showToast(toastMsg);
}

document.getElementById("customizeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cleanLinks = editingLinksBuffer
    .map((item, idx) => ({
      id: item.id || `lnk_${idx + 1}`,
      label: clampText(item.label, CHARACTER_LIMITS.linkLabel),
      url: normalizeUrl(item.url),
    }))
    .filter((item) => item.label && item.url)
    .slice(0, CHARACTER_LIMITS.maxLinks);

  const selectedInd = document.getElementById("inIndustry").value;
  activeIndustry = selectedInd;

  const updates = {
    name: clampText(document.getElementById("inName").value, CHARACTER_LIMITS.name),
    role: clampText(document.getElementById("inRole").value, CHARACTER_LIMITS.role),
    brokerage: clampText(document.getElementById("inBrokerage").value, CHARACTER_LIMITS.brokerage).toUpperCase(),
    industry: selectedInd,
    phone: clampText(document.getElementById("inPhone").value, CHARACTER_LIMITS.phone),
    email: clampText(document.getElementById("inEmail").value, CHARACTER_LIMITS.email),
    location: clampText(document.getElementById("inLocation").value, CHARACTER_LIMITS.location),
    legal: clampText(document.getElementById("inLegal").value, CHARACTER_LIMITS.legal),
    smsGreeting: clampText(document.getElementById("inSmsGreeting").value, 100),
    links: cleanLinks,
    ctaLabel: cleanLinks[0]?.label || "",
    website: cleanLinks[0]?.url || "",
  };

  if (photoCleared) {
    updates.photoDataUrl = "";
  } else if (pendingPhotoDataUrl) {
    updates.photoDataUrl = pendingPhotoDataUrl;
  }

  await persistCardUpdates(updates, "Saved links & profile!");
  customizeDialog.close();
});

document.getElementById("resetDemoBtn").addEventListener("click", () => {
  activeCardData = null;
  activeCustomTokens = null;
  activeButtonStyle = "clean";
  activeFxKey = "none";
  pendingPhotoDataUrl = null;
  renderCard();
  customizeDialog.close();
  showToast("Reset to default skin");
});

// ============================================================================
// Card Catalog Drawer Rendering (Skins, Button Styles, FX, AI/Power, Decks)
// ============================================================================
const SKIN_CARD_SWATCHES = {
  minimalist: { bg: "#ffffff", text: "#111111", bar: "#0064e5" },
  heritage: { bg: "#022347", text: "#f8f6f1", bar: "#c5a467" },
  executive: { bg: "#ffffff", text: "#181a1f", bar: "#b40101" },
  boutique: { bg: "#f9f6ee", text: "#162e24", bar: "#173b2d" },
  smoked: { bg: "#172130", text: "#f8fafc", bar: "#38bdf8" },
  auto_bowtie: { bg: "#1b1e24", text: "#f8fafc", bar: "#cd9834" },
  auto_import: { bg: "#ffffff", text: "#0b1f3a", bar: "#002c5f" },
  auto_touring: { bg: "#181d25", text: "#f8fafc", bar: "#0066b1" },
  auto_track: { bg: "#121317", text: "#ffffff", bar: "#b12b28" },
  auto_titanium: { bg: "#141414", text: "#ffffff", bar: "#dfe1e0" },
  build_blueprint: { bg: "#103764", text: "#f8fbff", bar: "#60a5fa" },
  build_limestone: { bg: "#f8f3ea", text: "#241b15", bar: "#9c5627" },
  build_concrete: { bg: "#2b2e32", text: "#f7f7f5", bar: "#c8a252" },
  build_studio: { bg: "#fbf7f1", text: "#2a2623", bar: "#b5533c" },
  build_trades: { bg: "#1a1d20", text: "#ffffff", bar: "#f59e0b" },
  gen_multijack: { bg: "#f4f1e8", text: "#181817", bar: "#597b9e" },
  gen_obsidian: { bg: "#14161a", text: "#f8fafc", bar: "#d4af37" },
  gen_paper: { bg: "#f8f5ec", text: "#181817", bar: "#181817" },
};

function renderCardCatalogDrawer() {
  const d = getDisplayData();
  const stampName = d.name || "Your Name";
  const stampCo = d.brokerage || "YOUR COMPANY";

  // 1. Skins Drawer (Stamped live with owner's actual Name & Company!)
  const skinGrid = document.getElementById("catalogSkinGrid");
  skinGrid.innerHTML = "";
  Object.entries(INDUSTRIES).forEach(([, ind]) => {
    ind.themes.forEach((t) => {
      const pal = SKIN_CARD_SWATCHES[t.key] || { bg: "#1e293b", text: "#ffffff", bar: "#38bdf8" };
      const cardBtn = document.createElement("button");
      cardBtn.type = "button";
      cardBtn.className = `skin-index-card${t.key === activeThemeKey && !activeCustomTokens ? " is-equipped" : ""}`;
      cardBtn.style.background = pal.bg;
      cardBtn.style.color = pal.text;
      cardBtn.innerHTML = `
        <span class="skin-card-bar" style="background:${pal.bar}"></span>
        <span class="skin-card-label">${t.label}</span>
        <div>
          <div class="skin-card-owner">${stampName}</div>
          <div class="skin-card-co">${stampCo}</div>
        </div>
      `;
      cardBtn.addEventListener("click", () => {
        // Preserve current customized user identity when equipping a skin in the Catalog
        if (!activeCardData) {
          activeCardData = { ...d };
        }
        activeThemeKey = t.key;
        activeCustomTokens = null;
        renderCard();
        renderCardCatalogDrawer();
        showToast(`Equipped ${t.label} skin`);
      });
      skinGrid.appendChild(cardBtn);
    });
  });

  // 2. Button Embellishments
  const btnList = document.getElementById("catalogButtonList");
  btnList.innerHTML = "";
  BUTTON_STYLES.forEach((b) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `catalog-item-row${b.key === activeButtonStyle ? " is-equipped" : ""}`;
    row.innerHTML = `
      <div>
        <strong>${b.label}</strong>
        <span>${b.desc}</span>
      </div>
      <span class="catalog-pill-tag">${b.key === activeButtonStyle ? "Equipped ✓" : b.tag}</span>
    `;
    row.addEventListener("click", () => {
      activeButtonStyle = b.key;
      renderCard();
      renderCardCatalogDrawer();
      showToast(`Equipped ${b.label} buttons`);
    });
    btnList.appendChild(row);
  });

  // 3. Opt-In Surface & Stage Effects
  const fxList = document.getElementById("catalogFxList");
  fxList.innerHTML = "";
  FX_UPGRADES.forEach((fx) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = `catalog-item-row${fx.key === activeFxKey ? " is-equipped" : ""}`;
    row.innerHTML = `
      <div>
        <strong>${fx.label}</strong>
        <span>${fx.desc}</span>
      </div>
      <span class="catalog-pill-tag">${fx.key === activeFxKey ? "Equipped ✓" : fx.tag}</span>
    `;
    row.addEventListener("click", () => {
      activeFxKey = fx.key;
      renderCard();
      renderCardCatalogDrawer();
      showToast(`Equipped ${fx.label}`);
    });
    fxList.appendChild(row);
  });

  // 4. Physical Refill Decks
  const deckList = document.getElementById("catalogDeckList");
  deckList.innerHTML = "";
  REFILL_DECKS.forEach((dk) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "catalog-item-row";
    row.innerHTML = `
      <div>
        <strong>${dk.label} • ${dk.price}</strong>
        <span>${dk.desc}</span>
      </div>
      <span class="catalog-pill-tag">${dk.cards}</span>
    `;
    row.addEventListener("click", () => {
      customizeDialog.close();
      openOrderFlowDialog(dk.key);
    });
    deckList.appendChild(row);
  });
}

document.getElementById("saveCatalogBtn").addEventListener("click", async () => {
  await persistCardUpdates(
    {
      theme: activeThemeKey,
      layout: activeLayout,
      stageOrder: activeStageOrder,
      buttonStyle: activeButtonStyle,
      fxKey: activeFxKey,
      customTokens: activeCustomTokens || null,
    },
    "Saved equipped Card Catalog loadout!"
  );
  customizeDialog.close();
});

// ============================================================================
// Power User Graphic Workbench + Gemini AI Brand-Match Scanner
// ============================================================================
document.getElementById("applyPowerTokensBtn").addEventListener("click", () => {
  activeCustomTokens = {
    pageBg: sanitizeHex(document.getElementById("pwPageBg").value, "#0f172a"),
    cardFront: sanitizeHex(document.getElementById("pwCardFront").value, "#ffffff"),
    cardBack: sanitizeHex(document.getElementById("pwCardBack").value, "#111827"),
    accent: sanitizeHex(document.getElementById("pwAccent").value, "#0064e5"),
    fontPair: document.getElementById("pwFontPair").value || "modern",
  };
  renderCard();
  showToast("Applied WCAG-checked custom tokens");
});

document.getElementById("clearCustomTokensBtn").addEventListener("click", () => {
  activeCustomTokens = null;
  renderCard();
  renderCardCatalogDrawer();
  showToast("Restored base skin palette");
});

// Client-side Canvas Dominant Palette Extractor (Instant fallback when running locally without GEMINI_API_KEY)
async function extractLocalCardPalette(file) {
  const img = await loadImageElement(file);
  const canvas = document.createElement("canvas");
  const size = 64;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  const buckets = new Map();
  let bestAccent = "#38bdf8";
  let bestSat = -1;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 180) continue;
    const r = Math.round(data[i] / 24) * 24;
    const g = Math.round(data[i + 1] / 24) * 24;
    const b = Math.round(data[i + 2] / 24) * 24;
    const hex =
      "#" + [r, g, b].map((v) => Math.min(255, v).toString(16).padStart(2, "0")).join("");
    buckets.set(hex, (buckets.get(hex) || 0) + 1);

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (sat > bestSat && max > 55 && min < 225) {
      bestSat = sat;
      bestAccent = hex;
    }
  }

  const sorted = [...buckets.entries()].sort((a, b) => b[1] - a[1]);
  const primarySurface = sorted[0]?.[0] || "#f8fafc";
  const secondarySurface = sorted[1]?.[0] || "#111827";
  return {
    cardFront: primarySurface,
    cardBack: secondarySurface === primarySurface ? "#111827" : secondarySurface,
    pageBg: "#0f172a",
    accent: bestAccent,
    fontPair: "modern",
  };
}

document.getElementById("runAiBrandMatchBtn").addEventListener("click", async () => {
  const photoFile = document.getElementById("aiCardPhotoInput").files?.[0];
  const siteOrBrief = document.getElementById("aiWebsiteInput").value.trim();
  const statusEl = document.getElementById("aiMatchStatus");
  const btn = document.getElementById("runAiBrandMatchBtn");

  if (!photoFile && !siteOrBrief) {
    showToast("Snap/upload a card photo or enter a website/brand brief first");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Scanning Brand…";
  statusEl.hidden = false;
  statusEl.textContent = "Analyzing brand colors, typography & details into locked chassis…";

  try {
    let imageDataUrl = "";
    if (photoFile) {
      imageDataUrl = await compressImageFile(photoFile, 720);
    }

    const res = await fetch("/.netlify/functions/brand-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageDataUrl, websiteOrNotes: siteOrBrief }),
    }).catch(() => null);

    if (res && res.ok) {
      const result = await res.json();
      applyBrandMatchPayload(result);
      statusEl.innerHTML = `<strong>Gemini Brand-Match Applied!</strong><br>${result.summary || "Extracted brand tokens and verified WCAG contrast inside your locked card chassis."}`;
    } else {
      // Instant local palette / smart-brief fallback when running offline before GEMINI_API_KEY is added
      let tokens = null;
      if (photoFile) {
        tokens = await extractLocalCardPalette(photoFile);
      } else {
        const lower = siteOrBrief.toLowerCase();
        const wantsSerif = /luxury|estate|sotheby|design|interior|architect|law/.test(lower);
        const wantsGold = /gold|brass|champagne|crest/.test(lower);
        const wantsNavy = /navy|blue|blueprint|coastal/.test(lower);
        const wantsCream = /cream|linen|ivory|limestone|paper/.test(lower);
        tokens = {
          pageBg: wantsCream ? "#f3efe6" : wantsNavy ? "#091d36" : "#0e131a",
          cardFront: wantsCream ? "#faf7f0" : wantsNavy ? "#0f2e54" : "#181d25",
          cardBack: wantsGold ? "#b99144" : "#111827",
          accent: wantsGold ? "#d4af37" : wantsNavy ? "#60a5fa" : "#38bdf8",
          fontPair: wantsSerif ? "editorial" : "modern",
        };
      }
      activeCustomTokens = tokens;
      syncPowerWorkbenchInputs(tokens);
      renderCard();
      statusEl.innerHTML = `<strong>Brand Palette Applied (Local Preview)!</strong><br>Colors &amp; WCAG contrast guard applied to locked chassis. Add <code>GEMINI_API_KEY</code> on Netlify to enable full Gemini 4 OCR + URL extraction.`;
    }
  } catch (err) {
    console.error(err);
    statusEl.textContent = "Could not complete scan — try another image or brief.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Scan & Upgrade My Branding →";
  }
});

function syncPowerWorkbenchInputs(tokens) {
  if (!tokens) return;
  if (tokens.pageBg) document.getElementById("pwPageBg").value = sanitizeHex(tokens.pageBg, "#0f172a");
  if (tokens.cardFront) document.getElementById("pwCardFront").value = sanitizeHex(tokens.cardFront, "#ffffff");
  if (tokens.cardBack) document.getElementById("pwCardBack").value = sanitizeHex(tokens.cardBack, "#111827");
  if (tokens.accent) document.getElementById("pwAccent").value = sanitizeHex(tokens.accent, "#0064e5");
  if (tokens.fontPair) document.getElementById("pwFontPair").value = tokens.fontPair;
}

function applyBrandMatchPayload(result) {
  const d = getDisplayData();
  const nextProfile = { ...d };
  if (result.profile) {
    if (result.profile.name) nextProfile.name = clampText(result.profile.name, CHARACTER_LIMITS.name);
    if (result.profile.role) nextProfile.role = clampText(result.profile.role, CHARACTER_LIMITS.role);
    if (result.profile.brokerage) {
      nextProfile.brokerage = clampText(result.profile.brokerage, CHARACTER_LIMITS.brokerage).toUpperCase();
    }
    if (result.profile.phone) nextProfile.phone = clampText(result.profile.phone, CHARACTER_LIMITS.phone);
    if (result.profile.email) nextProfile.email = clampText(result.profile.email, CHARACTER_LIMITS.email);
    if (result.profile.location) nextProfile.location = clampText(result.profile.location, CHARACTER_LIMITS.location);
    if (result.profile.website) {
      const existing = normalizeLinksArray(nextProfile);
      const url = normalizeUrl(result.profile.website);
      if (url) {
        nextProfile.links = [{ id: "lnk_ai", label: result.profile.ctaLabel || "Visit Official Website", url }, ...existing.slice(0, 4)];
      }
    }
  }
  activeCardData = nextProfile;
  if (result.buttonStyle && BUTTON_STYLES.some((b) => b.key === result.buttonStyle)) {
    activeButtonStyle = result.buttonStyle;
  }
  if (result.tokens) {
    activeCustomTokens = {
      pageBg: sanitizeHex(result.tokens.pageBg, "#0f172a"),
      cardFront: sanitizeHex(result.tokens.cardFront, "#ffffff"),
      cardBack: sanitizeHex(result.tokens.cardBack, "#111827"),
      accent: sanitizeHex(result.tokens.accent, "#38bdf8"),
      fontPair: result.tokens.fontPair || "modern",
    };
    syncPowerWorkbenchInputs(activeCustomTokens);
  }
  renderCard();
  showToast("Gemini Brand-Match applied!");
}

// ============================================================================
// Guided Self-Serve Order Flow & Honest Account Ownership Split
// ============================================================================
function updateOrderPreviewSummary() {
  const rawName = document.getElementById("ordName").value || getDisplayData().name;
  const slug = pascalFromName(rawName) || "YourName";
  const upgrade = document.getElementById("ordUpgrade").value;
  const customDomWrap = document.getElementById("ordCustomDomainWrap");
  customDomWrap.hidden = upgrade !== "custom_domain";

  const rawDom =
    upgrade === "custom_domain"
      ? (document.getElementById("ordCustomDomain").value || "YourCompany.page")
          .trim()
          .replace(/^https?:\/\//i, "")
          .replace(/\/+$/, "")
      : "dbcard.page";

  document.getElementById("ordUrlPreview").textContent = `https://${rawDom}/${slug}`;

  const themeLabel =
    Object.values(INDUSTRIES)
      .flatMap((i) => i.themes)
      .find((t) => t.key === activeThemeKey)?.label || activeThemeKey;
  const btnLabel = BUTTON_STYLES.find((b) => b.key === activeButtonStyle)?.label || "Gallery Crisp";
  document.getElementById("ordLoadoutSummary").textContent = `Skin: ${
    activeCustomTokens ? "Custom Brand Tokens" : themeLabel
  } • Layout: ${activeLayout.toUpperCase()} • Buttons: ${btnLabel}`;
}

function openOrderFlowDialog(prefillDeckKey = "starter_9") {
  const d = getDisplayData();
  document.getElementById("ordName").value = d.name || "";
  if ([...document.getElementById("ordDeck").options].some((o) => o.value === prefillDeckKey)) {
    document.getElementById("ordDeck").value = prefillDeckKey;
  }
  document.getElementById("ordProofApproved").checked = false;
  updateOrderPreviewSummary();
  orderDialog.showModal();
}

document.querySelectorAll('input[name="ordAccountType"]').forEach((radio) => {
  radio.addEventListener("change", (e) => {
    const isCompany = e.target.value === "company";
    const lbl = document.getElementById("ordLoginEmailLabel");
    const inp = document.getElementById("ordLoginEmail");
    if (isCompany) {
      lbl.textContent = "Company Seat Email (Employer-Controlled)";
      inp.placeholder = "rep@company.com";
    } else {
      lbl.textContent = "Personal Account Email (Follows You Across Jobs)";
      inp.placeholder = "you@gmail.com";
    }
  });
});

["ordName", "ordUpgrade", "ordCustomDomain"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateOrderPreviewSummary);
  document.getElementById(id).addEventListener("change", updateOrderPreviewSummary);
});

document.getElementById("orderForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const url = document.getElementById("ordUrlPreview").textContent;
  orderDialog.close();
  showToast(`Proof locked for ${url} — ready for Square/Stripe checkout!`);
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

let adminSlugManuallyEdited = false;
document.getElementById("admSlug").addEventListener("input", () => {
  adminSlugManuallyEdited = Boolean(document.getElementById("admSlug").value.trim());
});
document.getElementById("admName").addEventListener("input", (e) => {
  if (!adminEditingSlug && !adminSlugManuallyEdited) {
    document.getElementById("admSlug").value = pascalFromName(e.target.value);
  }
});

let adminPendingPhoto = "";
let adminExistingLinks = null;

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
    listEl.innerHTML = `<p style="color:#9ca3af;font-size:13px;margin:0">Add your Firebase keys to <code>site/firebase-config.js</code> to load and publish live client cards.</p>`;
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
    const displaySlug = canonicalDisplaySlug(c, c.slug);
    const dom = c.domain || "dbcard.page";
    const row = document.createElement("div");
    row.className = "admin-row";
    row.innerHTML = `
      <div>
        <div class="admin-row-title">${c.name} <span style="color:#7dd3fc;font-weight:500">${dom}/${displaySlug}</span></div>
        <div class="admin-row-sub">${c.brokerage || ""} • ${c.accountType === "company" ? "Company Seat" : "Personal"}: ${c.ownerEmail} • ${c.theme} (${c.buttonStyle || "clean"})</div>
      </div>
      <div class="admin-row-actions">
        <a class="action-chip" href="/${displaySlug}" target="_blank" rel="noopener">Open ↗</a>
        <button class="action-chip" type="button" data-adm-edit="${c.slug}">Edit</button>
        <button class="action-chip action-chip--danger" type="button" data-adm-del="${c.slug}">Delete</button>
      </div>
    `;
    row.querySelector("[data-adm-edit]").addEventListener("click", () => {
      adminEditingSlug = c.slug;
      adminSlugManuallyEdited = true;
      adminPendingPhoto = c.photoDataUrl || "";
      adminExistingLinks = Array.isArray(c.links) ? c.links : null;
      document.getElementById("adminFormTitle").textContent = `Editing /${displaySlug}`;
      document.getElementById("admSlug").value = displaySlug;
      document.getElementById("admSlug").disabled = true;
      document.getElementById("admAccountType").value = c.accountType || "personal";
      document.getElementById("admOwnerEmail").value = c.ownerEmail || "";
      document.getElementById("admDomain").value = c.domain || "dbcard.page";
      document.getElementById("admIndustry").value = c.industry || "realtors";
      populateAdminThemes(c.industry || "realtors");
      document.getElementById("admTheme").value = c.theme || "minimalist";
      document.getElementById("admLayout").value = c.layout || "hero";
      document.getElementById("admButtonStyle").value = c.buttonStyle || "clean";
      document.getElementById("admFx").value = c.fxKey || "none";
      document.getElementById("admName").value = c.name || "";
      document.getElementById("admRole").value = c.role || "";
      document.getElementById("admBrokerage").value = c.brokerage || "";
      document.getElementById("admPhone").value = c.phone || "";
      document.getElementById("admEmail").value = c.email || "";
      document.getElementById("admLocation").value = c.location || "";
      document.getElementById("admLegal").value = c.legal || "";
      const firstLink = normalizeLinksArray(c)[0];
      document.getElementById("admCtaLabel").value = firstLink?.label || c.ctaLabel || "";
      document.getElementById("admWebsite").value = firstLink?.url || c.website || "";
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    row.querySelector("[data-adm-del]").addEventListener("click", async () => {
      if (!window.confirm(`Delete ${dom}/${displaySlug}?`)) return;
      await fb.deleteDoc(fb.doc(fb.db, "cards", c.slug));
      showToast(`Deleted /${displaySlug}`);
      loadAdminCardList();
    });
    listEl.appendChild(row);
  });
}

document.getElementById("adminNewResetBtn").addEventListener("click", () => {
  adminEditingSlug = null;
  adminSlugManuallyEdited = false;
  adminPendingPhoto = "";
  adminExistingLinks = null;
  document.getElementById("adminFormTitle").textContent = "Create New Client Card";
  document.getElementById("adminCardForm").reset();
  document.getElementById("admDomain").value = "dbcard.page";
  document.getElementById("admSlug").disabled = false;
  populateAdminThemes("realtors");
});

document.getElementById("adminCardForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!fb) {
    showToast("Paste your Firebase config in site/firebase-config.js first");
    return;
  }
  const rawSlugInput = document.getElementById("admSlug").value || document.getElementById("admName").value;
  const slug = adminEditingSlug || normalizeSlug(rawSlugInput);
  if (!/^[a-z0-9]{3,64}$/.test(slug)) {
    showToast("Card URL must be 3–64 letters or numbers (e.g. JacksonHolloway)");
    return;
  }
  const primaryLabel = clampText(document.getElementById("admCtaLabel").value, CHARACTER_LIMITS.linkLabel);
  const primaryUrl = normalizeUrl(document.getElementById("admWebsite").value);
  let links = adminExistingLinks ? [...adminExistingLinks] : [];
  if (primaryUrl) {
    const first = { id: "lnk_1", label: primaryLabel || "Visit Website", url: primaryUrl };
    links = links.length > 0 ? [first, ...links.slice(1)] : [first];
  }

  const now = new Date().toISOString();
  const payload = {
    slug,
    accountType: document.getElementById("admAccountType").value,
    domain: (document.getElementById("admDomain").value || "dbcard.page").trim().toLowerCase(),
    ownerEmail: document.getElementById("admOwnerEmail").value.trim().toLowerCase(),
    industry: document.getElementById("admIndustry").value,
    theme: document.getElementById("admTheme").value,
    layout: document.getElementById("admLayout").value,
    stageOrder: "thumb",
    buttonStyle: document.getElementById("admButtonStyle").value,
    fxKey: document.getElementById("admFx").value,
    name: clampText(document.getElementById("admName").value, CHARACTER_LIMITS.name),
    role: clampText(document.getElementById("admRole").value, CHARACTER_LIMITS.role),
    brokerage: clampText(document.getElementById("admBrokerage").value, CHARACTER_LIMITS.brokerage).toUpperCase(),
    phone: clampText(document.getElementById("admPhone").value, CHARACTER_LIMITS.phone),
    email: clampText(document.getElementById("admEmail").value, CHARACTER_LIMITS.email),
    location: clampText(document.getElementById("admLocation").value, CHARACTER_LIMITS.location),
    legal: clampText(document.getElementById("admLegal").value, CHARACTER_LIMITS.legal),
    ctaLabel: primaryLabel,
    website: primaryUrl,
    links,
    photoDataUrl: adminPendingPhoto || "",
    updatedAt: now,
  };
  if (!adminEditingSlug) {
    payload.createdAt = now;
  }

  try {
    await fb.setDoc(fb.doc(fb.db, "cards", slug), payload, { merge: true });
    const displaySlug = canonicalDisplaySlug(payload, rawSlugInput);
    showToast(`Published ${payload.domain}/${displaySlug}!`);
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
        activeStageOrder = activeCardData.stageOrder || "thumb";
        activeButtonStyle = activeCardData.buttonStyle || "clean";
        activeFxKey = activeCardData.fxKey || "none";
        activeCustomTokens = activeCardData.customTokens || null;

        const displaySlug = canonicalDisplaySlug(activeCardData, segments[0]);
        const targetPath = `/${displaySlug}${routeWantsEdit ? "/edit" : ""}`;
        if (window.location.pathname !== targetPath) {
          window.history.replaceState({}, document.title, targetPath);
          segments[0] = displaySlug;
        }
        renderCard();
        if (routeWantsEdit) {
          triggerOwnerLogin();
        }
        return;
      }
      showToast(`Card /${routeSlug} not found — showing studio preview`);
    } else {
      showToast("Connect Firebase in site/firebase-config.js to load live cards");
    }
    renderCard();
    if (routeWantsEdit) triggerOwnerLogin();
    return;
  }

  renderThemePills();
  renderCard();
}

boot();

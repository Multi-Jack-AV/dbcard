import { INDUSTRIES, THEMES, MINI_CARD_PALETTES } from "./themes.js";
import { renderQrSvg } from "./qr.js";
import { FIREBASE_CONFIG, isFirebaseConfigured, isAdminEmail } from "./firebase-config.js";

const DRAFT_KEY = "dbcard_mvp_signup_draft";
const LAST_SLUG_KEY = "dbcard_last_slug";
const MAGIC_EMAIL_KEY = "dbcard_magic_email";
const RESERVED_SLUGS = new Set(["create", "style", "admin", "signin", "login", "edit", "catalog", "api"]);

// Local collision fallback only used when Firebase is offline/unconfigured
const DEMO_TAKEN_SLUGS = new Set(["johnsmith"]);
const STOP_WORDS = new Set(["llc", "inc", "corp", "co", "ltd", "pllc", "pc", "the", "and", "of", "at", "for", "group"]);

let fb = null;
let fbInitPromise = null;
let currentUser = null;
let pendingEditSlug = "";
const slugAvailabilityCache = new Map(); // lookupSlug -> { exists: boolean, ownerEmail: string, data: object | null }
let slugCheckTimer = null;

const SEEDED_PUBLIC_CARDS = {
  jacksonholloway: {
    slug: "jacksonholloway",
    displaySlug: "JacksonHolloway",
    name: "Jackson Holloway",
    role: "Founder • A/V & Smart Home",
    businessName: "MULTI-JACK A/V & TECH",
    phone: "(737) 431-9983",
    email: "jackson@multi-jack.tech",
    website: "https://multijack.tech",
    smsGreeting: "Hey Jackson, great meeting you! Reaching out about a project.",
    legal: "Insured • Code-Compliant • Precision Leveled",
    industry: "general",
    theme: "gen_multijack",
    layout: "corner",
    cardOrientation: "landscape",
    links: [
      { label: "Request a Free Install Quote", url: "https://multijack.tech/#quote" },
      { label: "Clean TV & Hi-Fi Portfolio", url: "https://multijack.tech" },
      { label: "Book an On-Site Walkthrough", url: "#walkthrough" },
      { label: "Commercial LED & Pro Audio", url: "#commercial" },
      { label: "Instagram — @multijack.atx", url: "#instagram" },
      { label: "Client Reviews (5.0 ★)", url: "#reviews" },
    ],
  },
};

const signupCard = document.getElementById("signupCard");
const styleCard = document.getElementById("styleCard");
const signInCard = document.getElementById("signInCard");
const readyCard = document.getElementById("readyCard");
const publicCardSection = document.getElementById("publicCardSection");

const fullNameIn = document.getElementById("fullName");
const customSlugIn = document.getElementById("customSlug");
const slugPreviewText = document.getElementById("slugPreviewText");
const slugEditWrap = document.getElementById("slugEditWrap");
const toggleSlugEditBtn = document.getElementById("toggleSlugEditBtn");
const slugConflictBox = document.getElementById("slugConflictBox");
const slugConflictMsg = document.getElementById("slugConflictMsg");
const slugSuggestionsEl = document.getElementById("slugSuggestions");

const jobTitleIn = document.getElementById("jobTitle");
const businessNameIn = document.getElementById("businessName");
const phoneIn = document.getElementById("phone");
const accountEmailIn = document.getElementById("accountEmail");
const useDifferentDisplayEmailIn = document.getElementById("useDifferentDisplayEmail");
const publicEmailField = document.getElementById("publicEmailField");
const publicEmailIn = document.getElementById("publicEmail");
const websiteIn = document.getElementById("website");

let slugManuallyEdited = false;

function pascalFromName(raw) {
  const base = (raw || "").split(",")[0].trim();
  const tokens = base.match(/[A-Za-z0-9]+/g) || [];
  return tokens
    .map((w) => {
      if (w.length > 1 && w === w.toUpperCase()) {
        return w[0].toUpperCase() + w.slice(1).toLowerCase();
      }
      return w[0].toUpperCase() + w.slice(1);
    })
    .join("");
}

function sanitizeSlugTyping(raw) {
  return (raw || "")
    .trim()
    .replace(/^@+/, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+/, "");
}

function cleanDisplaySlug(raw) {
  return sanitizeSlugTyping(raw).replace(/^[.-]+|[.-]+$/g, "");
}

function normalizeLookupSlug(raw) {
  return cleanDisplaySlug(raw).toLowerCase();
}

function alnumCount(raw) {
  return ((raw || "").match(/[A-Za-z0-9]/g) || []).length;
}

function isSlugOwnedByCurrentUser(ownerEmailLower) {
  if (!currentUser?.email) return false;
  const userEmail = currentUser.email.trim().toLowerCase();
  return isAdminEmail(userEmail) || (Boolean(ownerEmailLower) && ownerEmailLower === userEmail);
}

function isSlugTaken(lookupSlug) {
  if (!lookupSlug) return false;
  if (slugAvailabilityCache.has(lookupSlug)) {
    const entry = slugAvailabilityCache.get(lookupSlug);
    if (!entry.exists) return false;
    return !isSlugOwnedByCurrentUser(entry.ownerEmail);
  }
  if (!isFirebaseConfigured()) {
    return DEMO_TAKEN_SLUGS.has(lookupSlug);
  }
  return false;
}

async function checkSlugAvailabilityLive(lookupSlug, { force = false } = {}) {
  if (!lookupSlug || alnumCount(lookupSlug) < 3 || RESERVED_SLUGS.has(lookupSlug)) return false;
  if (!force && slugAvailabilityCache.has(lookupSlug)) {
    return isSlugTaken(lookupSlug);
  }
  const client = await ensureFirebase();
  if (!client) return isSlugTaken(lookupSlug);

  try {
    const snap = await client.getDoc(client.doc(client.db, "cards", lookupSlug));
    const data = snap.exists() ? snap.data() : null;
    slugAvailabilityCache.set(lookupSlug, {
      exists: snap.exists(),
      ownerEmail: String(data?.ownerEmail || "").trim().toLowerCase(),
      data,
    });
  } catch (err) {
    console.warn("Slug availability check failed:", err);
  }

  const activeLookup = normalizeLookupSlug(currentDisplaySlug());
  if (activeLookup === lookupSlug || !slugConflictBox.hidden) {
    renderSlugConflictState(currentDisplaySlug());
  }
  return isSlugTaken(lookupSlug);
}

function capitalizeToken(w) {
  if (!w) return "";
  if (w.length > 1 && w === w.toUpperCase()) {
    return w[0].toUpperCase() + w.slice(1).toLowerCase();
  }
  return w[0].toUpperCase() + w.slice(1);
}

function extractKeywordTokens(raw) {
  const words = (raw || "").match(/[A-Za-z0-9]+/g) || [];
  return words
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w.toLowerCase()))
    .map(capitalizeToken);
}

function buildSmartSlugSuggestions() {
  const baseName = (fullNameIn.value || "").split(",")[0].trim();
  const nameTokens = (baseName.match(/[A-Za-z0-9]+/g) || []).map(capitalizeToken);
  const basePascal = nameTokens.join("") || cleanDisplaySlug(customSlugIn.value) || "YourName";

  const phoneDigits = (phoneIn.value || "").replace(/\D/g, "");
  const areaCode =
    phoneDigits.length === 11 && phoneDigits.startsWith("1")
      ? phoneDigits.slice(1, 4)
      : phoneDigits.length >= 3
        ? phoneDigits.slice(0, 3)
        : "";

  const bizTokens = extractKeywordTokens(businessNameIn.value);
  const roleTokens = extractKeywordTokens(jobTitleIn.value);

  const candidates = [];

  if (areaCode) {
    candidates.push(`${basePascal}${areaCode}`);
  }

  if (bizTokens.length > 0) {
    const primaryBiz = bizTokens[bizTokens.length - 1];
    const firstBiz = bizTokens[0];
    if (`${basePascal}${primaryBiz}`.length <= 28) {
      candidates.push(`${basePascal}${primaryBiz}`);
    }
    if (firstBiz && firstBiz !== primaryBiz && `${basePascal}_${firstBiz}`.length <= 28) {
      candidates.push(`${basePascal}_${firstBiz}`);
    }
  } else if (roleTokens.length > 0) {
    const primaryRole = roleTokens[roleTokens.length - 1];
    if (`${basePascal}${primaryRole}`.length <= 28) {
      candidates.push(`${basePascal}${primaryRole}`);
    }
  }

  if (nameTokens.length >= 2) {
    candidates.push(nameTokens.join("_"));
    candidates.push(nameTokens.join("-"));
    candidates.push(nameTokens.join("."));
  } else {
    candidates.push(`${basePascal}_Card`);
    candidates.push(`${basePascal}-ATX`);
  }

  const seen = new Set();
  const available = [];
  for (const cand of candidates) {
    const cleaned = cleanDisplaySlug(cand);
    const lookup = normalizeLookupSlug(cleaned);
    if (alnumCount(cleaned) < 3) continue;
    if (seen.has(lookup) || RESERVED_SLUGS.has(lookup) || isSlugTaken(lookup)) continue;
    seen.add(lookup);
    available.push(cleaned);
    if (available.length >= 4) break;
  }
  return available;
}

function normalizeWebsite(raw) {
  const v = (raw || "").trim();
  if (!v) return "";
  if (/^(javascript|data|vbscript):/i.test(v)) return "";
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${v}`;
}

function extractUsPhoneDigits(raw) {
  let digits = (raw || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  } else if (!digits.startsWith("1") && digits.length > 10) {
    digits = digits.slice(0, 10);
  } else if (digits.startsWith("1") && digits.length > 11) {
    digits = digits.slice(1, 11);
  }
  return digits;
}

function formatUsPhoneDigits(digits, { allowTrailingSeparators = false } = {}) {
  if (!digits) return "";
  if (digits.length < 3) {
    return `(${digits}`;
  }
  if (digits.length === 3) {
    return allowTrailingSeparators ? `(${digits}) ` : `(${digits}`;
  }
  if (digits.length < 6) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  }
  if (digits.length === 6) {
    return allowTrailingSeparators
      ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-`
      : `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}`;
  }
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}

function cursorPosForDigitCount(formatted, digitCount, { includeTrailingSep = false } = {}) {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      seen++;
      if (seen === digitCount) {
        let pos = i + 1;
        if (includeTrailingSep) {
          while (pos < formatted.length && !/\d/.test(formatted[pos])) {
            pos++;
          }
        }
        return pos;
      }
    }
  }
  return formatted.length;
}

function formatUsPhoneIf10Digits(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("+") && !trimmed.startsWith("+1")) {
    return trimmed;
  }
  const digits =
    trimmed.startsWith("+1") && trimmed.replace(/\D/g, "").length >= 2
      ? trimmed.replace(/\D/g, "").slice(1, 11)
      : extractUsPhoneDigits(trimmed);
  if (!digits) return "";
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
  }
  return formatUsPhoneDigits(digits, { allowTrailingSeparators: false });
}

function currentDisplaySlug({ whileTyping = false } = {}) {
  const manual = whileTyping
    ? sanitizeSlugTyping(customSlugIn.value)
    : cleanDisplaySlug(customSlugIn.value);
  if (slugManuallyEdited && manual) return manual;
  return pascalFromName(fullNameIn.value);
}

function renderSlugConflictState(display) {
  const lookup = normalizeLookupSlug(display);
  const railBox = document.getElementById("railUrlBox");
  const taken = Boolean(lookup) && isSlugTaken(lookup);
  const reserved = Boolean(lookup) && RESERVED_SLUGS.has(lookup);

  if (railBox) {
    railBox.classList.toggle("is-taken", taken || reserved);
    railBox.classList.toggle("is-live", Boolean(display) && !taken && !reserved);
  }

  if (!taken && !reserved) {
    slugConflictBox.hidden = true;
    slugSuggestionsEl.innerHTML = "";
    return;
  }

  slugConflictMsg.textContent = reserved
    ? `dbcard.page/${display} is a reserved page — pick an available link:`
    : `dbcard.page/${display} is already taken — tap an available link or edit yours:`;

  const suggestions = buildSmartSlugSuggestions();
  slugSuggestionsEl.innerHTML = "";
  suggestions.forEach((sug) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "slug-chip";
    btn.innerHTML = `<span class="slug-chip-prefix">/</span>${sug}`;
    btn.addEventListener("click", () => {
      slugManuallyEdited = true;
      customSlugIn.value = sug;
      clearError(fullNameIn, "errName");
      clearError(customSlugIn, "errName");
      updateSlugPreview();
    });
    slugSuggestionsEl.appendChild(btn);
  });

  slugConflictBox.hidden = false;
}

function updateSlugPreview({ whileTyping = false } = {}) {
  const display = currentDisplaySlug({ whileTyping });
  if (!slugManuallyEdited) {
    customSlugIn.value = display;
  }
  const urlText = `dbcard.page/${display || "YourName"}`;
  slugPreviewText.textContent = urlText;
  const railSlug = document.getElementById("railSlugText");
  if (railSlug) railSlug.textContent = urlText;
  renderSlugConflictState(display);

  const lookup = normalizeLookupSlug(display);
  clearTimeout(slugCheckTimer);
  if (lookup && alnumCount(display) >= 3 && !RESERVED_SLUGS.has(lookup)) {
    slugCheckTimer = setTimeout(() => {
      checkSlugAvailabilityLive(lookup);
    }, 220);
  }
}

fullNameIn.addEventListener("input", () => {
  clearError(fullNameIn, "errName");
  updateSlugPreview();
});

toggleSlugEditBtn.addEventListener("click", () => {
  const isOpening = slugEditWrap.hidden;
  slugEditWrap.hidden = !isOpening;
  toggleSlugEditBtn.textContent = isOpening ? "Done" : "Edit";
  if (isOpening) {
    customSlugIn.focus();
    customSlugIn.select();
  } else {
    customSlugIn.value = cleanDisplaySlug(customSlugIn.value) || pascalFromName(fullNameIn.value);
    slugManuallyEdited = Boolean(cleanDisplaySlug(customSlugIn.value)) &&
      cleanDisplaySlug(customSlugIn.value) !== pascalFromName(fullNameIn.value);
    updateSlugPreview();
  }
});

customSlugIn.addEventListener("input", () => {
  const typed = sanitizeSlugTyping(customSlugIn.value);
  if (customSlugIn.value !== typed) {
    customSlugIn.value = typed;
  }
  slugManuallyEdited = Boolean(typed);
  clearError(fullNameIn, "errName");
  updateSlugPreview({ whileTyping: true });
});

customSlugIn.addEventListener("blur", () => {
  if (!slugManuallyEdited) return;
  const cleaned = cleanDisplaySlug(customSlugIn.value);
  customSlugIn.value = cleaned;
  slugManuallyEdited = Boolean(cleaned);
  updateSlugPreview();
});

let prevPhoneDigits = extractUsPhoneDigits(phoneIn.value);

phoneIn.addEventListener("input", (e) => {
  clearError(phoneIn, "errPhone");
  const raw = phoneIn.value;
  const trimmed = raw.trim();

  // Preserve non-US international numbers starting with + (except +1 autofill/entry with digits)
  if (trimmed.startsWith("+") && !(trimmed.startsWith("+1") && raw.replace(/\D/g, "").length >= 2)) {
    const cleanedIntl = "+" + raw.slice(raw.indexOf("+") + 1).replace(/[^\d\s()-]/g, "");
    if (raw !== cleanedIntl) {
      phoneIn.value = cleanedIntl;
    }
    prevPhoneDigits = cleanedIntl.replace(/\D/g, "");
    if (!slugConflictBox.hidden) {
      renderSlugConflictState(currentDisplaySlug());
    }
    return;
  }

  const inputType = (e && e.inputType) || "";
  const isDeleting = inputType.startsWith("delete");
  const selStart = phoneIn.selectionStart ?? raw.length;

  const hasPlusOnePrefix = trimmed.startsWith("+1") && raw.replace(/\D/g, "").length >= 2;
  let allRawDigits = raw.replace(/\D/g, "");
  let digitsBefore = raw.slice(0, selStart).replace(/\D/g, "").length;

  if (hasPlusOnePrefix || (allRawDigits.length >= 11 && allRawDigits.startsWith("1"))) {
    allRawDigits = allRawDigits.slice(1, 11);
    digitsBefore = Math.max(0, digitsBefore - 1);
  } else if (!allRawDigits.startsWith("1") && allRawDigits.length > 10) {
    allRawDigits = allRawDigits.slice(0, 10);
    digitsBefore = Math.min(digitsBefore, 10);
  }

  // If Backspace or Delete landed on auto-inserted "(", ") ", or "-", remove the adjacent digit too
  if (isDeleting && allRawDigits === prevPhoneDigits && allRawDigits.length > 0) {
    if (inputType === "deleteContentForward" && digitsBefore < allRawDigits.length) {
      allRawDigits = allRawDigits.slice(0, digitsBefore) + allRawDigits.slice(digitsBefore + 1);
    } else if (digitsBefore > 0) {
      allRawDigits = allRawDigits.slice(0, digitsBefore - 1) + allRawDigits.slice(digitsBefore);
      digitsBefore -= 1;
    }
  }

  const formatted = formatUsPhoneDigits(allRawDigits, {
    allowTrailingSeparators: !isDeleting,
  });

  prevPhoneDigits = allRawDigits;

  if (phoneIn.value !== formatted) {
    phoneIn.value = formatted;
    const nextCursor = cursorPosForDigitCount(formatted, digitsBefore, {
      includeTrailingSep: !isDeleting,
    });
    try {
      phoneIn.setSelectionRange(nextCursor, nextCursor);
    } catch {
      // selection unsupported
    }
  }

  if (!slugConflictBox.hidden) {
    renderSlugConflictState(currentDisplaySlug());
  }
});

// Re-compute smart suggestions live if user fills in Business Name or Job Title while a slug is taken
[businessNameIn, jobTitleIn].forEach((el) => {
  el.addEventListener("input", () => {
    if (!slugConflictBox.hidden) {
      renderSlugConflictState(currentDisplaySlug());
    }
  });
});

phoneIn.addEventListener("focus", () => {
  prevPhoneDigits = extractUsPhoneDigits(phoneIn.value);
});

phoneIn.addEventListener("blur", () => {
  phoneIn.value = formatUsPhoneIf10Digits(phoneIn.value);
  prevPhoneDigits = extractUsPhoneDigits(phoneIn.value);
});
accountEmailIn.addEventListener("input", () => clearError(accountEmailIn, "errEmail"));
publicEmailIn.addEventListener("input", () => clearError(publicEmailIn, "errPublicEmail"));

let publicEmailAnimTimer = null;
function clearPublicEmailAnim() {
  if (publicEmailAnimTimer) {
    clearTimeout(publicEmailAnimTimer);
    publicEmailAnimTimer = null;
  }
  publicEmailField.style.height = "";
  publicEmailField.style.marginTop = "";
  publicEmailField.style.opacity = "";
  publicEmailField.style.overflow = "";
  publicEmailField.style.transition = "";
}

useDifferentDisplayEmailIn.addEventListener("change", () => {
  clearPublicEmailAnim();
  if (useDifferentDisplayEmailIn.checked) {
    publicEmailField.hidden = false;
    const targetH = publicEmailField.offsetHeight;
    publicEmailField.style.overflow = "hidden";
    publicEmailField.style.height = "0px";
    publicEmailField.style.marginTop = "-14px";
    publicEmailField.style.opacity = "0";
    void publicEmailField.offsetHeight;

    publicEmailField.style.transition = `height 1000ms cubic-bezier(0.4, 0, 0.2, 1), margin-top 1000ms cubic-bezier(0.4, 0, 0.2, 1), opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)`;
    publicEmailField.style.height = `${targetH}px`;
    publicEmailField.style.marginTop = "0px";
    publicEmailField.style.opacity = "1";

    publicEmailIn.focus({ preventScroll: true });
    publicEmailAnimTimer = setTimeout(() => {
      clearPublicEmailAnim();
    }, 1060);
  } else {
    clearError(publicEmailIn, "errPublicEmail");
    const startH = publicEmailField.offsetHeight;
    publicEmailField.style.overflow = "hidden";
    publicEmailField.style.height = `${startH}px`;
    publicEmailField.style.marginTop = "0px";
    publicEmailField.style.opacity = "1";
    void publicEmailField.offsetHeight;

    publicEmailField.style.transition = `height 1000ms cubic-bezier(0.4, 0, 0.2, 1), margin-top 1000ms cubic-bezier(0.4, 0, 0.2, 1), opacity 1000ms cubic-bezier(0.4, 0, 0.2, 1)`;
    publicEmailField.style.height = "0px";
    publicEmailField.style.marginTop = "-14px";
    publicEmailField.style.opacity = "0";

    publicEmailAnimTimer = setTimeout(() => {
      publicEmailField.hidden = true;
      clearPublicEmailAnim();
    }, 1040);
  }
});

// Progressive "+ Add Link" slots:
// - Starts with 2 side-by-side "+ Add Link" buttons
// - Opening both 1 & 2 smoothly glides & fades in a 3rd "+ Add Link" on the left
// - Filling in the 3rd smoothly fades in a 4th "+ Add Link" on the right (and continues up to MAX_EXTRA_LINKS)
// - Spawned button fade-in: 1.6s; window/box expand & retract: 1.0s (SPT between ~0.45s and 1.6s)
const MAX_EXTRA_LINKS = 10;
const FADE_ANIM_MS = 1600;
const EXPAND_ANIM_MS = 1000;
const LINK_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";
const FADE_TRANSITION = `${FADE_ANIM_MS}ms ${LINK_EASE}`;
const EXPAND_TRANSITION = `${EXPAND_ANIM_MS}ms ${LINK_EASE}`;

const extraLinksGrid = document.getElementById("extraLinksGrid");
const cellAnimTimers = new WeakMap();
let gridAnimTimer = null;
let sixthLinkJokeAccepted = false;

function clearGridAnim() {
  if (gridAnimTimer) {
    clearTimeout(gridAnimTimer);
    gridAnimTimer = null;
  }
  extraLinksGrid.querySelectorAll('[data-removing="true"]').forEach((el) => {
    clearCellAnim(el);
    el.remove();
  });
  extraLinksGrid.style.height = "";
  extraLinksGrid.style.transition = "";
  extraLinksGrid.style.position = "";
  getExtraCells().forEach((c) => {
    c.style.position = "";
    c.style.zIndex = "";
    c.style.transform = "";
    c.style.transition = "";
  });
}

function clearCellAnim(el) {
  const t = cellAnimTimers.get(el);
  if (t) {
    clearTimeout(t);
    cellAnimTimers.delete(el);
  }
}

function resetInlineMotionStyles(el) {
  el.style.position = "";
  el.style.top = "";
  el.style.left = "";
  el.style.right = "";
  el.style.width = "";
  el.style.height = "";
  el.style.marginTop = "";
  el.style.overflow = "";
  el.style.opacity = "";
  el.style.transform = "";
  el.style.transition = "";
  el.style.pointerEvents = "";
  el.style.zIndex = "";
}

function getExtraCells() {
  return Array.from(extraLinksGrid.querySelectorAll('.extra-link-cell:not([data-removing="true"])'));
}

function isTwoColumnGrid() {
  return window.matchMedia("(min-width: 700px)").matches;
}

function rowTopMarginPx() {
  return isTwoColumnGrid() ? 18 : 16;
}

function isCellOpen(cell) {
  return cell.dataset.open === "true";
}

function isCellFilled(cell) {
  const label = cell.querySelector(".extra-label-input")?.value.trim() || "";
  const url = cell.querySelector(".extra-url-input")?.value.trim() || "";
  return label.length > 0 || url.length > 0;
}

function animateSpawnCell(cell, slotIndex) {
  clearCellAnim(cell);
  const startsNewRow = isTwoColumnGrid() ? slotIndex >= 2 && slotIndex % 2 === 0 : slotIndex >= 1;

  if (startsNewRow) {
    const targetH = cell.offsetHeight || 58;
    const targetMargin = `${rowTopMarginPx()}px`;
    cell.style.overflow = "hidden";
    cell.style.height = "0px";
    cell.style.marginTop = "0px";
    cell.style.opacity = "0";
    cell.style.transform = "translateY(4px)";
    void cell.offsetHeight;

    cell.style.transition = [
      `height ${EXPAND_TRANSITION}`,
      `margin-top ${EXPAND_TRANSITION}`,
      `opacity ${FADE_TRANSITION}`,
      `transform ${EXPAND_TRANSITION}`,
    ].join(", ");
    cell.style.height = `${targetH}px`;
    cell.style.marginTop = targetMargin;
    cell.style.opacity = "1";
    cell.style.transform = "translateY(0)";

    cellAnimTimers.set(
      cell,
      setTimeout(() => resetInlineMotionStyles(cell), FADE_ANIM_MS + 80),
    );
  } else {
    cell.style.opacity = "0";
    cell.style.transform = "translateY(4px)";
    void cell.offsetHeight;

    cell.style.transition = `opacity ${FADE_TRANSITION}, transform ${EXPAND_TRANSITION}`;
    cell.style.opacity = "1";
    cell.style.transform = "translateY(0)";

    cellAnimTimers.set(
      cell,
      setTimeout(() => resetInlineMotionStyles(cell), FADE_ANIM_MS + 80),
    );
  }
}

function animateOpenEditor(cell, openBtn, editor) {
  const startH = Math.round(cell.getBoundingClientRect().height) || 58;
  clearCellAnim(cell);
  resetInlineMotionStyles(cell);
  resetInlineMotionStyles(openBtn);
  resetInlineMotionStyles(editor);

  openBtn.hidden = false;
  editor.hidden = false;

  // Measure target height of editor alone while openBtn is temporarily out of flow
  openBtn.style.position = "absolute";
  openBtn.style.top = "0";
  openBtn.style.left = "0";
  openBtn.style.right = "0";
  openBtn.style.pointerEvents = "none";
  const endH = editor.offsetHeight;

  cell.style.position = "relative";
  cell.style.height = `${startH}px`;
  cell.style.overflow = "hidden";
  openBtn.style.opacity = "1";
  editor.style.opacity = "0";
  void cell.offsetHeight;

  cell.style.transition = `height ${EXPAND_TRANSITION}`;
  cell.style.height = `${endH}px`;
  openBtn.style.transition = `opacity ${EXPAND_TRANSITION}`;
  openBtn.style.opacity = "0";
  editor.style.transition = `opacity ${EXPAND_TRANSITION}`;
  editor.style.opacity = "1";

  cellAnimTimers.set(
    cell,
    setTimeout(() => {
      openBtn.hidden = true;
      resetInlineMotionStyles(cell);
      resetInlineMotionStyles(openBtn);
      resetInlineMotionStyles(editor);
    }, EXPAND_ANIM_MS + 80),
  );
}

function animateCollapseToButton(cell, openBtn, editor) {
  const startH = Math.round(cell.getBoundingClientRect().height) || editor.offsetHeight || 204;
  clearCellAnim(cell);
  resetInlineMotionStyles(cell);
  resetInlineMotionStyles(openBtn);
  resetInlineMotionStyles(editor);

  openBtn.hidden = false;
  editor.hidden = false;

  // Pin outgoing editor out of flow so openBtn measures cleanly at top
  editor.style.position = "absolute";
  editor.style.top = "0";
  editor.style.left = "0";
  editor.style.right = "0";
  editor.style.pointerEvents = "none";
  const endH = openBtn.offsetHeight || 58;

  cell.style.position = "relative";
  cell.style.height = `${startH}px`;
  cell.style.overflow = "hidden";
  editor.style.opacity = "1";
  openBtn.style.opacity = "0";
  void cell.offsetHeight;

  cell.style.transition = `height ${EXPAND_TRANSITION}`;
  cell.style.height = `${endH}px`;
  editor.style.transition = `opacity ${EXPAND_TRANSITION}`;
  editor.style.opacity = "0";
  openBtn.style.transition = `opacity ${EXPAND_TRANSITION}`;
  openBtn.style.opacity = "1";

  cellAnimTimers.set(
    cell,
    setTimeout(() => {
      editor.hidden = true;
      resetInlineMotionStyles(cell);
      resetInlineMotionStyles(openBtn);
      resetInlineMotionStyles(editor);
    }, EXPAND_ANIM_MS + 80),
  );
}

function animateRemoveCell(cell, slotIndex, totalAfter) {
  clearCellAnim(cell);
  cell.dataset.removing = "true";
  cell.dataset.open = "false";
  cell.style.pointerEvents = "none";

  const collapsesOwnRow = isTwoColumnGrid()
    ? slotIndex >= 2 && slotIndex === totalAfter && slotIndex % 2 === 0
    : slotIndex >= 1;

  const startH = Math.round(cell.getBoundingClientRect().height);
  cell.style.height = `${startH}px`;
  cell.style.overflow = "hidden";
  void cell.offsetHeight;

  if (collapsesOwnRow) {
    cell.style.transition = [
      `opacity ${EXPAND_TRANSITION}`,
      `height ${EXPAND_TRANSITION}`,
      `margin-top ${EXPAND_TRANSITION}`,
    ].join(", ");
    cell.style.opacity = "0";
    cell.style.height = "0px";
    cell.style.marginTop = "0px";
  } else {
    cell.style.transition = `opacity ${EXPAND_TRANSITION}`;
    cell.style.opacity = "0";
  }

  cellAnimTimers.set(
    cell,
    setTimeout(() => {
      cell.remove();
    }, EXPAND_ANIM_MS + 80),
  );
}

function animateRemoveAndReflow(cellToRemove) {
  clearGridAnim();
  // Remove any already-exiting nodes first so coordinates are clean
  extraLinksGrid.querySelectorAll('[data-removing="true"]').forEach((el) => {
    clearCellAnim(el);
    el.remove();
  });

  const cells = getExtraCells();
  const idx = cells.indexOf(cellToRemove);
  if (idx === -1) return;

  // Snap any mid-flight inline styles on surviving cells before measuring FIRST rects
  cells.forEach((c) => {
    if (c === cellToRemove) return;
    clearCellAnim(c);
    const btn = c.querySelector(".add-link-btn");
    const ed = c.querySelector(".extra-link-editor");
    resetInlineMotionStyles(c);
    resetInlineMotionStyles(btn);
    resetInlineMotionStyles(ed);
    if (isCellOpen(c)) {
      btn.hidden = true;
      ed.hidden = false;
    } else {
      btn.hidden = false;
      ed.hidden = true;
    }
  });

  // 1. FIRST: measure current grid & cell boxes
  const gridRectBefore = extraLinksGrid.getBoundingClientRect();
  const removedRect = cellToRemove.getBoundingClientRect();
  const firstRects = new Map();
  cells.forEach((c) => {
    if (c !== cellToRemove) {
      firstRects.set(c, c.getBoundingClientRect());
    }
  });

  // Separate open cells vs any unopened trailing "+ Add Link" button
  let trailingClosed = null;
  let workingOpen = cells.slice();
  if (workingOpen.length > 0 && !isCellOpen(workingOpen[workingOpen.length - 1])) {
    trailingClosed = workingOpen.pop();
  }

  // Bubble the removed slot down its own column on 2-col layout so the box underneath glides straight up
  const openIdx = workingOpen.indexOf(cellToRemove);
  if (openIdx !== -1) {
    if (isTwoColumnGrid()) {
      let hole = openIdx;
      while (hole + 2 < workingOpen.length) {
        workingOpen[hole] = workingOpen[hole + 2];
        hole += 2;
      }
      workingOpen.splice(hole, 1);
    } else {
      workingOpen.splice(openIdx, 1);
    }
  }

  // Pin cellToRemove out of grid flow at its exact starting coordinates to dissolve in place
  clearCellAnim(cellToRemove);
  resetInlineMotionStyles(cellToRemove);
  cellToRemove.dataset.removing = "true";
  cellToRemove.dataset.open = "false";
  extraLinksGrid.style.position = "relative";

  const pinOutOfFlow = (el, rect) => {
    el.dataset.removing = "true";
    el.dataset.open = "false";
    el.style.position = "absolute";
    el.style.top = `${Math.round(rect.top - gridRectBefore.top)}px`;
    el.style.left = `${Math.round(rect.left - gridRectBefore.left)}px`;
    el.style.width = `${Math.round(rect.width)}px`;
    el.style.height = `${Math.round(rect.height)}px`;
    el.style.marginTop = "0px";
    el.style.pointerEvents = "none";
    el.style.zIndex = "0";
    el.style.opacity = "1";
  };

  pinOutOfFlow(cellToRemove, removedRect);

  let newlySpawnedBtn = null;
  let retiredTrailing = null;
  let survivingCells = [];

  if (workingOpen.length === 1) {
    // Removing the first of 2 open slots while a 3rd "+ Add Link" button sat underneath:
    // On 2-column layout, slide that 3rd "+ Add Link" straight vertically up into slot 0!
    const closedSlot = trailingClosed || createExtraLinkCell();
    if (!trailingClosed) {
      newlySpawnedBtn = closedSlot;
    }
    if (isTwoColumnGrid() && openIdx === 0) {
      extraLinksGrid.appendChild(closedSlot);
      extraLinksGrid.appendChild(workingOpen[0]);
      survivingCells = trailingClosed ? [closedSlot, workingOpen[0]] : [workingOpen[0]];
    } else {
      extraLinksGrid.appendChild(workingOpen[0]);
      extraLinksGrid.appendChild(closedSlot);
      survivingCells = trailingClosed ? [workingOpen[0], closedSlot] : [workingOpen[0]];
    }
  } else {
    // Reorder surviving open cells in the DOM
    workingOpen.forEach((c) => extraLinksGrid.appendChild(c));

    // Decide whether a trailing unopened "+ Add Link" button is earned after removal
    const shouldHaveTrailing =
      workingOpen.length < MAX_EXTRA_LINKS &&
      (workingOpen.length === 2 ||
        (workingOpen.length >= 3 && isCellFilled(workingOpen[workingOpen.length - 1])));

    if (shouldHaveTrailing) {
      if (trailingClosed) {
        extraLinksGrid.appendChild(trailingClosed);
        survivingCells = [...workingOpen, trailingClosed];
      } else {
        newlySpawnedBtn = createExtraLinkCell();
        extraLinksGrid.appendChild(newlySpawnedBtn);
        survivingCells = [...workingOpen];
      }
    } else {
      if (trailingClosed) {
        retiredTrailing = trailingClosed;
        pinOutOfFlow(retiredTrailing, firstRects.get(retiredTrailing));
      }
      survivingCells = [...workingOpen];
    }
  }

  // Keep pinned exiting nodes at the very end of the grid so :nth-child / + rules on surviving cells never shift
  extraLinksGrid.appendChild(cellToRemove);
  if (retiredTrailing) {
    extraLinksGrid.appendChild(retiredTrailing);
  }

  // 2. LAST: measure target grid height & new cell boxes before locking grid height
  const newGridHeight = extraLinksGrid.offsetHeight;
  const lastRects = new Map();
  survivingCells.forEach((c) => {
    lastRects.set(c, c.getBoundingClientRect());
  });

  // 3. INVERT: place surviving cells back at their FIRST coordinates with transition: none
  extraLinksGrid.style.height = `${Math.round(gridRectBefore.height)}px`;

  const movedCells = [];
  survivingCells.forEach((c) => {
    const first = firstRects.get(c);
    const last = lastRects.get(c);
    const dx = Math.round(first.left - last.left);
    const dy = Math.round(first.top - last.top);
    if (dx !== 0 || dy !== 0) {
      c.style.position = "relative";
      c.style.zIndex = "2";
      c.style.transform = `translate(${dx}px, ${dy}px)`;
      movedCells.push(c);
    }
  });

  if (newlySpawnedBtn) {
    newlySpawnedBtn.style.opacity = "0";
    newlySpawnedBtn.style.transform = "translateY(4px)";
  }

  void extraLinksGrid.offsetHeight;

  // 4. PLAY: glide surviving cells, grid height, and outgoing fade over 1.0s
  extraLinksGrid.style.transition = `height ${EXPAND_TRANSITION}`;
  extraLinksGrid.style.height = `${newGridHeight}px`;

  cellToRemove.style.transition = `opacity ${EXPAND_TRANSITION}`;
  cellToRemove.style.opacity = "0";

  if (retiredTrailing) {
    retiredTrailing.style.transition = `opacity ${EXPAND_TRANSITION}`;
    retiredTrailing.style.opacity = "0";
  }

  movedCells.forEach((c) => {
    c.style.transition = `transform ${EXPAND_TRANSITION}`;
    c.style.transform = "translate(0px, 0px)";
  });

  if (newlySpawnedBtn) {
    newlySpawnedBtn.style.transition = `opacity ${FADE_TRANSITION}, transform ${EXPAND_TRANSITION}`;
    newlySpawnedBtn.style.opacity = "1";
    newlySpawnedBtn.style.transform = "translateY(0)";
    cellAnimTimers.set(
      newlySpawnedBtn,
      setTimeout(() => resetInlineMotionStyles(newlySpawnedBtn), FADE_ANIM_MS + 80),
    );
  }

  gridAnimTimer = setTimeout(() => {
    gridAnimTimer = null;
    cellToRemove.remove();
    if (retiredTrailing) retiredTrailing.remove();
    extraLinksGrid.style.height = "";
    extraLinksGrid.style.transition = "";
    extraLinksGrid.style.position = "";
    movedCells.forEach((c) => resetInlineMotionStyles(c));
  }, EXPAND_ANIM_MS + 60);
}

function createExtraLinkCell() {
  const cell = document.createElement("div");
  cell.className = "extra-link-cell";
  cell.dataset.open = "false";
  cell.innerHTML = `
    <button type="button" class="add-link-btn">
      <span class="plus-badge" aria-hidden="true">+</span>
      <span>Add Link</span>
    </button>
    <div class="extra-link-editor" hidden>
      <div class="extra-link-head">
        <span>Add Link</span>
        <button type="button" class="link-btn remove-link-btn">Remove</button>
      </div>
      <input
        type="text"
        class="extra-label-input"
        maxlength="36"
        placeholder="Button title"
      />
      <input
        type="text"
        class="extra-url-input"
        inputmode="url"
        maxlength="160"
        placeholder="Link address"
      />
    </div>
  `;
  wireExtraLinkCell(cell);
  return cell;
}

function wireExtraLinkCell(cell) {
  if (!cell.dataset.open) {
    cell.dataset.open = "false";
  }
  const head = cell.querySelector(".extra-link-head");
  const openBtn = cell.querySelector(".add-link-btn");
  const editor = cell.querySelector(".extra-link-editor");
  const removeBtn = cell.querySelector(".remove-link-btn");
  const labelIn = cell.querySelector(".extra-label-input");
  const urlIn = cell.querySelector(".extra-url-input");

  const restoreEditorFields = () => {
    const existingJoke = editor.querySelector(".sixth-link-joke");
    if (existingJoke) existingJoke.remove();
    head.hidden = false;
    labelIn.hidden = false;
    urlIn.hidden = false;
  };

  openBtn.addEventListener("click", () => {
    clearGridAnim();
    restoreEditorFields();

    const slotIndex = getExtraCells().indexOf(cell);
    const shouldPromptSixthJoke = slotIndex === 5 && !sixthLinkJokeAccepted;

    if (shouldPromptSixthJoke) {
      cell.dataset.open = "true";
      head.hidden = true;
      labelIn.hidden = true;
      urlIn.hidden = true;

      const jokeWrap = document.createElement("div");
      jokeWrap.className = "sixth-link-joke";
      jokeWrap.innerHTML = `
        <p class="sixth-link-prompt">Really?</p>
        <div class="sixth-link-actions">
          <button type="button" class="joke-btn joke-btn--yes">Yes</button>
          <button type="button" class="joke-btn joke-btn--no">No</button>
        </div>
      `;
      editor.appendChild(jokeWrap);

      const promptEl = jokeWrap.querySelector(".sixth-link-prompt");
      const actionsEl = jokeWrap.querySelector(".sixth-link-actions");
      const yesBtn = jokeWrap.querySelector(".joke-btn--yes");
      const noBtn = jokeWrap.querySelector(".joke-btn--no");

      yesBtn.addEventListener("click", () => {
        sixthLinkJokeAccepted = true;
        clearCellAnim(cell);
        openBtn.hidden = true;
        resetInlineMotionStyles(cell);
        resetInlineMotionStyles(openBtn);
        resetInlineMotionStyles(editor);

        yesBtn.disabled = true;
        noBtn.disabled = true;
        actionsEl.hidden = true;
        promptEl.textContent = "Cool.";

        cellAnimTimers.set(
          cell,
          setTimeout(() => {
            const startH = Math.round(cell.getBoundingClientRect().height) || editor.offsetHeight;
            restoreEditorFields();
            const endH = editor.offsetHeight;

            cell.style.height = `${startH}px`;
            cell.style.overflow = "hidden";
            editor.style.opacity = "0";
            void cell.offsetHeight;

            cell.style.transition = `height 480ms ${LINK_EASE}`;
            cell.style.height = `${endH}px`;
            editor.style.transition = `opacity 480ms ${LINK_EASE}`;
            editor.style.opacity = "1";

            cellAnimTimers.set(
              cell,
              setTimeout(() => {
                resetInlineMotionStyles(cell);
                resetInlineMotionStyles(editor);
                labelIn.focus({ preventScroll: true });
              }, 520),
            );
          }, 900),
        );
      });

      noBtn.addEventListener("click", () => {
        clearGridAnim();
        cell.dataset.open = "false";
        animateCollapseToButton(cell, openBtn, editor);
        reconcileExtraLinkSlots();
        setTimeout(() => {
          if (!isCellOpen(cell)) {
            restoreEditorFields();
          }
        }, EXPAND_ANIM_MS + 100);
      });

      animateOpenEditor(cell, openBtn, editor);
      reconcileExtraLinkSlots();
      return;
    }

    cell.dataset.open = "true";
    animateOpenEditor(cell, openBtn, editor);
    reconcileExtraLinkSlots();
    labelIn.focus({ preventScroll: true });
  });

  removeBtn.addEventListener("click", () => {
    const cells = getExtraCells();
    const openCells = cells.filter(isCellOpen);
    const isLastOpenSlot = openCells[openCells.length - 1] === cell;

    labelIn.value = "";
    urlIn.value = "";

    // If removing the last open slot, smoothly morph it back into "+ Add Link" in place over 1.0s
    if (isLastOpenSlot) {
      clearGridAnim();
      cell.dataset.open = "false";
      animateCollapseToButton(cell, openBtn, editor);
      reconcileExtraLinkSlots();
    } else {
      // Removing an earlier open slot while another slot sits after/underneath it:
      // dissolve this slot in place and smoothly glide the slot underneath straight up over 1.0s
      animateRemoveAndReflow(cell);
    }
  });

  const onFieldInput = () => reconcileExtraLinkSlots();
  labelIn.addEventListener("input", onFieldInput);
  urlIn.addEventListener("input", onFieldInput);
}

function isTrailingSlotEarned(cells, idx) {
  if (idx < 2) return true;
  for (let i = 0; i < idx; i++) {
    if (!isCellOpen(cells[i])) return false;
  }
  if (idx === 2) return true; // 3rd slot spawns as soon as first 2 are open
  return isCellFilled(cells[idx - 1]); // 4th+ spawns once preceding slot is filled in
}

function reconcileExtraLinkSlots() {
  let cells = getExtraCells();

  while (cells.length < 2) {
    const cell = createExtraLinkCell();
    extraLinksGrid.appendChild(cell);
    cells.push(cell);
  }

  // Smoothly fade out any unopened trailing buttons beyond the initial 2 that are no longer earned
  while (
    cells.length > 2 &&
    !isCellOpen(cells[cells.length - 1]) &&
    !isTrailingSlotEarned(cells, cells.length - 1)
  ) {
    const trailing = cells.pop();
    animateRemoveCell(trailing, cells.length, cells.length);
  }

  // Spawn next "+ Add Link" button if earned
  if (cells.length < MAX_EXTRA_LINKS && isTrailingSlotEarned(cells, cells.length)) {
    // If a trailing button is mid-fade-out right here, clear it before mounting the new one
    extraLinksGrid.querySelectorAll('[data-removing="true"]').forEach((el) => {
      clearCellAnim(el);
      el.remove();
    });
    const slotIndex = cells.length;
    const nextCell = createExtraLinkCell();
    extraLinksGrid.appendChild(nextCell);
    animateSpawnCell(nextCell, slotIndex);
  }
}

getExtraCells().forEach(wireExtraLinkCell);
reconcileExtraLinkSlots();

function setError(inputEl, errId, message) {
  inputEl.classList.add("has-error");
  const el = document.getElementById(errId);
  el.textContent = message;
  el.hidden = false;
}

function clearError(inputEl, errId) {
  inputEl.classList.remove("has-error");
  const el = document.getElementById(errId);
  el.textContent = "";
  el.hidden = true;
}

document.getElementById("signupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  let valid = true;

  const name = fullNameIn.value.trim();
  if (slugManuallyEdited) {
    customSlugIn.value = cleanDisplaySlug(customSlugIn.value);
  }
  const displaySlug = currentDisplaySlug();
  const lookupSlug = normalizeLookupSlug(displaySlug);

  if (lookupSlug && alnumCount(displaySlug) >= 3 && !RESERVED_SLUGS.has(lookupSlug) && isFirebaseConfigured()) {
    await checkSlugAvailabilityLive(lookupSlug, { force: true });
  }

  if (!name || alnumCount(displaySlug) < 3) {
    setError(fullNameIn, "errName", "Enter your full name (at least 3 letters).");
    valid = false;
  } else if (RESERVED_SLUGS.has(lookupSlug)) {
    renderSlugConflictState(displaySlug);
    setError(fullNameIn, "errName", `"/${displaySlug}" is reserved — pick an available link above.`);
    valid = false;
  } else if (isSlugTaken(lookupSlug)) {
    renderSlugConflictState(displaySlug);
    if (slugEditWrap.hidden) {
      slugEditWrap.hidden = false;
      toggleSlugEditBtn.textContent = "Done";
    }
    setError(fullNameIn, "errName", `"dbcard.page/${displaySlug}" is already taken — tap a suggestion or customize your link.`);
    valid = false;
  } else {
    clearError(fullNameIn, "errName");
  }

  const phone = formatUsPhoneIf10Digits(phoneIn.value);
  const phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 7) {
    setError(phoneIn, "errPhone", "Enter a valid phone number.");
    valid = false;
  } else {
    phoneIn.value = phone;
    clearError(phoneIn, "errPhone");
  }

  const ownerEmail = accountEmailIn.value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ownerEmail)) {
    setError(accountEmailIn, "errEmail", "Enter a valid email address.");
    valid = false;
  } else {
    clearError(accountEmailIn, "errEmail");
  }

  let displayEmail = ownerEmail;
  if (useDifferentDisplayEmailIn.checked) {
    const candidateDisplay = publicEmailIn.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidateDisplay)) {
      setError(publicEmailIn, "errPublicEmail", "Enter a valid display email address.");
      valid = false;
    } else {
      clearError(publicEmailIn, "errPublicEmail");
      displayEmail = candidateDisplay;
    }
  } else {
    clearError(publicEmailIn, "errPublicEmail");
  }

  if (!valid) return;

  const cardEmail = displayEmail;
  const mainWebsite = normalizeWebsite(websiteIn.value);
  const extraLinks = getExtraCells()
    .map((cell) => {
      if (!isCellOpen(cell)) return null;
      const label = cell.querySelector(".extra-label-input")?.value.trim() || "";
      const url = normalizeWebsite(cell.querySelector(".extra-url-input")?.value || "");
      if (!url) return null;
      return { label: label || "Link", url };
    })
    .filter(Boolean);

  const links = [
    ...(mainWebsite ? [{ label: "Website", url: mainWebsite }] : []),
    ...extraLinks,
  ];

  const existingDraft = loadSavedDraft();

  const payload = {
    ...(existingDraft || {}),
    slug: lookupSlug,
    displaySlug,
    name,
    role: jobTitleIn.value.trim(),
    businessName: businessNameIn.value.trim(),
    phone,
    ownerEmail,
    email: cardEmail,
    useDifferentDisplayEmail: useDifferentDisplayEmailIn.checked,
    samePublicEmail: !useDifferentDisplayEmailIn.checked,
    website: mainWebsite,
    extraLinks,
    links,
    savedAt: new Date().toISOString(),
  };

  saveDraft(payload);
  openStyleStep({ pushRoute: true, autoDetectSector: !existingDraft?.theme });
});

// ============================================================================
// Draft Persistence & Route Navigation (/Create <-> /Style <-> Summary)
// ============================================================================
function loadSavedDraft() {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveDraft(payload) {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // storage disabled or quota full
  }
}

function hydrateCreateFormFromDraft() {
  const draft = loadSavedDraft();
  if (!draft || !draft.name) return;

  fullNameIn.value = draft.name || "";
  jobTitleIn.value = draft.role || "";
  businessNameIn.value = draft.businessName || "";
  phoneIn.value = formatUsPhoneIf10Digits(draft.phone || "");
  prevPhoneDigits = extractUsPhoneDigits(phoneIn.value);
  accountEmailIn.value = draft.ownerEmail || "";
  websiteIn.value = draft.website ? draft.website.replace(/^https?:\/\//i, "") : "";

  const useDifferentEmail =
    draft.useDifferentDisplayEmail === true ||
    (draft.samePublicEmail === false && Boolean(draft.email) && draft.email !== draft.ownerEmail);
  useDifferentDisplayEmailIn.checked = useDifferentEmail;
  publicEmailField.hidden = !useDifferentEmail;
  if (useDifferentEmail && draft.email) {
    publicEmailIn.value = draft.email;
  }

  const autoPascal = pascalFromName(fullNameIn.value);
  if (draft.displaySlug && draft.displaySlug !== autoPascal) {
    slugManuallyEdited = true;
    customSlugIn.value = draft.displaySlug;
  } else {
    slugManuallyEdited = false;
    customSlugIn.value = autoPascal;
  }

  if (Array.isArray(draft.extraLinks) && draft.extraLinks.length > 0) {
    while (getExtraCells().length < Math.max(2, draft.extraLinks.length)) {
      extraLinksGrid.appendChild(createExtraLinkCell());
    }
    const cells = getExtraCells();
    draft.extraLinks.forEach((item, i) => {
      const cell = cells[i];
      if (!cell) return;
      cell.dataset.open = "true";
      cell.querySelector(".add-link-btn").hidden = true;
      cell.querySelector(".extra-link-editor").hidden = false;
      cell.querySelector(".extra-label-input").value = item.label || "";
      cell.querySelector(".extra-url-input").value = (item.url || "").replace(/^https?:\/\//i, "");
    });
    reconcileExtraLinkSlots();
  }

  updateSlugPreview();
}

// ============================================================================
// /Style Step — 4-Door Workspace (Template, Upload Card, AI Brand-Match, Pro Designer)
// ============================================================================
const dbcViewport = document.getElementById("dbcViewport");
const card3d = document.getElementById("card3d");
const cardScene = document.getElementById("cardScene");
const flipFrontBtn = document.getElementById("flipFrontBtn");
const flipBackBtn = document.getElementById("flipBackBtn");
const styleThemeGrid = document.getElementById("styleThemeGrid");
const photoUploadSection = document.getElementById("photoUploadSection");
const photoDropzone = document.getElementById("photoDropzone");
const stylePhotoInput = document.getElementById("stylePhotoInput");
const photoThumbPreview = document.getElementById("photoThumbPreview");
const photoFramingControls = document.getElementById("photoFramingControls");
const removePhotoBtn = document.getElementById("removePhotoBtn");
const photoZoomRange = document.getElementById("photoZoomRange");
const photoPosYRange = document.getElementById("photoPosYRange");

const customCardDropzone = document.getElementById("customCardDropzone");
const scanCardCameraInput = document.getElementById("scanCardCameraInput");
const customCardInput = document.getElementById("customCardInput");
const customCardThumb = document.getElementById("customCardThumb");
const removeCustomCardBtn = document.getElementById("removeCustomCardBtn");
const customCardToolsSection = document.getElementById("customCardToolsSection");
const toggleScanTrimBtn = document.getElementById("toggleScanTrimBtn");
const toggleScanEnhanceBtn = document.getElementById("toggleScanEnhanceBtn");
const rotateCustomCardBtn = document.getElementById("rotateCustomCardBtn");
const customCardZoomRange = document.getElementById("customCardZoomRange");

const aiSourceUrlIn = document.getElementById("aiSourceUrl");
const aiMediaStack = document.getElementById("aiMediaStack");
const aiMediaCountNote = document.getElementById("aiMediaCountNote");
const aiMatchStatus = document.getElementById("aiMatchStatus");
const designerCarriedFiles = document.getElementById("designerCarriedFiles");

const designerRefUrlIn = document.getElementById("designerRefUrl");
const designerBriefIn = document.getElementById("designerBriefInput");
const saveStyleContinueBtn = document.getElementById("saveStyleContinueBtn");

const CARD_ICON_SVG = `
  <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="2" y="5" width="20" height="14" rx="2.5" />
    <line x1="2" y1="10" x2="22" y2="10" />
  </svg>
`;

const UPLOAD_ICON_SVG = `
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
`;

const HERO_PORTRAIT_SVG = `
  <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <circle cx="32" cy="24" r="11" />
    <path d="M13 54c3-11 11-16 19-16s16 5 19 16" />
  </svg>
  <span>Upload Photo</span>
`;

let rawCustomCardSourceUrl = ""; // Session-level clean source image for lossless re-crop/rotate/enhance

let styleState = {
  door: "template", // "template" | "upload" | "ai" | "designer"
  industry: "realtors",
  theme: "minimalist",
  layout: "hero",
  layoutManuallyChosen: false,
  photoDataUrl: "",
  photoZoom: 100,
  photoPosY: 22,
  customCardDataUrl: "",
  customCardFit: "cover", // "cover" | "contain"
  cardOrientation: "landscape", // "landscape" | "portrait" (used in Door 2)
  customCardZoom: 100,
  scanAutoTrim: true,
  scanEnhance: true,
  scanRotation: 0, // 0 | 90 | 180 | 270
  isScannedPaper: false,
  aiSourceUrl: "",
  aiMediaItems: [], // Array of up to 3 { name, dataUrl }
  designerRefUrl: "",
  designerBrief: "",
};

function detectSectorFromText(roleText = "", bizText = "") {
  const combined = `${roleText} ${bizText}`.toLowerCase();
  if (/(realtor|realty|real estate|broker|estate|leasing|property|homes\b)/.test(combined)) {
    return "realtors";
  }
  if (/(auto|motor|car|truck|dealer|ford|chevy|toyota|honda|hyundai|bmw|mercedes|porsche|lexus|audi|fleet)/.test(combined)) {
    return "auto";
  }
  if (/(build|architect|construct|remodel|interior|electric|hvac|plumb|roof|solar|pool|carpenter|contractor|gc\b)/.test(combined)) {
    return "builders";
  }
  if (/(a\/v|av\b|tech|multi-jack|software|ai\b|cyber|audio|sound|dj\b|media|video|digital)/.test(combined)) {
    return "electric";
  }
  if (/(salon|spa|wellness|coffee|cafe|wine|hotel|chef|restaurant|hospitality|event|floral|bridal|boutique)/.test(combined)) {
    return "editorial";
  }
  if (/(founder|owner|partner|ceo|director|studio|advisor|attorney|consult)/.test(combined)) {
    return "general";
  }
  return "realtors";
}

// Automatically finds the closest curated theme palette from an uploaded/scanned card's surface & accent RGB
function matchClosestThemeFromImage(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = 32;
      c.height = 32;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, 32, 32);
      const data = ctx.getImageData(0, 0, 32, 32).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let count = 0;
      let accRSum = 0;
      let accGSum = 0;
      let accBSum = 0;
      let accWeightSum = 0;

      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 40) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        rSum += r;
        gSum += g;
        bSum += b;
        count++;

        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        if (sat > 0.22 && maxC > 45) {
          const w = sat * sat;
          accRSum += r * w;
          accGSum += g * w;
          accBSum += b * w;
          accWeightSum += w;
        }
      }
      if (!count) {
        resolve("minimalist");
        return;
      }
      const rAvg = rSum / count;
      const gAvg = gSum / count;
      const bAvg = bSum / count;
      const hasAccent = accWeightSum > 0.4;
      const accR = hasAccent ? accRSum / accWeightSum : rAvg;
      const accG = hasAccent ? accGSum / accWeightSum : gAvg;
      const accB = hasAccent ? accBSum / accWeightSum : bAvg;

      const parseHex = (h) => {
        const clean = h.replace("#", "");
        const n = parseInt(clean, 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      };

      let bestKey = "minimalist";
      let bestDist = Infinity;
      for (const [key, pal] of Object.entries(MINI_CARD_PALETTES)) {
        const [cr, cg, cb] = parseHex(pal.cardBg);
        const bgDist = (rAvg - cr) ** 2 + (gAvg - cg) ** 2 + (bAvg - cb) ** 2;
        let totalDist = bgDist;
        if (hasAccent && pal.accent) {
          const [ar, ag, ab] = parseHex(pal.accent);
          const accentDist = (accR - ar) ** 2 + (accG - ag) ** 2 + (accB - ab) ** 2;
          totalDist = bgDist * 0.72 + accentDist * 0.28;
        }
        if (totalDist < bestDist) {
          bestDist = totalDist;
          bestKey = key;
        }
      }
      resolve(bestKey);
    };
    img.onerror = () => resolve("minimalist");
    img.src = dataUrl;
  });
}

function hydrateStyleStateFromDraft({ autoDetectSector = false } = {}) {
  const draft = loadSavedDraft();
  if (draft?.door && ["template", "upload", "ai", "designer"].includes(draft.door)) {
    styleState.door = draft.door;
  }
  if (draft?.theme && THEMES[draft.theme]) {
    styleState.theme = draft.theme;
    styleState.industry = draft.industry && INDUSTRIES[draft.industry] ? draft.industry : THEMES[draft.theme].industry;
    styleState.layout = draft.layout || INDUSTRIES[styleState.industry].defaultLayout;
    styleState.layoutManuallyChosen = Boolean(draft.layout);
  } else if (autoDetectSector && draft) {
    const guessed = detectSectorFromText(draft.role, draft.businessName);
    styleState.industry = guessed;
    styleState.theme = INDUSTRIES[guessed].themes[0].key;
    styleState.layout = INDUSTRIES[guessed].defaultLayout;
    styleState.layoutManuallyChosen = false;
  }

  if (draft?.photoDataUrl) {
    styleState.photoDataUrl = draft.photoDataUrl;
    styleState.photoZoom = Number(draft.photoZoom) || 100;
    styleState.photoPosY = Number.isFinite(Number(draft.photoPosY)) ? Number(draft.photoPosY) : 22;
  }
  if (draft?.customCardDataUrl) {
    styleState.customCardDataUrl = draft.customCardDataUrl;
    styleState.customCardFit = draft.customCardFit === "contain" ? "contain" : "cover";
    styleState.cardOrientation = draft.cardOrientation === "portrait" ? "portrait" : "landscape";
    styleState.customCardZoom = Number(draft.customCardZoom) || 100;
    styleState.scanAutoTrim = draft.scanAutoTrim !== false;
    styleState.scanEnhance = draft.scanEnhance !== false;
    styleState.isScannedPaper = Boolean(draft.isScannedPaper);
    if (!rawCustomCardSourceUrl) {
      rawCustomCardSourceUrl = draft.customCardDataUrl;
    }
  } else if (draft?.cardOrientation) {
    styleState.cardOrientation = draft.cardOrientation === "portrait" ? "portrait" : "landscape";
  }
  styleState.aiSourceUrl = draft?.aiSourceUrl || (draft?.website ? draft.website.replace(/^https?:\/\//i, "") : "");
  if (Array.isArray(draft?.aiMediaItems)) {
    styleState.aiMediaItems = draft.aiMediaItems.slice(0, 3);
  } else if (draft?.aiMediaDataUrl) {
    styleState.aiMediaItems = [{ name: "Reference media 1", dataUrl: draft.aiMediaDataUrl }];
  } else {
    styleState.aiMediaItems = [];
  }
  styleState.designerRefUrl = draft?.designerRefUrl || styleState.aiSourceUrl || "";
  styleState.designerBrief = draft?.designerBrief || "";

  aiSourceUrlIn.value = styleState.aiSourceUrl;
  designerRefUrlIn.value = styleState.designerRefUrl;
  designerBriefIn.value = styleState.designerBrief;
}

function persistStyleIntoDraft() {
  const draft = loadSavedDraft() || {};
  const updated = {
    ...draft,
    door: styleState.door,
    industry: styleState.industry,
    theme: styleState.theme,
    layout: styleState.layout,
    photoDataUrl: styleState.photoDataUrl || "",
    photoZoom: styleState.photoZoom,
    photoPosY: styleState.photoPosY,
    customCardDataUrl: styleState.customCardDataUrl || "",
    customCardFit: styleState.customCardFit,
    cardOrientation: styleState.cardOrientation,
    customCardZoom: styleState.customCardZoom,
    scanAutoTrim: styleState.scanAutoTrim,
    scanEnhance: styleState.scanEnhance,
    isScannedPaper: styleState.isScannedPaper,
    aiSourceUrl: aiSourceUrlIn.value.trim(),
    aiMediaItems: styleState.aiMediaItems.slice(0, 3),
    designerRefUrl: designerRefUrlIn.value.trim(),
    designerBrief: designerBriefIn.value.trim(),
    savedAt: new Date().toISOString(),
  };
  saveDraft(updated);
  return updated;
}

function getInitials(nameStr) {
  const parts = (nameStr || "").replace(/,.*$/, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "DB";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function posYLabel(val) {
  const n = Number(val);
  if (n < 18) return "Top";
  if (n < 38) return "Upper-Center";
  if (n < 62) return "Center";
  if (n < 82) return "Lower-Center";
  return "Bottom";
}

function setCardFlipped(flipped) {
  card3d.classList.toggle("is-flipped", flipped);
  flipFrontBtn.classList.toggle("is-active", !flipped);
  flipBackBtn.classList.toggle("is-active", flipped);
}

cardScene.addEventListener("click", () => setCardFlipped(!card3d.classList.contains("is-flipped")));
cardScene.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    setCardFlipped(!card3d.classList.contains("is-flipped"));
  }
});
document.getElementById("flipHintBtn").addEventListener("click", () => setCardFlipped(!card3d.classList.contains("is-flipped")));
flipFrontBtn.addEventListener("click", () => setCardFlipped(false));
flipBackBtn.addEventListener("click", () => setCardFlipped(true));

function renderActiveDoorTabs() {
  document.querySelectorAll("[data-style-door]").forEach((btn) => {
    btn.setAttribute("aria-selected", String(btn.dataset.styleDoor === styleState.door));
  });

  document.getElementById("doorPanelTemplate").hidden = styleState.door !== "template";
  document.getElementById("doorPanelUpload").hidden = styleState.door !== "upload";
  document.getElementById("doorPanelAi").hidden = styleState.door !== "ai";
  document.getElementById("doorPanelDesigner").hidden = styleState.door !== "designer";

  saveStyleContinueBtn.textContent =
    styleState.door === "designer" ? "Request Pro Designer & Continue →" : "Continue →";

  const uploadedCount = styleState.aiMediaItems.filter((m) => m && m.dataUrl).length;
  if (styleState.door === "designer" && uploadedCount > 0) {
    designerCarriedFiles.textContent = `✓ ${uploadedCount} uploaded brand reference ${uploadedCount === 1 ? "file" : "files"} attached for your designer.`;
    designerCarriedFiles.hidden = false;
  } else {
    designerCarriedFiles.hidden = true;
  }
}

document.querySelectorAll("[data-style-door]").forEach((btn) => {
  btn.addEventListener("click", () => {
    styleState.door = btn.dataset.styleDoor;
    setCardFlipped(false);
    persistStyleIntoDraft();
    renderActiveDoorTabs();
    renderStylePreview();
  });
});

function renderSectorTabs() {
  document.querySelectorAll("[data-style-sector]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.styleSector === styleState.industry));
  });
}

function renderTemplateSwatches() {
  const sector = INDUSTRIES[styleState.industry] || INDUSTRIES.realtors;
  styleThemeGrid.innerHTML = "";

  sector.themes.forEach((t) => {
    const pal = MINI_CARD_PALETTES[t.key] || {
      cardBg: "#ffffff",
      accent: t.swatch || "#0ea5e9",
      ink: "#0f172a",
    };
    const isSelected = t.key === styleState.theme;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "template-tile";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(isSelected));
    btn.innerHTML = `
      <span class="mini-card-art" style="background:${pal.cardBg}">
        <span class="mini-card-accent" style="background:${pal.accent}"></span>
        <span class="mini-card-check" aria-hidden="true">✓</span>
        <span class="mini-card-line-lg" style="background:${pal.ink}"></span>
        <span class="mini-card-line-sm" style="background:${pal.ink}"></span>
      </span>
      <span class="template-tile-label">${t.label}</span>
    `;
    btn.addEventListener("click", () => {
      styleState.theme = t.key;
      setCardFlipped(false);
      persistStyleIntoDraft();
      renderTemplateSwatches();
      renderStylePreview();
    });
    styleThemeGrid.appendChild(btn);
  });
}

function renderLayoutCardsAndPhotoPanel() {
  document.querySelectorAll("[data-style-layout]").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.styleLayout === styleState.layout));
  });

  const usesPhoto = styleState.layout === "hero" || styleState.layout === "corner";
  photoUploadSection.hidden = !usesPhoto;

  const hasPhoto = Boolean(styleState.photoDataUrl);
  removePhotoBtn.hidden = !hasPhoto;
  photoFramingControls.hidden = !hasPhoto;

  const dropTitle = document.getElementById("photoDropTitle");
  const dropSub = document.getElementById("photoDropSub");
  const triggerBtn = document.getElementById("triggerPhotoUploadBtn");

  if (hasPhoto) {
    photoThumbPreview.innerHTML = `<img src="${styleState.photoDataUrl}" alt="" />`;
    dropTitle.textContent = "Headshot added";
    dropSub.textContent = "Adjust zoom or vertical framing below if needed";
    triggerBtn.textContent = "Replace Photo";
  } else {
    photoThumbPreview.innerHTML = UPLOAD_ICON_SVG;
    dropTitle.textContent = "Add a headshot (optional)";
    dropSub.textContent = "Uses your initials cleanly until you upload one";
    triggerBtn.textContent = "Choose Photo";
  }

  photoZoomRange.value = String(styleState.photoZoom);
  photoPosYRange.value = String(styleState.photoPosY);
  document.getElementById("photoZoomVal").textContent = `${styleState.photoZoom}%`;
  document.getElementById("photoPosYVal").textContent = posYLabel(styleState.photoPosY);

  // Door 2: Custom Full-Card Scan / Upload State
  const hasCustomCard = Boolean(styleState.customCardDataUrl);
  removeCustomCardBtn.hidden = !hasCustomCard;
  customCardToolsSection.hidden = !hasCustomCard;
  customCardThumb.innerHTML = hasCustomCard
    ? `<img src="${styleState.customCardDataUrl}" alt="" />`
    : CARD_ICON_SVG;
  document.getElementById("customCardDropTitle").textContent = hasCustomCard
    ? styleState.isScannedPaper
      ? "Paper card scanned & cleaned"
      : "Custom card image loaded"
    : "Snap your paper card or drop a digital file";
  document.getElementById("triggerScanCardLabel").textContent = hasCustomCard ? "Rescan" : "Scan Card";
  document.getElementById("triggerCustomCardBtn").textContent = hasCustomCard ? "Replace File" : "Upload File";

  document.querySelectorAll("[data-card-orientation]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.cardOrientation === styleState.cardOrientation);
  });

  toggleScanTrimBtn.classList.toggle("is-active", styleState.scanAutoTrim);
  toggleScanTrimBtn.setAttribute("aria-pressed", String(styleState.scanAutoTrim));
  toggleScanEnhanceBtn.classList.toggle("is-active", styleState.scanEnhance);
  toggleScanEnhanceBtn.setAttribute("aria-pressed", String(styleState.scanEnhance));

  document.querySelectorAll("[data-card-fit]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.cardFit === styleState.customCardFit);
  });

  customCardZoomRange.value = String(styleState.customCardZoom || 100);
  document.getElementById("customCardZoomVal").textContent = `${styleState.customCardZoom || 100}%`;
}

function applyPhotoTransformVars() {
  const scale = (Number(styleState.photoZoom) || 100) / 100;
  const posY = `${Number.isFinite(Number(styleState.photoPosY)) ? styleState.photoPosY : 22}%`;
  const cardZoom = (Number(styleState.customCardZoom) || 100) / 100;
  dbcViewport.style.setProperty("--photo-zoom", String(scale));
  dbcViewport.style.setProperty("--photo-pos-y", posY);
  dbcViewport.style.setProperty("--custom-card-fit", styleState.customCardFit);
  dbcViewport.style.setProperty("--custom-card-zoom", String(cardZoom));
  const thumbImg = photoThumbPreview.querySelector("img");
  if (thumbImg) {
    thumbImg.style.objectPosition = `center ${posY}`;
    thumbImg.style.transform = `scale(${scale})`;
    thumbImg.style.transformOrigin = `center ${posY}`;
  }
}

function buildLinkButtonEl(linkObj) {
  const el = document.createElement("span");
  el.className = "dbc-btn";
  el.innerHTML = `
    <span class="dbc-btn-left">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
      <span></span>
    </span>
    <span class="dbc-btn-meta">↗</span>
  `;
  el.querySelector(".dbc-btn-left span").textContent = linkObj.label || "Website";
  return el;
}

function renderStylePreview() {
  const themeDef = THEMES[styleState.theme] || THEMES.minimalist;
  const draft = loadSavedDraft();
  const hasUserDraft = Boolean(draft && draft.name);

  document.getElementById("styleSampleBanner").hidden = hasUserDraft;

  document.getElementById("styleThemeTitle").textContent = `${themeDef.specTitle} · ${themeDef.specStock}`;
  document.getElementById("styleThemeDesc").textContent = themeDef.specDesc;

  const displayName = hasUserDraft ? draft.name : themeDef.defaults.name;
  const displaySlug = hasUserDraft
    ? draft.displaySlug || pascalFromName(draft.name) || "YourName"
    : pascalFromName(themeDef.defaults.name);
  const displayRole = hasUserDraft ? (draft.role || "").trim() : themeDef.defaults.role;
  const displayBiz = hasUserDraft
    ? (draft.businessName || "").trim()
    : themeDef.defaults.brokerage;
  const displayPhone = hasUserDraft ? draft.phone : themeDef.defaults.phone;
  const displayEmail = hasUserDraft ? (draft.email || "").trim() : themeDef.defaults.email;
  const displayWebsite = hasUserDraft
    ? (draft.website || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "")
    : "";
  const displayLinks = hasUserDraft
    ? Array.isArray(draft.links) ? draft.links : []
    : themeDef.defaults.links || [];

  document.getElementById("styleRailSlugText").textContent = `dbcard.page/${displaySlug}`;

  dbcViewport.dataset.theme = styleState.theme;
  dbcViewport.dataset.scheme = themeDef.scheme;
  dbcViewport.dataset.layout = styleState.layout;
  dbcViewport.dataset.orientation =
    styleState.door === "upload" ? styleState.cardOrientation : "portrait";

  const cardHeroBrokerage = document.getElementById("cardHeroBrokerage");
  const cardBrokerage = document.getElementById("cardBrokerage");
  const cardBackBrand = document.getElementById("cardBackBrand");

  if (displayBiz) {
    const upperBiz = displayBiz.toUpperCase();
    cardHeroBrokerage.textContent = upperBiz;
    cardHeroBrokerage.hidden = false;
    cardBrokerage.textContent = upperBiz;
    cardBackBrand.textContent = upperBiz;
    cardBackBrand.hidden = false;
  } else {
    cardHeroBrokerage.textContent = "";
    cardHeroBrokerage.hidden = true;
    cardBrokerage.textContent = "";
    cardBackBrand.textContent = "";
    cardBackBrand.hidden = true;
  }

  // Door 2: Full-Face Custom Uploaded Card Image Overlay on 3D Card Front
  const cardCustomArt = document.getElementById("cardCustomArt");
  if (styleState.door === "upload" && styleState.customCardDataUrl) {
    cardCustomArt.innerHTML = `<img src="${styleState.customCardDataUrl}" alt="Custom business card" />`;
    cardCustomArt.hidden = false;
  } else {
    cardCustomArt.innerHTML = "";
    cardCustomArt.hidden = true;
  }

  const emailActionBtn = document.getElementById("previewEmailActionBtn");
  emailActionBtn.hidden = !displayEmail;

  const initials = getInitials(displayName);
  const usesPhoto = styleState.layout === "hero" || styleState.layout === "corner";
  const showPhoto = usesPhoto && Boolean(styleState.photoDataUrl);

  const cardAvatar = document.getElementById("cardAvatar");
  const cardHeroContent = document.getElementById("cardHeroContent");

  if (showPhoto) {
    cardAvatar.innerHTML = `<img src="${styleState.photoDataUrl}" alt="" />`;
    cardHeroContent.innerHTML = `<img src="${styleState.photoDataUrl}" alt="" />`;
  } else {
    cardAvatar.textContent = initials;
    cardHeroContent.innerHTML = HERO_PORTRAIT_SVG;
  }

  applyPhotoTransformVars();

  document.getElementById("cardName").textContent = displayName;

  const cardRoleEl = document.getElementById("cardRole");
  cardRoleEl.textContent = displayRole;
  cardRoleEl.hidden = !displayRole;

  const cardPhoneRow = document.getElementById("cardPhoneRow");
  document.getElementById("cardPhone").textContent = displayPhone;
  cardPhoneRow.hidden = !displayPhone;

  const cardEmailEl = document.getElementById("cardEmail");
  cardEmailEl.textContent = displayEmail;
  cardEmailEl.hidden = !displayEmail;

  const cardWebsiteEl = document.getElementById("cardWebsite");
  cardWebsiteEl.textContent = displayWebsite;
  cardWebsiteEl.hidden = !displayWebsite;

  document.getElementById("cardLegal").textContent =
    styleState.door === "designer" ? "Starter card — custom pro design in progress" : "";

  document.getElementById("cardBackSlug").textContent = `dbcard.page/${displaySlug}`;
  document.getElementById("cardBackQrBox").innerHTML = renderQrSvg(`https://dbcard.page/${displaySlug}`, {
    dark: "#111111",
    light: "#ffffff",
    margin: 1,
  });

  const linksStack = document.getElementById("linksStack");
  linksStack.innerHTML = "";
  displayLinks.forEach((l) => linksStack.appendChild(buildLinkButtonEl(l)));
}

// Collection tab clicks
document.querySelectorAll("[data-style-sector]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextSector = btn.dataset.styleSector;
    if (!INDUSTRIES[nextSector]) return;
    styleState.industry = nextSector;
    styleState.theme = INDUSTRIES[nextSector].themes[0].key;
    if (!styleState.layoutManuallyChosen) {
      styleState.layout = INDUSTRIES[nextSector].defaultLayout;
    }
    setCardFlipped(false);
    persistStyleIntoDraft();
    renderSectorTabs();
    renderTemplateSwatches();
    renderLayoutCardsAndPhotoPanel();
    renderStylePreview();
  });
});

// Layout card clicks
document.querySelectorAll("[data-style-layout]").forEach((btn) => {
  btn.addEventListener("click", () => {
    styleState.layout = btn.dataset.styleLayout;
    styleState.layoutManuallyChosen = true;
    setCardFlipped(false);
    persistStyleIntoDraft();
    renderLayoutCardsAndPhotoPanel();
    renderStylePreview();
  });
});

function compressImageFile(file, maxDim = 1000) {
  return new Promise((resolve, reject) => {
    const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name || "");
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      if (isSvg && file.size <= 350 * 1024) {
        resolve(String(reader.result));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file"));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 600) * scale));
        const h = Math.max(1, Math.round((img.height || 600) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl = canvas.toDataURL("image/webp", 0.86);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/png");
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// Door 1: Headshot Upload
async function handleSelectedPhotoFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  try {
    const dataUrl = await compressImageFile(file, 900);
    styleState.photoDataUrl = dataUrl;
    styleState.photoZoom = 100;
    styleState.photoPosY = 22;
    setCardFlipped(false);
    persistStyleIntoDraft();
    renderLayoutCardsAndPhotoPanel();
    renderStylePreview();
  } catch {
    // ignore corrupt image
  }
}

document.getElementById("triggerPhotoUploadBtn").addEventListener("click", () => stylePhotoInput.click());
stylePhotoInput.addEventListener("change", () => {
  const file = stylePhotoInput.files?.[0];
  if (file) handleSelectedPhotoFile(file);
  stylePhotoInput.value = "";
});

function wireDropzone(zoneEl, onFile) {
  zoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    zoneEl.classList.add("is-dragover");
  });
  zoneEl.addEventListener("dragleave", () => zoneEl.classList.remove("is-dragover"));
  zoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneEl.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) onFile(file);
  });
}

wireDropzone(photoDropzone, handleSelectedPhotoFile);

removePhotoBtn.addEventListener("click", () => {
  styleState.photoDataUrl = "";
  styleState.photoZoom = 100;
  styleState.photoPosY = 22;
  persistStyleIntoDraft();
  renderLayoutCardsAndPhotoPanel();
  renderStylePreview();
});

photoZoomRange.addEventListener("input", () => {
  styleState.photoZoom = Number(photoZoomRange.value) || 100;
  document.getElementById("photoZoomVal").textContent = `${styleState.photoZoom}%`;
  applyPhotoTransformVars();
  persistStyleIntoDraft();
});

photoPosYRange.addEventListener("input", () => {
  styleState.photoPosY = Number(photoPosYRange.value);
  document.getElementById("photoPosYVal").textContent = posYLabel(styleState.photoPosY);
  applyPhotoTransformVars();
  persistStyleIntoDraft();
});

// ============================================================================
// Door 2: Free Paper-Card Camera Scanner (Auto-Trim Table + Lighting Clean) & File Upload
// ============================================================================
function medianOfSorted(arr) {
  if (!arr.length) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function detectCardCropBox(rotCanvas) {
  const rw = rotCanvas.width;
  const rh = rotCanvas.height;
  const scale = Math.min(1, 160 / Math.max(rw, rh));
  const aw = Math.max(24, Math.round(rw * scale));
  const ah = Math.max(24, Math.round(rh * scale));

  const ac = document.createElement("canvas");
  ac.width = aw;
  ac.height = ah;
  const actx = ac.getContext("2d");
  actx.drawImage(rotCanvas, 0, 0, aw, ah);
  const raw = actx.getImageData(0, 0, aw, ah).data;

  // 3x3 box blur to smooth desk wood grain and camera sensor noise
  const blurred = new Float32Array(aw * ah * 3);
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ah) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= aw) continue;
          const idx = (ny * aw + nx) * 4;
          rs += raw[idx];
          gs += raw[idx + 1];
          bs += raw[idx + 2];
          cnt++;
        }
      }
      const o = (y * aw + x) * 3;
      blurred[o] = rs / cnt;
      blurred[o + 1] = gs / cnt;
      blurred[o + 2] = bs / cnt;
    }
  }

  // Sample outer perimeter ring (desk/table background around the card)
  const ring = Math.max(2, Math.round(Math.min(aw, ah) * 0.04));
  const rVals = [];
  const gVals = [];
  const bVals = [];
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      if (x < ring || x >= aw - ring || y < ring || y >= ah - ring) {
        const o = (y * aw + x) * 3;
        rVals.push(blurred[o]);
        gVals.push(blurred[o + 1]);
        bVals.push(blurred[o + 2]);
      }
    }
  }
  rVals.sort((a, b) => a - b);
  gVals.sort((a, b) => a - b);
  bVals.sort((a, b) => a - b);
  const bgR = medianOfSorted(rVals);
  const bgG = medianOfSorted(gVals);
  const bgB = medianOfSorted(bVals);

  const borderDists = [];
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      if (x < ring || x >= aw - ring || y < ring || y >= ah - ring) {
        const o = (y * aw + x) * 3;
        const d = Math.hypot(blurred[o] - bgR, blurred[o + 1] - bgG, blurred[o + 2] - bgB);
        borderDists.push(d);
      }
    }
  }
  borderDists.sort((a, b) => a - b);
  const mad = medianOfSorted(borderDists);
  const thresh = Math.max(26, Math.min(84, mad * 2.6 + 18));

  const fg = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    const o = i * 3;
    const d = Math.hypot(blurred[o] - bgR, blurred[o + 1] - bgG, blurred[o + 2] - bgB);
    fg[i] = d > thresh ? 1 : 0;
  }

  const yBand0 = Math.floor(ah * 0.14);
  const yBand1 = Math.ceil(ah * 0.86);
  const xBand0 = Math.floor(aw * 0.14);
  const xBand1 = Math.ceil(aw * 0.86);
  const minColHits = Math.max(4, Math.round((yBand1 - yBand0) * 0.26));
  const minRowHits = Math.max(4, Math.round((xBand1 - xBand0) * 0.26));

  let x0 = 0;
  let x1 = aw - 1;
  let y0 = 0;
  let y1 = ah - 1;
  let foundLeft = false;
  let foundRight = false;
  let foundTop = false;
  let foundBot = false;

  for (let x = 0; x < aw; x++) {
    let hits = 0;
    for (let y = yBand0; y < yBand1; y++) hits += fg[y * aw + x];
    if (hits >= minColHits) {
      x0 = x;
      foundLeft = true;
      break;
    }
  }
  for (let x = aw - 1; x >= x0; x--) {
    let hits = 0;
    for (let y = yBand0; y < yBand1; y++) hits += fg[y * aw + x];
    if (hits >= minColHits) {
      x1 = x;
      foundRight = true;
      break;
    }
  }
  for (let y = 0; y < ah; y++) {
    let hits = 0;
    for (let x = xBand0; x < xBand1; x++) hits += fg[y * aw + x];
    if (hits >= minRowHits) {
      y0 = y;
      foundTop = true;
      break;
    }
  }
  for (let y = ah - 1; y >= y0; y--) {
    let hits = 0;
    for (let x = xBand0; x < xBand1; x++) hits += fg[y * aw + x];
    if (hits >= minRowHits) {
      y1 = y;
      foundBot = true;
      break;
    }
  }

  if (!foundLeft || !foundRight || !foundTop || !foundBot) {
    return { sx: 0, sy: 0, sw: rw, sh: rh, trimmed: false };
  }

  const boxW = x1 - x0 + 1;
  const boxH = y1 - y0 + 1;
  const areaFrac = (boxW * boxH) / (aw * ah);
  const aspect = Math.max(boxW / boxH, boxH / boxW);

  if (areaFrac < 0.12 || areaFrac > 0.95 || aspect > 2.6) {
    return { sx: 0, sy: 0, sw: rw, sh: rh, trimmed: false };
  }

  // Shave ~0.8% inside the outer shadow seam so table wood doesn't peek at the corners
  const insetX = boxW * 0.008;
  const insetY = boxH * 0.008;
  const sx = Math.max(0, Math.round(((x0 + insetX) / aw) * rw));
  const sy = Math.max(0, Math.round(((y0 + insetY) / ah) * rh));
  const ex = Math.min(rw, Math.round(((x1 + 1 - insetX) / aw) * rw));
  const ey = Math.min(rh, Math.round(((y1 + 1 - insetY) / ah) * rh));

  return {
    sx,
    sy,
    sw: Math.max(32, ex - sx),
    sh: Math.max(32, ey - sy),
    trimmed: true,
  };
}

function enhanceScannedCardCanvas(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d");
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const total = w * h;

  const lumHist = new Uint32Array(256);
  const rHist = new Uint32Array(256);
  const gHist = new Uint32Array(256);
  const bHist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(total / 12000));
  let samples = 0;

  for (let p = 0; p < total; p += step) {
    const i = p * 4;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    lumHist[lum]++;
    rHist[r]++;
    gHist[g]++;
    bHist[b]++;
    samples++;
  }

  const percentile = (hist, q) => {
    const target = samples * q;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };

  const lum06 = percentile(lumHist, 0.06);
  const lum50 = percentile(lumHist, 0.5);
  const lum94 = percentile(lumHist, 0.94);
  const r93 = Math.max(80, percentile(rHist, 0.93));
  const g93 = Math.max(80, percentile(gHist, 0.93));
  const b93 = Math.max(80, percentile(bHist, 0.93));

  const isLightCard = lum50 > 126;
  const peakWhite = Math.max(r93, g93, b93);
  // Gently neutralize indoor tungsten/yellow cast on light paper stock (65% blend)
  const rGain = isLightCard ? 1 + ((peakWhite / r93 - 1) * 0.65) : 1;
  const gGain = isLightCard ? 1 + ((peakWhite / g93 - 1) * 0.65) : 1;
  const bGain = isLightCard ? 1 + ((peakWhite / b93 - 1) * 0.65) : 1;

  const blackPt = isLightCard ? Math.min(54, lum06 * 0.85) : Math.min(44, lum06 * 0.8);
  const whitePt = isLightCard ? Math.max(168, lum94) : Math.max(190, percentile(lumHist, 0.97));
  const span = Math.max(60, whitePt - blackPt);

  const srcCopy = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * rGain;
    let g = d[i + 1] * gGain;
    let b = d[i + 2] * bGain;

    r = ((r - blackPt) / span) * 252;
    g = ((g - blackPt) / span) * 252;
    b = ((b - blackPt) / span) * 252;

    srcCopy[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    srcCopy[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    srcCopy[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    srcCopy[i + 3] = d[i + 3];
  }

  // Crisp 3x3 unsharp pass so printed type & logos read like digital artwork
  const amount = 0.28;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        d[idx] = srcCopy[idx];
        d[idx + 1] = srcCopy[idx + 1];
        d[idx + 2] = srcCopy[idx + 2];
        continue;
      }
      const up = idx - w * 4;
      const dn = idx + w * 4;
      const lf = idx - 4;
      const rt = idx + 4;
      for (let c = 0; c < 3; c++) {
        const center = srcCopy[idx + c];
        const blur = (srcCopy[up + c] + srcCopy[dn + c] + srcCopy[lf + c] + srcCopy[rt + c] + center) * 0.2;
        const diff = center - blur;
        const val = Math.abs(diff) > 3 ? center + diff * amount : center;
        d[idx + c] = val < 0 ? 0 : val > 255 ? 255 : val;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

function buildProcessedCardImage(sourceUrl, { rotation = 0, autoTrim = true, enhance = true } = {}) {
  return new Promise((resolve, reject) => {
    const isSvg = /^data:image\/svg\+xml/i.test(sourceUrl || "");
    if (isSvg && rotation === 0 && !autoTrim && !enhance) {
      resolve({ dataUrl: sourceUrl, width: 856, height: 540, trimmed: false });
      return;
    }

    const img = new Image();
    img.onerror = () => reject(new Error("Could not decode card image"));
    img.onload = () => {
      const srcW = img.width || 800;
      const srcH = img.height || 500;
      const normRot = ((rotation % 360) + 360) % 360;
      const swapAxes = normRot === 90 || normRot === 270;

      const scale = Math.min(1, 1300 / Math.max(srcW, srcH));
      const drawW = Math.max(1, Math.round(srcW * scale));
      const drawH = Math.max(1, Math.round(srcH * scale));

      const rotCanvas = document.createElement("canvas");
      rotCanvas.width = swapAxes ? drawH : drawW;
      rotCanvas.height = swapAxes ? drawW : drawH;
      const rctx = rotCanvas.getContext("2d");
      rctx.save();
      rctx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
      rctx.rotate((normRot * Math.PI) / 180);
      rctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      rctx.restore();

      const crop = autoTrim
        ? detectCardCropBox(rotCanvas)
        : { sx: 0, sy: 0, sw: rotCanvas.width, sh: rotCanvas.height, trimmed: false };

      const outMax = 1100;
      const outScale = Math.min(1, outMax / Math.max(crop.sw, crop.sh));
      const outW = Math.max(1, Math.round(crop.sw * outScale));
      const outH = Math.max(1, Math.round(crop.sh * outScale));

      const outCanvas = document.createElement("canvas");
      outCanvas.width = outW;
      outCanvas.height = outH;
      const octx = outCanvas.getContext("2d");
      octx.drawImage(rotCanvas, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);

      if (enhance) {
        enhanceScannedCardCanvas(outCanvas);
      }

      let dataUrl = outCanvas.toDataURL("image/webp", 0.87);
      if (!dataUrl.startsWith("data:image/webp")) {
        dataUrl = outCanvas.toDataURL("image/png");
      }
      resolve({ dataUrl, width: outW, height: outH, trimmed: crop.trimmed });
    };
    img.src = sourceUrl;
  });
}

async function rebuildCustomCardFromSource({ autoOrient = false } = {}) {
  const src = rawCustomCardSourceUrl || styleState.customCardDataUrl;
  if (!src) return;

  const result = await buildProcessedCardImage(src, {
    rotation: styleState.scanRotation,
    autoTrim: styleState.scanAutoTrim,
    enhance: styleState.scanEnhance,
  });

  styleState.customCardDataUrl = result.dataUrl;

  if (autoOrient) {
    styleState.cardOrientation = result.width >= result.height * 1.03 ? "landscape" : "portrait";
    document.getElementById("cardOrientationNote").textContent =
      styleState.cardOrientation === "landscape"
        ? "Auto-detected Landscape (3.5\" × 2\")"
        : "Auto-detected Portrait (2\" × 3.5\")";
  }

  const matchedTheme = await matchClosestThemeFromImage(result.dataUrl);
  if (THEMES[matchedTheme]) {
    styleState.theme = matchedTheme;
    styleState.industry = THEMES[matchedTheme].industry;
    document.getElementById("uploadColorMatchNote").textContent =
      `Matched page & buttons to ${THEMES[matchedTheme].specTitle}`;
  }

  setCardFlipped(false);
  persistStyleIntoDraft();
  renderSectorTabs();
  renderTemplateSwatches();
  renderLayoutCardsAndPhotoPanel();
  renderStylePreview();
}

async function handleCustomCardFile(file, { scanMode = false } = {}) {
  if (!file || (!file.type.startsWith("image/") && !/\.svg$/i.test(file.name || ""))) return;
  try {
    const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name || "");
    const highResSource = await compressImageFile(file, 1400);
    rawCustomCardSourceUrl = highResSource;

    // Smart heuristic: camera captures turn scan cleanup ON automatically;
    // regular file uploads inspect whether the image looks like a 4:3 phone photo vs clean card graphic
    let looksLikeCameraPhoto = scanMode;
    if (!scanMode && !isSvg) {
      const probe = await new Promise((res) => {
        const im = new Image();
        im.onload = () => res({ w: im.width, h: im.height });
        im.onerror = () => res({ w: 856, h: 540 });
        im.src = highResSource;
      });
      const ratio = Math.max(probe.w, probe.h) / Math.max(1, Math.min(probe.w, probe.h));
      // Typical phone camera photos are 4:3 (~1.333) whereas finished card designs are ~1.58–1.75
      if (ratio >= 1.24 && ratio <= 1.42 && Math.max(probe.w, probe.h) >= 900) {
        looksLikeCameraPhoto = true;
      }
    }

    styleState.isScannedPaper = looksLikeCameraPhoto;
    styleState.scanAutoTrim = looksLikeCameraPhoto;
    styleState.scanEnhance = looksLikeCameraPhoto;
    styleState.scanRotation = 0;
    styleState.customCardZoom = 100;

    await rebuildCustomCardFromSource({ autoOrient: true });
  } catch {
    // ignore corrupt image
  }
}

document.getElementById("triggerScanCardBtn").addEventListener("click", () => scanCardCameraInput.click());
scanCardCameraInput.addEventListener("change", () => {
  const file = scanCardCameraInput.files?.[0];
  if (file) handleCustomCardFile(file, { scanMode: true });
  scanCardCameraInput.value = "";
});

document.getElementById("triggerCustomCardBtn").addEventListener("click", () => customCardInput.click());
customCardInput.addEventListener("change", () => {
  const file = customCardInput.files?.[0];
  if (file) handleCustomCardFile(file, { scanMode: false });
  customCardInput.value = "";
});
wireDropzone(customCardDropzone, (file) => handleCustomCardFile(file, { scanMode: false }));

removeCustomCardBtn.addEventListener("click", () => {
  rawCustomCardSourceUrl = "";
  styleState.customCardDataUrl = "";
  styleState.customCardZoom = 100;
  styleState.scanRotation = 0;
  styleState.isScannedPaper = false;
  persistStyleIntoDraft();
  renderLayoutCardsAndPhotoPanel();
  renderStylePreview();
});

document.querySelectorAll("[data-card-orientation]").forEach((btn) => {
  btn.addEventListener("click", () => {
    styleState.cardOrientation = btn.dataset.cardOrientation === "portrait" ? "portrait" : "landscape";
    document.getElementById("cardOrientationNote").textContent =
      styleState.cardOrientation === "landscape"
        ? "Horizontal 3.5\" × 2\" CR80"
        : "Vertical 2\" × 3.5\" CR80";
    setCardFlipped(false);
    persistStyleIntoDraft();
    renderLayoutCardsAndPhotoPanel();
    renderStylePreview();
  });
});

toggleScanTrimBtn.addEventListener("click", () => {
  styleState.scanAutoTrim = !styleState.scanAutoTrim;
  rebuildCustomCardFromSource({ autoOrient: true });
});

toggleScanEnhanceBtn.addEventListener("click", () => {
  styleState.scanEnhance = !styleState.scanEnhance;
  rebuildCustomCardFromSource({ autoOrient: false });
});

rotateCustomCardBtn.addEventListener("click", () => {
  styleState.scanRotation = (styleState.scanRotation + 90) % 360;
  rebuildCustomCardFromSource({ autoOrient: true });
});

customCardZoomRange.addEventListener("input", () => {
  styleState.customCardZoom = Number(customCardZoomRange.value) || 100;
  document.getElementById("customCardZoomVal").textContent = `${styleState.customCardZoom}%`;
  applyPhotoTransformVars();
  persistStyleIntoDraft();
});

document.querySelectorAll("[data-card-fit]").forEach((btn) => {
  btn.addEventListener("click", () => {
    styleState.customCardFit = btn.dataset.cardFit;
    persistStyleIntoDraft();
    renderLayoutCardsAndPhotoPanel();
    applyPhotoTransformVars();
  });
});

// Door 3: Progressive AI Brand-Match Media Stack (mirrors /Create link expansion:
// 1.6s button fade-in, 1.0s box expand/collapse, max 3 sources -> 4th tap kindly directs to Pro Designer!)
const MAX_AI_MEDIA_SOURCES = 3;

function getAiMediaCells() {
  return Array.from(aiMediaStack.querySelectorAll('.ai-media-cell:not([data-removing="true"])'));
}

function updateAiMediaHeaderNote() {
  const count = styleState.aiMediaItems.filter((m) => m && m.dataUrl).length;
  aiMediaCountNote.textContent =
    count === 0 ? "Up to 3 reference files" : `${count} of ${MAX_AI_MEDIA_SOURCES} sources added`;
}

function animateSpawnMediaCell(cell) {
  clearCellAnim(cell);
  const targetH = cell.offsetHeight || 58;
  cell.style.overflow = "hidden";
  cell.style.height = "0px";
  cell.style.marginTop = "0px";
  cell.style.opacity = "0";
  cell.style.transform = "translateY(4px)";
  void cell.offsetHeight;

  cell.style.transition = [
    `height ${EXPAND_TRANSITION}`,
    `margin-top ${EXPAND_TRANSITION}`,
    `opacity ${FADE_TRANSITION}`,
    `transform ${EXPAND_TRANSITION}`,
  ].join(", ");
  cell.style.height = `${targetH}px`;
  cell.style.marginTop = "14px";
  cell.style.opacity = "1";
  cell.style.transform = "translateY(0)";

  cellAnimTimers.set(
    cell,
    setTimeout(() => resetInlineMotionStyles(cell), FADE_ANIM_MS + 80),
  );
}

function animateRemoveMediaCell(cell, onDone) {
  clearCellAnim(cell);
  cell.dataset.removing = "true";
  cell.style.pointerEvents = "none";
  const startH = Math.round(cell.getBoundingClientRect().height);
  cell.style.height = `${startH}px`;
  cell.style.overflow = "hidden";
  void cell.offsetHeight;

  cell.style.transition = [
    `opacity ${EXPAND_TRANSITION}`,
    `height ${EXPAND_TRANSITION}`,
    `margin-top ${EXPAND_TRANSITION}`,
  ].join(", ");
  cell.style.opacity = "0";
  cell.style.height = "0px";
  cell.style.marginTop = "0px";

  cellAnimTimers.set(
    cell,
    setTimeout(() => {
      cell.remove();
      if (onDone) onDone();
    }, EXPAND_ANIM_MS + 60),
  );
}

function refreshAiMediaSlotLabels() {
  const mediaCells = getAiMediaCells().filter((c) => c.dataset.kind === "media");
  mediaCells.forEach((c, idx) => {
    c.dataset.slotIndex = String(idx);
    const item = styleState.aiMediaItems[idx];
    const thumb = c.querySelector(".photo-thumb-preview");
    const title = c.querySelector(".ai-slot-title");
    const sub = c.querySelector(".ai-slot-sub");
    const uploadBtn = c.querySelector(".photo-upload-btn");
    const removeBtn = c.querySelector(".photo-remove-btn");

    if (item && item.dataUrl) {
      thumb.innerHTML = `<img src="${item.dataUrl}" alt="" />`;
      title.textContent = item.name || `Brand source ${idx + 1}`;
      sub.textContent = `Source ${idx + 1} of ${MAX_AI_MEDIA_SOURCES} ready`;
      uploadBtn.textContent = "Replace";
      removeBtn.hidden = false;
    } else {
      thumb.innerHTML = UPLOAD_ICON_SVG;
      title.textContent = idx === 0 ? "Snap or upload existing branding" : `Upload brand source ${idx + 1}`;
      sub.textContent = "Old paper card, brochure, flyer, or logo";
      uploadBtn.textContent = "Add Media";
      removeBtn.hidden = idx === 0 && mediaCells.length === 1;
    }
  });
  updateAiMediaHeaderNote();
}

function createAiProHandoffCell() {
  const cell = document.createElement("div");
  cell.className = "ai-media-cell";
  cell.dataset.kind = "pro-handoff";
  cell.dataset.open = "false";
  cell.innerHTML = `
    <button type="button" class="add-link-btn">
      <span class="plus-badge" aria-hidden="true">+</span>
      <span>Add Another Source</span>
    </button>
    <div class="ai-pro-nudge" hidden>
      <strong>Have more than 3 brand sources?</strong>
      <p>AI Brand-Match works best with up to 3 reference files. Since you have a fuller brand package, our <strong>Pro Designer</strong> option pairs you 1-on-1 with a real graphic designer to weave all your materials together cleanly.</p>
      <div class="ai-pro-nudge-actions">
        <button type="button" class="ai-pro-switch-btn">Switch to Pro Designer →</button>
        <button type="button" class="ai-pro-dismiss-btn">Stick with 3 sources</button>
      </div>
    </div>
  `;

  const openBtn = cell.querySelector(".add-link-btn");
  const nudgeBox = cell.querySelector(".ai-pro-nudge");
  const switchBtn = cell.querySelector(".ai-pro-switch-btn");
  const dismissBtn = cell.querySelector(".ai-pro-dismiss-btn");

  openBtn.addEventListener("click", () => {
    cell.dataset.open = "true";
    animateOpenEditor(cell, openBtn, nudgeBox);
  });

  dismissBtn.addEventListener("click", () => {
    cell.dataset.open = "false";
    animateCollapseToButton(cell, openBtn, nudgeBox);
  });

  switchBtn.addEventListener("click", () => {
    if (!designerRefUrlIn.value.trim() && aiSourceUrlIn.value.trim()) {
      designerRefUrlIn.value = aiSourceUrlIn.value.trim();
    }
    styleState.door = "designer";
    persistStyleIntoDraft();
    renderActiveDoorTabs();
    renderStylePreview();
  });

  return cell;
}

function createAiMediaSlotCell({ startOpen = false } = {}) {
  const cell = document.createElement("div");
  cell.className = "ai-media-cell";
  cell.dataset.kind = "media";
  cell.dataset.open = startOpen ? "true" : "false";
  cell.innerHTML = `
    <button type="button" class="add-link-btn" ${startOpen ? "hidden" : ""}>
      <span class="plus-badge" aria-hidden="true">+</span>
      <span>Add Another Source</span>
    </button>
    <div class="photo-dropzone ai-slot-editor" ${startOpen ? "" : "hidden"}>
      <input type="file" class="ai-slot-file" accept="image/*,.svg" hidden />
      <div class="photo-thumb-preview card-art-thumb" aria-hidden="true">${UPLOAD_ICON_SVG}</div>
      <div class="photo-dropzone-copy">
        <strong class="ai-slot-title">Snap or upload existing branding</strong>
        <span class="ai-slot-sub">Old paper card, brochure, flyer, or logo</span>
      </div>
      <div class="photo-dropzone-actions">
        <button type="button" class="photo-upload-btn">Add Media</button>
        <button type="button" class="link-btn photo-remove-btn" hidden>Remove</button>
      </div>
    </div>
  `;

  const openBtn = cell.querySelector(".add-link-btn");
  const editor = cell.querySelector(".ai-slot-editor");
  const fileIn = cell.querySelector(".ai-slot-file");
  const uploadBtn = cell.querySelector(".photo-upload-btn");
  const removeBtn = cell.querySelector(".photo-remove-btn");

  const handleFileForThisCell = async (file) => {
    if (!file || (!file.type.startsWith("image/") && !/\.svg$/i.test(file.name || ""))) return;
    try {
      const dataUrl = await compressImageFile(file, 1000);
      const idx = Number(cell.dataset.slotIndex) || 0;
      styleState.aiMediaItems[idx] = {
        name: file.name ? file.name.slice(0, 36) : `Brand source ${idx + 1}`,
        dataUrl,
      };
      persistStyleIntoDraft();
      refreshAiMediaSlotLabels();
      reconcileAiMediaSlots({ animateNew: true });
    } catch {
      // ignore corrupt file
    }
  };

  openBtn.addEventListener("click", () => {
    cell.dataset.open = "true";
    animateOpenEditor(cell, openBtn, editor);
    refreshAiMediaSlotLabels();
    reconcileAiMediaSlots({ animateNew: true });
  });

  uploadBtn.addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", () => {
    const f = fileIn.files?.[0];
    if (f) handleFileForThisCell(f);
    fileIn.value = "";
  });
  wireDropzone(editor, handleFileForThisCell);

  removeBtn.addEventListener("click", () => {
    const mediaCells = getAiMediaCells().filter((c) => c.dataset.kind === "media");
    const idx = mediaCells.indexOf(cell);
    if (idx === -1) return;

    // If this is the only media slot left, just clear its file in place
    if (mediaCells.length === 1) {
      styleState.aiMediaItems = [];
      persistStyleIntoDraft();
      refreshAiMediaSlotLabels();
      reconcileAiMediaSlots({ animateNew: false });
      return;
    }

    styleState.aiMediaItems.splice(idx, 1);
    persistStyleIntoDraft();

    // Also simultaneously collapse any trailing unopened button or pro-handoff cell that is no longer earned
    const allCells = getAiMediaCells();
    const trailing = allCells[allCells.length - 1];
    if (trailing && trailing !== cell && (trailing.dataset.kind === "pro-handoff" || trailing.dataset.open !== "true")) {
      animateRemoveMediaCell(trailing);
    }

    animateRemoveMediaCell(cell, () => {
      refreshAiMediaSlotLabels();
      reconcileAiMediaSlots({ animateNew: true });
    });
  });

  return cell;
}

function reconcileAiMediaSlots({ animateNew = false } = {}) {
  let cells = getAiMediaCells();
  let mediaCells = cells.filter((c) => c.dataset.kind === "media");
  let proCell = cells.find((c) => c.dataset.kind === "pro-handoff");

  // Ensure at least Slot 1 is always mounted and open
  if (mediaCells.length === 0) {
    const first = createAiMediaSlotCell({ startOpen: true });
    aiMediaStack.appendChild(first);
    mediaCells = [first];
  }

  refreshAiMediaSlotLabels();

  const lastMediaCell = mediaCells[mediaCells.length - 1];
  const lastIdx = mediaCells.length - 1;
  const lastIsOpen = lastMediaCell.dataset.open === "true";
  const lastHasFile = Boolean(styleState.aiMediaItems[lastIdx]?.dataUrl);
  const allThreeFilled =
    mediaCells.length === MAX_AI_MEDIA_SOURCES &&
    styleState.aiMediaItems.slice(0, MAX_AI_MEDIA_SOURCES).every((m) => m && m.dataUrl);

  // Remove pro-handoff cell if user dropped below 3 filled files
  if (proCell && !allThreeFilled) {
    if (animateNew) {
      animateRemoveMediaCell(proCell);
    } else {
      proCell.remove();
    }
    proCell = null;
  }

  // Spawn next "+ Add Another Source" media slot once the current open slot has an uploaded file (up to 3)
  if (mediaCells.length < MAX_AI_MEDIA_SOURCES && lastIsOpen && lastHasFile) {
    const nextSlot = createAiMediaSlotCell({ startOpen: false });
    aiMediaStack.appendChild(nextSlot);
    refreshAiMediaSlotLabels();
    if (animateNew) {
      animateSpawnMediaCell(nextSlot);
    }
    return;
  }

  // Once all 3 media slots have files, spawn the 4th "+ Add Another Source" trigger that directs to Pro Designer
  if (allThreeFilled && !proCell) {
    const handoff = createAiProHandoffCell();
    aiMediaStack.appendChild(handoff);
    if (animateNew) {
      animateSpawnMediaCell(handoff);
    }
  }
}

function mountAiMediaStackFromState() {
  aiMediaStack.innerHTML = "";
  const items = styleState.aiMediaItems.filter((m) => m && m.dataUrl).slice(0, MAX_AI_MEDIA_SOURCES);
  styleState.aiMediaItems = items;

  const openCount = Math.max(1, items.length);
  for (let i = 0; i < openCount; i++) {
    const slot = createAiMediaSlotCell({ startOpen: true });
    aiMediaStack.appendChild(slot);
  }
  refreshAiMediaSlotLabels();
  reconcileAiMediaSlots({ animateNew: false });
}

aiSourceUrlIn.addEventListener("input", () => persistStyleIntoDraft());
designerRefUrlIn.addEventListener("input", () => persistStyleIntoDraft());
designerBriefIn.addEventListener("input", () => persistStyleIntoDraft());

document.getElementById("runAiMatchBtn").addEventListener("click", async () => {
  const urlHint = aiSourceUrlIn.value.trim();
  const uploadedItems = styleState.aiMediaItems.filter((m) => m && m.dataUrl);
  if (!urlHint && uploadedItems.length === 0) {
    aiMatchStatus.textContent = "Add a website link or upload a file first.";
    return;
  }
  aiMatchStatus.textContent = "Matching palette & contrast...";
  let matchedKey = "tech_prism";
  if (uploadedItems.length > 0) {
    matchedKey = await matchClosestThemeFromImage(uploadedItems[0].dataUrl);
  } else {
    const guessedSector = detectSectorFromText(urlHint, urlHint);
    const pool = INDUSTRIES[guessedSector]?.themes || INDUSTRIES.realtors.themes;
    matchedKey = pool[Math.floor(Math.random() * pool.length)].key;
  }
  styleState.theme = matchedKey;
  styleState.industry = THEMES[matchedKey].industry;
  styleState.layout = "type";
  setCardFlipped(false);
  persistStyleIntoDraft();
  renderSectorTabs();
  renderTemplateSwatches();
  renderLayoutCardsAndPhotoPanel();
  renderStylePreview();
  aiMatchStatus.textContent = `Matched from ${uploadedItems.length || 1} source${uploadedItems.length > 1 ? "s" : ""} → ${THEMES[matchedKey].specTitle}`;
});

function openCreateStep({ pushRoute = true } = {}) {
  document.body.classList.remove("is-public-card");
  publicCardSection.hidden = true;
  styleCard.hidden = true;
  signInCard.hidden = true;
  readyCard.hidden = true;
  signupCard.hidden = false;
  document.title = "Create — dbcard.page";
  if (pushRoute && window.location.pathname !== "/Create") {
    window.history.pushState({ step: "create" }, document.title, "/Create");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openStyleStep({ pushRoute = true, autoDetectSector = false } = {}) {
  document.body.classList.remove("is-public-card");
  publicCardSection.hidden = true;
  hydrateStyleStateFromDraft({ autoDetectSector });
  mountAiMediaStackFromState();
  renderActiveDoorTabs();
  renderSectorTabs();
  renderTemplateSwatches();
  renderLayoutCardsAndPhotoPanel();
  renderStylePreview();

  signupCard.hidden = true;
  signInCard.hidden = true;
  readyCard.hidden = true;
  styleCard.hidden = false;
  document.title = "Style — dbcard.page";
  if (pushRoute && window.location.pathname !== "/Style") {
    window.history.pushState({ step: "style" }, document.title, "/Style");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.getElementById("backToCreateBtn").addEventListener("click", () => {
  openCreateStep({ pushRoute: true });
});

document.getElementById("styleFillDetailsBtn").addEventListener("click", () => {
  openCreateStep({ pushRoute: true });
});

saveStyleContinueBtn.addEventListener("click", () => {
  const fullPayload = persistStyleIntoDraft();
  if (!fullPayload.name) {
    openCreateStep({ pushRoute: true });
    fullNameIn.focus();
    return;
  }
  renderReadySummary(fullPayload);
});

function buildFirestoreCardPayload(payload, existingDoc = null) {
  const now = new Date().toISOString();
  const lookupSlug = normalizeLookupSlug(payload.displaySlug || payload.slug || pascalFromName(payload.name));
  const displaySlug = cleanDisplaySlug(payload.displaySlug || pascalFromName(payload.name)) || lookupSlug;
  const ownerEmail = String(payload.ownerEmail || currentUser?.email || "").trim().toLowerCase();
  const industry = INDUSTRIES[payload.industry] ? payload.industry : "realtors";
  const theme = THEMES[payload.theme] ? payload.theme : INDUSTRIES[industry].themes[0].key;
  const layout = ["hero", "corner", "type"].includes(payload.layout) ? payload.layout : "hero";
  const door = ["template", "upload", "ai", "designer"].includes(payload.door) ? payload.door : "template";
  const cardOrientation = payload.cardOrientation === "landscape" ? "landscape" : "portrait";
  const customCardFit = payload.customCardFit === "contain" ? "contain" : "cover";

  const cleanLinks = (Array.isArray(payload.links) ? payload.links : [])
    .map((l, idx) => {
      const url = normalizeWebsite(l?.url || "");
      const label = String(l?.label || "Link").trim().slice(0, 60);
      if (!url || !label) return null;
      return {
        id: String(l?.id || `lnk_${idx + 1}`).slice(0, 40),
        label,
        url: url.slice(0, 300),
      };
    })
    .filter(Boolean)
    .slice(0, 12);

  const docData = {
    slug: lookupSlug,
    displaySlug: displaySlug.slice(0, 64),
    ownerEmail: ownerEmail.slice(0, 254),
    ownerUid: existingDoc?.ownerUid || currentUser?.uid || "",
    accountType: existingDoc?.accountType || "personal",
    domain: existingDoc?.domain || "dbcard.page",
    tier: existingDoc?.tier || "starter",
    name: String(payload.name || "Card Owner").trim().slice(0, 100),
    industry,
    theme: String(theme).slice(0, 40),
    layout,
    door,
    cardOrientation,
    role: String(payload.role || "").trim().slice(0, 120),
    businessName: String(payload.businessName || "").trim().slice(0, 120),
    brokerage: String(payload.businessName || "").trim().toUpperCase().slice(0, 120),
    phone: String(payload.phone || "").trim().slice(0, 40),
    email: String(payload.email || "").trim().slice(0, 120),
    useDifferentDisplayEmail: Boolean(payload.useDifferentDisplayEmail),
    website: normalizeWebsite(payload.website || "").slice(0, 300),
    links: cleanLinks,
    photoDataUrl: String(payload.photoDataUrl || "").slice(0, 400000),
    photoZoom: Math.min(300, Math.max(50, Number(payload.photoZoom) || 100)),
    photoPosY: Math.min(100, Math.max(0, Number.isFinite(Number(payload.photoPosY)) ? Number(payload.photoPosY) : 22)),
    customCardDataUrl: String(payload.customCardDataUrl || "").slice(0, 550000),
    customCardFit,
    customCardZoom: Math.min(250, Math.max(50, Number(payload.customCardZoom) || 100)),
    isScannedPaper: Boolean(payload.isScannedPaper),
    aiSourceUrl: String(payload.aiSourceUrl || "").trim().slice(0, 300),
    designerRefUrl: String(payload.designerRefUrl || "").trim().slice(0, 300),
    designerBrief: String(payload.designerBrief || "").trim().slice(0, 500),
    createdAt: existingDoc?.createdAt || now,
    updatedAt: now,
  };

  if (Array.isArray(existingDoc?.unlockedCatalogIds)) {
    docData.unlockedCatalogIds = existingDoc.unlockedCatalogIds;
  }
  return docData;
}

function setPublishStatusBanner(message, kind = "info") {
  const banner = document.getElementById("publishStatusBanner");
  if (!banner) return;
  if (!message) {
    banner.hidden = true;
    banner.textContent = "";
    banner.className = "notice";
    return;
  }
  banner.className = `notice${kind === "success" ? " notice--success" : kind === "error" ? " notice--error" : ""}`;
  banner.textContent = message;
  banner.hidden = false;
}

function refreshReadyPublishUI(payload) {
  if (!payload) return;
  const displaySlug = payload.displaySlug || pascalFromName(payload.name) || "YourName";
  const ownerEmail = String(payload.ownerEmail || "").trim().toLowerCase();
  const signedOutWrap = document.getElementById("publishSignedOutActions");
  const signedInWrap = document.getElementById("publishSignedInActions");
  const publishBox = document.getElementById("cloudPublishBox");
  const gateSlug = document.getElementById("publishGateSlug");
  const magicBtn = document.getElementById("readyMagicPublishBtn");
  const signedInCopy = document.getElementById("publishSignedInCopy");

  if (gateSlug) gateSlug.textContent = `dbcard.page/${displaySlug}`;
  if (magicBtn) {
    magicBtn.textContent = ownerEmail ? `Email Magic Link to ${ownerEmail}` : "Email Magic Link to Publish";
  }

  const userEmail = currentUser?.email ? currentUser.email.trim().toLowerCase() : "";
  const isVerifiedOwnerSession = Boolean(userEmail) && (userEmail === ownerEmail || isAdminEmail(userEmail));

  if (publishBox && !publishBox.dataset.justPublished) {
    publishBox.classList.remove("is-published");
  }

  if (isVerifiedOwnerSession) {
    signedOutWrap.hidden = true;
    signedInWrap.hidden = false;
    signedInCopy.textContent = `Signed in as ${userEmail}. Tap below to save dbcard.page/${displaySlug} live to Cloud Firestore.`;
  } else {
    signedInWrap.hidden = true;
    signedOutWrap.hidden = false;
  }
}

async function publishPayloadToFirestore(payload) {
  const client = await ensureFirebase();
  if (!client) {
    setPublishStatusBanner("Firebase is not configured yet in site/firebase-config.js.", "error");
    return false;
  }
  if (!currentUser?.email) {
    setPublishStatusBanner("Sign in with Google or an email magic link first to publish your card.", "error");
    return false;
  }

  const publishNowBtn = document.getElementById("publishCloudNowBtn");
  if (publishNowBtn) publishNowBtn.disabled = true;
  setPublishStatusBanner("Publishing your card live to Dallas Cloud Firestore...", "info");

  try {
    const lookupSlug = normalizeLookupSlug(payload.displaySlug || payload.slug || pascalFromName(payload.name));
    const cardRef = client.doc(client.db, "cards", lookupSlug);
    const existingSnap = await client.getDoc(cardRef);
    const existingData = existingSnap.exists() ? existingSnap.data() : null;

    if (existingData && !isSlugOwnedByCurrentUser(String(existingData.ownerEmail || "").toLowerCase())) {
      setPublishStatusBanner(
        `dbcard.page/${payload.displaySlug} is already owned by another account. Click "← Edit Details" to pick a different link.`,
        "error",
      );
      return false;
    }

    const cardDoc = buildFirestoreCardPayload(payload, existingData);
    await client.setDoc(cardRef, cardDoc);

    slugAvailabilityCache.set(lookupSlug, {
      exists: true,
      ownerEmail: cardDoc.ownerEmail,
      data: cardDoc,
    });
    try {
      window.localStorage.setItem(LAST_SLUG_KEY, cardDoc.displaySlug);
    } catch {
      // ignore storage errors
    }

    const publishBox = document.getElementById("cloudPublishBox");
    if (publishBox) {
      publishBox.dataset.justPublished = "true";
      publishBox.classList.add("is-published");
    }
    document.getElementById("readyHeading").textContent = "Your card is live!";
    document.getElementById("publishSignedOutActions").hidden = true;
    document.getElementById("publishSignedInActions").hidden = false;
    document.getElementById("publishSignedInHeading").textContent = `Published live at dbcard.page/${cardDoc.displaySlug} ✓`;
    document.getElementById("publishSignedInCopy").textContent =
      "Saved in Dallas Cloud Firestore. You can open your live card now or update it anytime.";
    if (publishNowBtn) {
      publishNowBtn.textContent = "Save Changes Again";
      publishNowBtn.disabled = false;
    }
    document.getElementById("viewLiveCardBtn").textContent = "Open Live Card →";
    setPublishStatusBanner(`Live in the cloud! Tap "Open Live Card →" below to view /${cardDoc.displaySlug}.`, "success");
    return true;
  } catch (err) {
    console.error("Firestore publish error:", err);
    setPublishStatusBanner(err?.message || "Could not publish card to Firestore. Please try again.", "error");
    return false;
  } finally {
    if (publishNowBtn) publishNowBtn.disabled = false;
  }
}

function renderReadySummary(payload, { autoPublishIfSignedIn = false } = {}) {
  const doorLabels = {
    template: "Template Builder (Included)",
    upload: payload.isScannedPaper
      ? `Scanned Paper Card — ${payload.cardOrientation === "portrait" ? "Portrait" : "Landscape"} (Included Free)`
      : `Uploaded Card File — ${payload.cardOrientation === "portrait" ? "Portrait" : "Landscape"} (Included Free)`,
    ai: "AI Brand-Match",
    designer: "Pro Partner Designer Custom Build",
  };
  const themeLabel =
    INDUSTRIES[payload.industry]?.themes.find((t) => t.key === payload.theme)?.label ||
    THEMES[payload.theme]?.specTitle ||
    "Gallery White";

  const publishBox = document.getElementById("cloudPublishBox");
  if (publishBox) {
    delete publishBox.dataset.justPublished;
    publishBox.classList.remove("is-published");
  }
  document.getElementById("readyHeading").textContent = "Review & publish your card";
  document.getElementById("publishSignedInHeading").textContent = "Signed in & ready to publish";
  document.getElementById("publishCloudNowBtn").textContent = "Publish Live Card Now →";
  setPublishStatusBanner("");

  document.getElementById("readySlugText").textContent = `dbcard.page/${payload.displaySlug}`;
  const list = document.getElementById("summaryList");
  list.innerHTML = "";

  const rows = [
    ["Name", payload.name],
    ["Styling Path", doorLabels[payload.door] || doorLabels.template],
    ["Active Palette", `${INDUSTRIES[payload.industry]?.label || "Classic & Boutique"} · ${themeLabel}`],
    ["Job Title", payload.role || "—"],
    ["Business Name", payload.businessName || "—"],
    ["Phone", payload.phone],
    ["Account Login", payload.ownerEmail],
    ["Card E-Mail", payload.email || "Hidden"],
    ["Website", payload.website ? payload.website.replace(/^https?:\/\//, "") : "—"],
    ...(payload.links || [])
      .filter((l) => l.url !== payload.website)
      .map((l) => [l.label, l.url.replace(/^https?:\/\//, "")]),
  ];

  rows.forEach(([label, val]) => {
    const div = document.createElement("div");
    div.className = "summary-row";
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = val;
    div.append(dt, dd);
    list.appendChild(div);
  });

  refreshReadyPublishUI(payload);

  document.body.classList.remove("is-public-card");
  publicCardSection.hidden = true;
  signupCard.hidden = true;
  styleCard.hidden = true;
  signInCard.hidden = true;
  readyCard.hidden = false;
  readyCard.dataset.liveSlug = payload.displaySlug || "YourName";
  window.scrollTo({ top: 0, behavior: "smooth" });

  const userEmail = currentUser?.email ? currentUser.email.trim().toLowerCase() : "";
  if (autoPublishIfSignedIn && userEmail && (userEmail === String(payload.ownerEmail || "").toLowerCase() || isAdminEmail(userEmail))) {
    publishPayloadToFirestore(payload);
  }
}

document.getElementById("editAgainBtn").addEventListener("click", () => {
  openCreateStep({ pushRoute: true });
});

document.getElementById("editStyleAgainBtn").addEventListener("click", () => {
  openStyleStep({ pushRoute: true });
});

document.getElementById("viewLiveCardBtn").addEventListener("click", () => {
  const slug = readyCard.dataset.liveSlug || currentDisplaySlug() || "JacksonHolloway";
  openPublicCardStep(slug, { pushRoute: true });
});

document.getElementById("showSignInBtn").addEventListener("click", () => {
  document.body.classList.remove("is-public-card");
  publicCardSection.hidden = true;
  signupCard.hidden = true;
  styleCard.hidden = true;
  readyCard.hidden = true;
  signInCard.hidden = false;
  document.getElementById("signInNotice").hidden = true;
  document.getElementById("signInEmail").focus();
});

document.getElementById("backToSignupBtn").addEventListener("click", () => {
  openCreateStep({ pushRoute: true });
});

// ============================================================================
// Live Public Client Card Renderer (/<FirstnameLastname>, e.g. /JacksonHolloway)
// ============================================================================
const pubViewport = document.getElementById("publicDbcViewport");
const pubCard3d = document.getElementById("pubCard3d");
const pubCardScene = document.getElementById("pubCardScene");
let activePublicProfile = null;

function setPubCardFlipped(flipped) {
  pubCard3d.classList.toggle("is-flipped", flipped);
}

pubCardScene.addEventListener("click", () => setPubCardFlipped(!pubCard3d.classList.contains("is-flipped")));
pubCardScene.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    setPubCardFlipped(!pubCard3d.classList.contains("is-flipped"));
  }
});
document.getElementById("pubFlipHintBtn").addEventListener("click", () => {
  setPubCardFlipped(!pubCard3d.classList.contains("is-flipped"));
});

function toE164Dial(phoneRaw) {
  const trimmed = (phoneRaw || "").trim();
  if (trimmed.startsWith("+")) {
    return "+" + trimmed.replace(/\D/g, "");
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits;
}

function downloadVCard(profile) {
  if (!profile) return;
  const fullName = (profile.name || "Contact").trim();
  const parts = fullName.split(/\s+/);
  const firstName = parts[0] || fullName;
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : "";
  const dial = toE164Dial(profile.phone);
  const cardUrl = `https://dbcard.page/${profile.displaySlug || "Card"}`;

  const esc = (s) => String(s || "").replace(/\r?\n/g, " ").replace(/([,;\\])/g, "\\$1");
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${esc(lastName)};${esc(firstName)};;;`,
    `FN:${esc(fullName)}`,
  ];
  if (profile.businessName) lines.push(`ORG:${esc(profile.businessName)}`);
  if (profile.role) lines.push(`TITLE:${esc(profile.role)}`);
  if (dial) lines.push(`TEL;TYPE=CELL,VOICE:${dial}`);
  if (profile.email) lines.push(`EMAIL;TYPE=INTERNET:${esc(profile.email)}`);
  lines.push(`URL:${cardUrl}`);
  if (profile.website && profile.website !== cardUrl) {
    lines.push(`URL:${profile.website}`);
  }
  lines.push("END:VCARD");

  const blob = new Blob([lines.join("\r\n")], { type: "text/vcard;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = `${profile.displaySlug || "contact"}.vcf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}

document.getElementById("pubSaveContactBtn").addEventListener("click", () => {
  downloadVCard(activePublicProfile);
});

// ============================================================================
// v2.12 — YouTube / Spotify-Style Share Bottom Sheet
// ============================================================================
const shareSheetBackdrop = document.getElementById("shareSheetBackdrop");
const shareInlineQrWrap = document.getElementById("shareInlineQrWrap");
const shareCopyTileLabel = document.getElementById("shareCopyTileLabel");
const shareUrlCopyBtn = document.getElementById("shareUrlCopyBtn");
let activeSharePayload = {
  name: "Jackson Holloway",
  displaySlug: "JacksonHolloway",
  url: "https://dbcard.page/JacksonHolloway",
};
let shareCopyResetTimer = null;

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function flashShareCopiedState() {
  clearTimeout(shareCopyResetTimer);
  shareCopyTileLabel.textContent = "Copied! ✓";
  shareUrlCopyBtn.textContent = "Copied ✓";
  shareUrlCopyBtn.classList.add("is-copied");
  shareCopyResetTimer = setTimeout(() => {
    shareCopyTileLabel.textContent = "Copy Link";
    shareUrlCopyBtn.textContent = "Copy";
    shareUrlCopyBtn.classList.remove("is-copied");
  }, 2000);
}

function openShareSheetFor({ name, displaySlug }) {
  const cleanName = (name || "Contact").trim();
  const slug = (displaySlug || pascalFromName(cleanName) || "Card").trim();
  const shareUrl = `https://dbcard.page/${slug}`;
  const shareMessage = `${cleanName}'s digital business card: ${shareUrl}`;

  activeSharePayload = { name: cleanName, displaySlug: slug, url: shareUrl, text: shareMessage };

  document.getElementById("shareSheetTitle").textContent = `Share ${cleanName}'s Card`;
  document.getElementById("shareSheetSub").textContent = `dbcard.page/${slug}`;
  document.getElementById("shareUrlBarText").textContent = shareUrl;

  // Cross-platform SMS body URI (?&body= works cleanly across both iOS Messages and Android Google Messages)
  document.getElementById("shareSmsTileBtn").href = `sms:?&body=${encodeURIComponent(shareMessage)}`;
  document.getElementById("shareEmailTileBtn").href =
    `mailto:?subject=${encodeURIComponent(`${cleanName} — Digital Business Card`)}&body=${encodeURIComponent(
      `Here is ${cleanName}'s contact card:\n\n${shareUrl}`,
    )}`;

  document.getElementById("shareInlineQrSvg").innerHTML = renderQrSvg(shareUrl, {
    dark: "#111111",
    light: "#ffffff",
    margin: 1,
  });
  shareInlineQrWrap.hidden = true;

  const nativeBtn = document.getElementById("shareNativeTileBtn");
  nativeBtn.hidden = typeof navigator.share !== "function";

  clearTimeout(shareCopyResetTimer);
  shareCopyTileLabel.textContent = "Copy Link";
  shareUrlCopyBtn.textContent = "Copy";
  shareUrlCopyBtn.classList.remove("is-copied");

  shareSheetBackdrop.hidden = false;
}

function closeShareSheet() {
  shareSheetBackdrop.hidden = true;
}

document.getElementById("pubShareCardBtn").addEventListener("click", () => {
  const prof = activePublicProfile || SEEDED_PUBLIC_CARDS.jacksonholloway;
  openShareSheetFor({
    name: prof.name,
    displaySlug: prof.displaySlug || pascalFromName(prof.name),
  });
});

document.getElementById("previewShareCardBtn").addEventListener("click", () => {
  const draft = loadSavedDraft();
  const hasDraft = Boolean(draft && draft.name);
  const themeDef = THEMES[styleState.theme] || THEMES.minimalist;
  const name = hasDraft ? draft.name : themeDef.defaults.name;
  const slug = hasDraft
    ? draft.displaySlug || pascalFromName(draft.name)
    : pascalFromName(themeDef.defaults.name);
  openShareSheetFor({ name, displaySlug: slug });
});

document.getElementById("closeShareSheetBtn").addEventListener("click", closeShareSheet);
shareSheetBackdrop.addEventListener("click", (e) => {
  if (e.target === shareSheetBackdrop) closeShareSheet();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !shareSheetBackdrop.hidden) {
    closeShareSheet();
  }
});

document.getElementById("shareCopyTileBtn").addEventListener("click", async () => {
  await copyTextToClipboard(activeSharePayload.url);
  flashShareCopiedState();
});

shareUrlCopyBtn.addEventListener("click", async () => {
  await copyTextToClipboard(activeSharePayload.url);
  flashShareCopiedState();
});

document.getElementById("shareQrTileBtn").addEventListener("click", () => {
  shareInlineQrWrap.hidden = !shareInlineQrWrap.hidden;
});

document.getElementById("shareNativeTileBtn").addEventListener("click", async () => {
  if (typeof navigator.share !== "function") return;
  try {
    await navigator.share({
      title: `${activeSharePayload.name} — dBCard`,
      text: `${activeSharePayload.name}'s digital business card`,
      url: activeSharePayload.url,
    });
  } catch {
    // user cancelled OS share sheet
  }
});

document.getElementById("shareGetOwnBtn").addEventListener("click", (e) => {
  e.preventDefault();
  closeShareSheet();
  openCreateStep({ pushRoute: true });
});

function humanizeSlugAsName(slugStr) {
  return (slugStr || "Card")
    .replace(/[_.-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

function resolvePublicCardProfile(rawSegment) {
  const cleanedSeg = cleanDisplaySlug(rawSegment);
  const alnumLookup = cleanedSeg.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const exactLookup = normalizeLookupSlug(cleanedSeg);
  const draft = loadSavedDraft();

  if (draft && draft.name) {
    const draftDisplay = draft.displaySlug || pascalFromName(draft.name);
    const draftExact = normalizeLookupSlug(draftDisplay);
    const draftAlnum = draftExact.replace(/[^a-z0-9]+/g, "");
    if (exactLookup === draftExact || alnumLookup === draftAlnum) {
      const seeded = SEEDED_PUBLIC_CARDS[alnumLookup];
      const hasDraftLinks = Array.isArray(draft.links) && draft.links.length > 0;
      return {
        ...draft,
        displaySlug: draftDisplay,
        theme: draft.theme && THEMES[draft.theme] ? draft.theme : (seeded?.theme || "minimalist"),
        layout: draft.layout || seeded?.layout || "hero",
        cardOrientation: draft.cardOrientation || seeded?.cardOrientation || "portrait",
        links: hasDraftLinks ? draft.links : (seeded?.links || []),
      };
    }
  }

  if (SEEDED_PUBLIC_CARDS[alnumLookup]) {
    return { ...SEEDED_PUBLIC_CARDS[alnumLookup] };
  }

  // Fallback preview for any arbitrary /FirstnameLastname tested locally
  const fallbackName = humanizeSlugAsName(cleanedSeg);
  const canonical = pascalFromName(fallbackName) || cleanedSeg || "Demo";
  return {
    slug: exactLookup || "demo",
    displaySlug: canonical,
    name: fallbackName,
    role: THEMES.minimalist.defaults.role,
    businessName: "",
    phone: THEMES.minimalist.defaults.phone,
    email: "",
    website: "",
    theme: "tech_prism",
    layout: "corner",
    links: THEMES.minimalist.defaults.links,
  };
}

function buildLivePublicLinkEl(linkObj) {
  const a = document.createElement("a");
  a.className = "dbc-btn";
  const href = linkObj.url || "#";
  a.href = href;
  if (/^https?:\/\//i.test(href)) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  a.innerHTML = `
    <span class="dbc-btn-left">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
      <span></span>
    </span>
    <span class="dbc-btn-meta">↗</span>
  `;
  a.querySelector(".dbc-btn-left span").textContent = linkObj.label || "Website";
  return a;
}

async function openPublicCardStep(rawSegment, { pushRoute = false, wantsEdit = false } = {}) {
  const cleanedSeg = cleanDisplaySlug(rawSegment);
  const exactLookup = normalizeLookupSlug(cleanedSeg);
  let profile = resolvePublicCardProfile(rawSegment);

  // Render immediate local/cached fallback first so there is zero blank delay, then hydrate from live Firestore
  const applyProfileToPublicDom = (prof) => {
    const params = new URLSearchParams(window.location.search);
    const overrideTheme = params.get("theme");
    const overrideLayout = params.get("layout");
    const overrideOrientation = params.get("orientation");
    if (overrideTheme && THEMES[overrideTheme]) {
      prof.theme = overrideTheme;
    }
    if (overrideLayout && ["hero", "corner", "type"].includes(overrideLayout)) {
      prof.layout = overrideLayout;
    }
    if (overrideOrientation && ["landscape", "portrait"].includes(overrideOrientation)) {
      prof.cardOrientation = overrideOrientation;
    }

    activePublicProfile = prof;
    setPubCardFlipped(false);

    const themeKey = prof.theme && THEMES[prof.theme] ? prof.theme : "gen_multijack";
    const themeDef = THEMES[themeKey];
    const layout = prof.layout || "corner";

    pubViewport.dataset.theme = themeKey;
    pubViewport.dataset.scheme = themeDef.scheme;
    pubViewport.dataset.layout = layout;
    pubViewport.dataset.orientation =
      prof.cardOrientation === "landscape" ? "landscape" : "portrait";

    const scale = (Number(prof.photoZoom) || 100) / 100;
    const posY = `${Number.isFinite(Number(prof.photoPosY)) ? prof.photoPosY : 22}%`;
    const cardZoom = (Number(prof.customCardZoom) || 100) / 100;
    pubViewport.style.setProperty("--photo-zoom", String(scale));
    pubViewport.style.setProperty("--photo-pos-y", posY);
    pubViewport.style.setProperty("--custom-card-fit", prof.customCardFit === "contain" ? "contain" : "cover");
    pubViewport.style.setProperty("--custom-card-zoom", String(cardZoom));

    const biz = (prof.businessName || prof.brokerage || "").trim();
    const heroBizEl = document.getElementById("pubCardHeroBrokerage");
    const topBizEl = document.getElementById("pubCardBrokerage");
    const backBizEl = document.getElementById("pubCardBackBrand");
    if (biz) {
      const upper = biz.toUpperCase();
      heroBizEl.textContent = upper;
      heroBizEl.hidden = false;
      topBizEl.textContent = upper;
      backBizEl.textContent = upper;
      backBizEl.hidden = false;
    } else {
      heroBizEl.textContent = "";
      heroBizEl.hidden = true;
      topBizEl.textContent = "";
      backBizEl.textContent = "";
      backBizEl.hidden = true;
    }

    const pubCustomArt = document.getElementById("pubCardCustomArt");
    if (prof.door === "upload" && prof.customCardDataUrl) {
      pubCustomArt.innerHTML = "";
      const img = document.createElement("img");
      img.src = prof.customCardDataUrl;
      img.alt = prof.name || "Business card";
      pubCustomArt.appendChild(img);
      pubCustomArt.hidden = false;
    } else {
      pubCustomArt.innerHTML = "";
      pubCustomArt.hidden = true;
    }

    const usesPhoto = layout === "hero" || layout === "corner";
    const hasPhoto = usesPhoto && Boolean(prof.photoDataUrl);
    const pubAvatar = document.getElementById("pubCardAvatar");
    const pubHero = document.getElementById("pubCardHeroContent");
    if (hasPhoto) {
      pubAvatar.innerHTML = "";
      const avImg = document.createElement("img");
      avImg.src = prof.photoDataUrl;
      avImg.alt = prof.name || "";
      pubAvatar.appendChild(avImg);

      pubHero.innerHTML = "";
      const heroImg = document.createElement("img");
      heroImg.src = prof.photoDataUrl;
      heroImg.alt = prof.name || "";
      pubHero.appendChild(heroImg);
    } else {
      pubAvatar.textContent = getInitials(prof.name);
      pubHero.innerHTML = HERO_PORTRAIT_SVG;
    }

    document.getElementById("pubCardName").textContent = prof.name;

    const roleEl = document.getElementById("pubCardRole");
    const roleText = (prof.role || "").trim();
    roleEl.textContent = roleText;
    roleEl.hidden = !roleText;

    const phoneRow = document.getElementById("pubCardPhoneRow");
    document.getElementById("pubCardPhone").textContent = prof.phone || "";
    phoneRow.hidden = !prof.phone;

    const emailText = (prof.email || "").trim();
    const emailEl = document.getElementById("pubCardEmail");
    emailEl.textContent = emailText;
    emailEl.hidden = !emailText;

    const cleanWeb = (prof.website || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    const webEl = document.getElementById("pubCardWebsite");
    webEl.textContent = cleanWeb;
    webEl.hidden = !cleanWeb;

    document.getElementById("pubCardLegal").textContent = prof.legal || "";

    const displaySlug = prof.displaySlug || pascalFromName(prof.name) || "Card";
    document.getElementById("pubCardBackSlug").textContent = `dbcard.page/${displaySlug}`;
    document.getElementById("pubCardBackQrBox").innerHTML = renderQrSvg(`https://dbcard.page/${displaySlug}`, {
      dark: "#111111",
      light: "#ffffff",
      margin: 1,
    });

    const dial = toE164Dial(prof.phone);
    const callBtn = document.getElementById("pubCallBtn");
    const textBtn = document.getElementById("pubTextBtn");
    const emailBtn = document.getElementById("pubEmailBtn");

    callBtn.href = dial ? `tel:${dial}` : "#";
    callBtn.hidden = !dial;

    const smsBody = prof.smsGreeting ? `?body=${encodeURIComponent(prof.smsGreeting)}` : "";
    textBtn.href = dial ? `sms:${dial}${smsBody}` : "#";
    textBtn.hidden = !dial;

    emailBtn.href = emailText ? `mailto:${emailText}` : "#";
    emailBtn.hidden = !emailText;

    const linksStack = document.getElementById("pubLinksStack");
    linksStack.innerHTML = "";
    (prof.links || []).forEach((l) => linksStack.appendChild(buildLivePublicLinkEl(l)));

    signupCard.hidden = true;
    styleCard.hidden = true;
    signInCard.hidden = true;
    readyCard.hidden = true;
    publicCardSection.hidden = false;
    document.body.classList.add("is-public-card");
    document.title = `${prof.name} — dbcard.page/${displaySlug}`;

    const canonicalPath = `/${displaySlug}${wantsEdit ? "/edit" : ""}${window.location.search || ""}`;
    if (pushRoute) {
      window.history.pushState({ step: "public", slug: displaySlug }, document.title, canonicalPath);
    } else if (window.location.pathname !== `/${displaySlug}` && !wantsEdit) {
      window.history.replaceState({ step: "public", slug: displaySlug }, document.title, canonicalPath);
    }
  };

  applyProfileToPublicDom(profile);
  window.scrollTo({ top: 0, behavior: "instant" });

  // Fetch authoritative live card from Dallas Cloud Firestore
  if (exactLookup && isFirebaseConfigured()) {
    const client = await ensureFirebase();
    if (client) {
      try {
        const snap = await client.getDoc(client.doc(client.db, "cards", exactLookup));
        if (snap.exists()) {
          const cloudData = snap.data();
          slugAvailabilityCache.set(exactLookup, {
            exists: true,
            ownerEmail: String(cloudData.ownerEmail || "").trim().toLowerCase(),
            data: cloudData,
          });
          profile = {
            ...cloudData,
            businessName: cloudData.businessName || cloudData.brokerage || "",
            displaySlug: cloudData.displaySlug || cleanedSeg || pascalFromName(cloudData.name),
          };
          applyProfileToPublicDom(profile);
        }
      } catch (err) {
        console.warn("Live Firestore card read error:", err);
      }
    }
  }

  if (wantsEdit) {
    triggerOwnerCardEdit(profile);
  }
}

function hydrateDraftFromFirestoreCard(card) {
  if (!card) return;
  const mainWebsite = normalizeWebsite(card.website || "");
  const allLinks = Array.isArray(card.links) ? card.links : [];
  const extraLinks = allLinks.filter((l) => !mainWebsite || normalizeWebsite(l.url) !== mainWebsite);
  const merged = {
    ...card,
    slug: card.slug || normalizeLookupSlug(card.displaySlug || card.name),
    displaySlug: card.displaySlug || pascalFromName(card.name),
    businessName: card.businessName || card.brokerage || "",
    website: mainWebsite,
    extraLinks,
    links: allLinks,
    useDifferentDisplayEmail:
      typeof card.useDifferentDisplayEmail === "boolean"
        ? card.useDifferentDisplayEmail
        : Boolean(card.email && card.ownerEmail && card.email.toLowerCase() !== card.ownerEmail.toLowerCase()),
  };
  saveDraft(merged);
  hydrateCreateFormFromDraft();
}

function triggerOwnerCardEdit(cardProfile) {
  const prof = cardProfile || activePublicProfile;
  if (!prof) return;
  const ownerEmail = String(prof.ownerEmail || "").trim().toLowerCase();
  if (ownerEmail && isSlugOwnedByCurrentUser(ownerEmail)) {
    hydrateDraftFromFirestoreCard(prof);
    openStyleStep({ pushRoute: true });
    return;
  }
  pendingEditSlug = prof.displaySlug || prof.slug || "";
  document.body.classList.remove("is-public-card");
  publicCardSection.hidden = true;
  signupCard.hidden = true;
  styleCard.hidden = true;
  readyCard.hidden = true;
  signInCard.hidden = false;
  document.getElementById("signInHeading").textContent = `Edit dbcard.page/${pendingEditSlug}`;
  document.getElementById("signInSubtitle").textContent =
    "Sign in with the owner email or Google account connected to this card.";
  if (ownerEmail) {
    document.getElementById("signInEmail").value = ownerEmail;
  }
  document.getElementById("signInNotice").hidden = true;
}

// Secret Owner Gesture on Public Card Footer: 2-second hold or triple-tap opens Owner Edit invisibly
(() => {
  const footer = document.getElementById("pubCardFooter");
  if (!footer) return;
  let holdTimer = null;
  let tapCount = 0;
  let tapResetTimer = null;

  footer.addEventListener("pointerdown", () => {
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      triggerOwnerCardEdit(activePublicProfile);
    }, 2000);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach((evt) => {
    footer.addEventListener(evt, () => clearTimeout(holdTimer));
  });
  footer.addEventListener("click", (e) => {
    tapCount += 1;
    clearTimeout(tapResetTimer);
    if (tapCount >= 3) {
      e.preventDefault();
      tapCount = 0;
      triggerOwnerCardEdit(activePublicProfile);
      return;
    }
    tapResetTimer = setTimeout(() => {
      tapCount = 0;
    }, 650);
  });
})();

function updateAuthHeaderUI() {
  const signedOutPrompt = document.getElementById("signedOutFooterPrompt");
  const sessionBanner = document.getElementById("authSessionBanner");
  const sessionEmailEl = document.getElementById("authSessionEmail");
  if (!signedOutPrompt || !sessionBanner) return;

  if (currentUser?.email) {
    signedOutPrompt.hidden = true;
    sessionEmailEl.textContent = currentUser.email;
    sessionBanner.hidden = false;
    if (!accountEmailIn.value.trim()) {
      accountEmailIn.value = currentUser.email.trim().toLowerCase();
    }
  } else {
    sessionBanner.hidden = true;
    signedOutPrompt.hidden = false;
  }

  if (!readyCard.hidden) {
    const draft = loadSavedDraft();
    if (draft) refreshReadyPublishUI(draft);
  }
  if (!signupCard.hidden) {
    renderSlugConflictState(currentDisplaySlug());
  }
}

async function ensureFirebase() {
  if (fb) return fb;
  if (!isFirebaseConfigured()) return null;
  if (fbInitPromise) return fbInitPromise;

  fbInitPromise = (async () => {
    try {
      const [{ initializeApp }, authMod, fsMod] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js"),
      ]);
      const app = initializeApp(FIREBASE_CONFIG);
      const auth = authMod.getAuth(app);
      const db = fsMod.getFirestore(app);
      fb = { auth, db, ...authMod, ...fsMod };

      // Complete 1-tap Email Magic Link sign-in if arriving from inbox link
      if (fb.isSignInWithEmailLink(auth, window.location.href)) {
        let email = "";
        try {
          email = window.localStorage.getItem(MAGIC_EMAIL_KEY) || "";
        } catch {
          email = "";
        }
        if (!email) {
          const draft = loadSavedDraft();
          email = draft?.ownerEmail || window.prompt("Confirm your email address to complete sign-in:") || "";
        }
        if (email) {
          try {
            const cred = await fb.signInWithEmailLink(auth, email.trim(), window.location.href);
            currentUser = cred.user;
            try {
              window.localStorage.removeItem(MAGIC_EMAIL_KEY);
            } catch {
              // ignore
            }
            const urlObj = new URL(window.location.href);
            const shouldAutoPublish = urlObj.searchParams.get("publish") === "1";
            urlObj.searchParams.delete("apiKey");
            urlObj.searchParams.delete("oobCode");
            urlObj.searchParams.delete("mode");
            urlObj.searchParams.delete("lang");
            urlObj.searchParams.delete("continueUrl");
            urlObj.searchParams.delete("publish");
            urlObj.searchParams.delete("auth");
            window.history.replaceState({}, document.title, urlObj.pathname + (urlObj.search || ""));

            if (shouldAutoPublish) {
              const draft = loadSavedDraft();
              if (draft && draft.name) {
                renderReadySummary(draft, { autoPublishIfSignedIn: true });
              }
            }
          } catch (err) {
            console.error("Magic link completion error:", err);
          }
        }
      }

      await new Promise((resolve) => {
        let resolved = false;
        fb.onAuthStateChanged(auth, (user) => {
          currentUser = user;
          updateAuthHeaderUI();
          if (!resolved) {
            resolved = true;
            resolve();
          }
        });
      });

      return fb;
    } catch (err) {
      console.error("Firebase SDK load error:", err);
      fbInitPromise = null;
      return null;
    }
  })();

  return fbInitPromise;
}

async function loadOwnedCardAfterSignIn() {
  const client = await ensureFirebase();
  if (!client || !currentUser?.email) return false;
  let candidateSlug = pendingEditSlug;
  if (!candidateSlug) {
    try {
      candidateSlug = window.localStorage.getItem(LAST_SLUG_KEY) || "";
    } catch {
      candidateSlug = "";
    }
  }
  if (!candidateSlug) {
    const draft = loadSavedDraft();
    candidateSlug = draft?.displaySlug || draft?.slug || "";
  }
  const lookup = normalizeLookupSlug(candidateSlug);
  if (!lookup) return false;

  try {
    const snap = await client.getDoc(client.doc(client.db, "cards", lookup));
    if (snap.exists()) {
      const card = snap.data();
      if (isSlugOwnedByCurrentUser(String(card.ownerEmail || "").toLowerCase())) {
        pendingEditSlug = "";
        hydrateDraftFromFirestoreCard(card);
        openStyleStep({ pushRoute: true });
        return true;
      }
    }
  } catch (err) {
    console.warn("Could not hydrate existing card after sign-in:", err);
  }
  return false;
}

function formatFirebaseAuthError(err) {
  const code = err?.code || "";
  if (code === "auth/operation-not-allowed") {
    return "Enable Email Link (passwordless sign-in) under Authentication → Sign-in method → Email/Password in the Firebase Console, or use Continue with Google right above.";
  }
  if (code === "auth/popup-closed-by-user") {
    return "Google sign-in window was closed before finishing.";
  }
  if (code === "auth/unauthorized-domain") {
    return `Add "${window.location.hostname}" under Authentication → Settings → Authorized domains in the Firebase Console.`;
  }
  return err?.message || "Authentication failed. Please try again.";
}

document.getElementById("signOutBtn")?.addEventListener("click", async () => {
  const client = await ensureFirebase();
  if (client) {
    await client.signOut(client.auth);
  }
  currentUser = null;
  updateAuthHeaderUI();
});

document.getElementById("googleSignInBtn").addEventListener("click", async () => {
  const btn = document.getElementById("googleSignInBtn");
  const notice = document.getElementById("signInNotice");
  notice.hidden = true;
  btn.disabled = true;
  try {
    const client = await ensureFirebase();
    if (!client) throw new Error("Firebase is not configured.");
    const provider = new client.GoogleAuthProvider();
    const cred = await client.signInWithPopup(client.auth, provider);
    currentUser = cred.user;
    updateAuthHeaderUI();
    const loadedExisting = await loadOwnedCardAfterSignIn();
    if (!loadedExisting) {
      openCreateStep({ pushRoute: true });
    }
  } catch (err) {
    notice.className = "notice notice--error";
    notice.textContent = formatFirebaseAuthError(err);
    notice.hidden = false;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("readyGooglePublishBtn").addEventListener("click", async () => {
  const btn = document.getElementById("readyGooglePublishBtn");
  btn.disabled = true;
  setPublishStatusBanner("");
  try {
    const client = await ensureFirebase();
    if (!client) throw new Error("Firebase is not configured.");
    const provider = new client.GoogleAuthProvider();
    const cred = await client.signInWithPopup(client.auth, provider);
    currentUser = cred.user;
    const googleEmail = (currentUser.email || "").trim().toLowerCase();

    const draft = loadSavedDraft() || {};
    const prevOwnerEmail = String(draft.ownerEmail || "").trim().toLowerCase();
    const hadSeparatePublicEmail =
      draft.useDifferentDisplayEmail || (draft.email && draft.email.toLowerCase() !== prevOwnerEmail);

    draft.ownerEmail = googleEmail;
    if (!hadSeparatePublicEmail && prevOwnerEmail && prevOwnerEmail !== googleEmail) {
      // Preserve whatever email they originally typed on /Create as their public card display email
      draft.email = prevOwnerEmail;
      draft.useDifferentDisplayEmail = true;
    } else if (!draft.email) {
      draft.email = googleEmail;
    }
    saveDraft(draft);
    hydrateCreateFormFromDraft();
    updateAuthHeaderUI();
    await publishPayloadToFirestore(draft);
  } catch (err) {
    setPublishStatusBanner(formatFirebaseAuthError(err), "error");
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("readyMagicPublishBtn").addEventListener("click", async () => {
  const btn = document.getElementById("readyMagicPublishBtn");
  const draft = loadSavedDraft();
  const email = String(draft?.ownerEmail || "").trim().toLowerCase();
  if (!email) {
    setPublishStatusBanner("Enter an account email on /Create first.", "error");
    return;
  }
  btn.disabled = true;
  try {
    const client = await ensureFirebase();
    if (!client) throw new Error("Firebase is not configured.");
    await client.sendSignInLinkToEmail(client.auth, email, {
      url: `${window.location.origin}/Style?publish=1`,
      handleCodeInApp: true,
    });
    try {
      window.localStorage.setItem(MAGIC_EMAIL_KEY, email);
    } catch {
      // ignore
    }
    setPublishStatusBanner(
      `One-tap publish link sent to ${email}! Tap the link in your email and dbcard.page/${draft.displaySlug} will go live automatically.`,
      "success",
    );
  } catch (err) {
    setPublishStatusBanner(formatFirebaseAuthError(err), "error");
  } finally {
    btn.disabled = false;
  }
});

document.getElementById("publishCloudNowBtn").addEventListener("click", async () => {
  const draft = loadSavedDraft();
  if (draft) {
    await publishPayloadToFirestore(draft);
  }
});

function syncRouteOnLoadOrPop(pushCanonical = false) {
  const trimmedPath = decodeURIComponent(window.location.pathname).replace(/^\/+|\/+$/g, "");
  const segments = trimmedPath ? trimmedPath.split("/") : [];
  const pathLower = (segments[0] || "").toLowerCase();
  const secondLower = (segments[1] || "").toLowerCase();
  hydrateCreateFormFromDraft();

  if (pathLower === "style") {
    if (window.location.pathname !== "/Style") {
      window.history.replaceState({ step: "style" }, "Style — dbcard.page", `/Style${window.location.search || ""}`);
    }
    openStyleStep({ pushRoute: false });
    return;
  }

  if (pathLower === "" || pathLower === "create") {
    if (window.location.pathname !== "/Create") {
      window.history.replaceState({ step: "create" }, "Create — dbcard.page", `/Create${window.location.search || ""}`);
    }
    openCreateStep({ pushRoute: pushCanonical });
    return;
  }

  const firstSeg = segments[0];
  if (firstSeg && !RESERVED_SLUGS.has(firstSeg.toLowerCase())) {
    openPublicCardStep(firstSeg, { pushRoute: false, wantsEdit: secondLower === "edit" });
    return;
  }

  openCreateStep({ pushRoute: pushCanonical });
}

window.addEventListener("popstate", () => syncRouteOnLoadOrPop(false));
syncRouteOnLoadOrPop(false);
ensureFirebase().then(() => {
  const lookup = normalizeLookupSlug(currentDisplaySlug());
  if (lookup && alnumCount(lookup) >= 3 && !RESERVED_SLUGS.has(lookup)) {
    checkSlugAvailabilityLive(lookup);
  }
});

document.getElementById("signInForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = document.getElementById("signInEmail").value.trim().toLowerCase();
  const notice = document.getElementById("signInNotice");
  const submitBtn = document.getElementById("sendMagicLinkBtn");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    notice.className = "notice notice--error";
    notice.textContent = "Please enter a valid email address.";
    notice.hidden = false;
    return;
  }
  submitBtn.disabled = true;
  try {
    const client = await ensureFirebase();
    if (!client) throw new Error("Firebase is not configured.");
    const returnPath = pendingEditSlug ? `/${pendingEditSlug}/edit` : "/Create";
    await client.sendSignInLinkToEmail(client.auth, email, {
      url: `${window.location.origin}${returnPath}?auth=magic`,
      handleCodeInApp: true,
    });
    try {
      window.localStorage.setItem(MAGIC_EMAIL_KEY, email);
    } catch {
      // ignore
    }
    notice.className = "notice notice--success";
    notice.textContent = `Magic sign-in link sent to ${email}! Check your inbox and tap the link to sign in.`;
    notice.hidden = false;
  } catch (err) {
    notice.className = "notice notice--error";
    notice.textContent = formatFirebaseAuthError(err);
    notice.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
});

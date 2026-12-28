// Card Catalog definitions, Hard-Locked Visual Token Guardrails, WCAG Contrast Safety, and Refill Packs.

export const BUTTON_STYLES = [
  {
    key: "clean",
    label: "Gallery Crisp",
    tag: "Standard",
    desc: "Clean 14px tailored pills matched smoothly to your active card stock.",
  },
  {
    key: "glass",
    label: "Smoked Frosted Glass",
    tag: "Catalog",
    desc: "Translucent frosted glass with specular top-edge light and soft depth.",
  },
  {
    key: "architectural",
    label: "Architectural Chamfer",
    tag: "Catalog",
    desc: "Precision 4px corners with a bold left accent rule—drafting-table sharp.",
  },
  {
    key: "metallic",
    label: "Brushed Foil Rim",
    tag: "Catalog",
    desc: "Etched metallic border sheen that catches subtle ambient highlights.",
  },
  {
    key: "tactile",
    label: "Tactile Keycap",
    tag: "Catalog",
    desc: "Raised physical lip with a crisp mechanical press under the thumb.",
  },
];

export const FX_UPGRADES = [
  {
    key: "none",
    label: "Still & Composed",
    tag: "Default",
    desc: "Dead-still, zero-gimmick presentation on load. Moves only when touched.",
  },
  {
    key: "foil",
    label: "Metallic Foil Stamp",
    tag: "Upgrade",
    desc: "Warm metallic sheen across the card trim, border, and monogram ring.",
  },
  {
    key: "polychrome",
    label: "Polychrome Holo Sheen",
    tag: "Signature",
    desc: "Multi-Jack signature iridescent prism reflection reactive to card tilt.",
  },
  {
    key: "spotlight",
    label: "Studio Stage Glow",
    tag: "Upgrade",
    desc: "Soft atmospheric halo behind the card stage and primary contact button.",
  },
];

export const REFILL_DECKS = [
  {
    key: "starter_9",
    label: "Template Starter Kit",
    cards: "9 NFC + QR Cards",
    price: "$149",
    desc: "Hosted dbcard.page/Name + Magic-Link Edit + 9 handcrafted 18pt NFC cards.",
  },
  {
    key: "tuck_36",
    label: "36-Card Tuck-Box Deck",
    cards: "36 NFC + QR Cards",
    price: "$149",
    desc: "Custom CR80 playing-card tuck box loaded with 36 handcrafted 18pt NFC cards.",
  },
  {
    key: "deck_54",
    label: "54-Card Full Deck",
    cards: "54 NFC + QR Cards",
    price: "$199",
    desc: "Full 54-card NFC+QR run for active open houses, showrooms, and job sites.",
  },
  {
    key: "volume_108",
    label: "108-Card Volume Pack",
    cards: "108 NFC + QR Cards",
    price: "$349",
    desc: "Double-deck NFC+QR batch built for high-volume Motor Mile & listing teams.",
  },
  {
    key: "qr_handout_54",
    label: "54 QR-Only Handout Pack",
    cards: "54 QR Print Cards",
    price: "$49",
    desc: "Matching 18pt shop-printed QR cards (no NFC chip) for mass leave-behinds.",
  },
];

export const FONT_PAIRINGS = {
  modern: {
    label: "Modern Geometric (Jakarta + DM Sans)",
    display: '"Plus Jakarta Sans", sans-serif',
    body: '"DM Sans", sans-serif',
  },
  editorial: {
    label: "Editorial Luxury Serif (Cormorant + DM Sans)",
    display: '"Cormorant Garamond", Georgia, serif',
    body: '"DM Sans", sans-serif',
  },
  swiss: {
    label: "Swiss Executive (Inter)",
    display: '"Inter", sans-serif',
    body: '"Inter", sans-serif',
  },
  technical: {
    label: "Architectural Mono (IBM Plex Mono + DM Sans)",
    display: '"IBM Plex Mono", monospace',
    body: '"DM Sans", sans-serif',
  },
};

export const CHARACTER_LIMITS = {
  name: 38,
  role: 48,
  brokerage: 40,
  phone: 24,
  email: 64,
  location: 44,
  legal: 90,
  linkLabel: 36,
  maxLinks: 8,
};

// ============================================================================
// WCAG 2.1 Contrast Safety Guard (Prevents unreadable custom / Gemini tokens)
// ============================================================================
function parseHexRgb(hex) {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(clean)) return null;
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function sanitizeHex(hex, fallback = "") {
  const rgb = parseHexRgb(hex);
  if (!rgb) return fallback;
  return (
    "#" +
    rgb
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toLowerCase()
  );
}

function relativeLuminance([r, g, b]) {
  const chan = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

export function contrastRatio(hexA, hexB) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 1;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export function readableInkFor(bgHex, lightInk = "#f8fafc", darkInk = "#0f172a") {
  const cLight = contrastRatio(bgHex, lightInk);
  const cDark = contrastRatio(bgHex, darkInk);
  return cLight >= cDark ? lightInk : darkInk;
}

export function isLightHex(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return false;
  return relativeLuminance(rgb) > 0.42;
}

// Applies validated Power User / Gemini Brand-Match tokens onto .dbc-viewport without ever breaking contrast
export function applyCustomTokensToViewport(viewportEl, customTokens) {
  const props = [
    "--dbc-bg",
    "--dbc-text",
    "--dbc-muted",
    "--dbc-accent",
    "--dbc-accent-text",
    "--dbc-btn-bg",
    "--dbc-btn-border",
    "--dbc-btn-text",
    "--dbc-card-front",
    "--dbc-card-back",
    "--dbc-card-text",
    "--dbc-card-muted",
    "--dbc-card-back-text",
    "--dbc-card-border",
    "--dbc-font-display",
    "--dbc-font-body",
  ];
  props.forEach((p) => viewportEl.style.removeProperty(p));

  if (!customTokens || typeof customTokens !== "object") return;

  const pageBg = sanitizeHex(customTokens.pageBg);
  const cardFront = sanitizeHex(customTokens.cardFront);
  const cardBack = sanitizeHex(customTokens.cardBack);
  const accent = sanitizeHex(customTokens.accent);
  const fontPair = FONT_PAIRINGS[customTokens.fontPair];

  if (pageBg) {
    const lightPage = isLightHex(pageBg);
    const pageInk = readableInkFor(pageBg, "#f8fafc", "#111827");
    viewportEl.dataset.scheme = lightPage ? "light" : "dark";
    viewportEl.style.setProperty("--dbc-bg", pageBg);
    viewportEl.style.setProperty("--dbc-text", pageInk);
    viewportEl.style.setProperty("--dbc-muted", lightPage ? "#525866" : "#9ca3af");
    viewportEl.style.setProperty(
      "--dbc-btn-bg",
      lightPage ? "rgba(255, 255, 255, 0.88)" : "rgba(255, 255, 255, 0.07)"
    );
    viewportEl.style.setProperty(
      "--dbc-btn-border",
      lightPage ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.16)"
    );
    viewportEl.style.setProperty("--dbc-btn-text", pageInk);
  }

  if (cardFront) {
    const frontLight = isLightHex(cardFront);
    const cardInk = readableInkFor(cardFront, "#f8fafc", "#111827");
    viewportEl.style.setProperty("--dbc-card-front", cardFront);
    viewportEl.style.setProperty("--dbc-card-text", cardInk);
    viewportEl.style.setProperty("--dbc-card-muted", frontLight ? "#525866" : "#a1a8b5");
    viewportEl.style.setProperty(
      "--dbc-card-border",
      frontLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.2)"
    );
  }

  if (cardBack) {
    const backInk = readableInkFor(cardBack, "#f8fafc", "#111827");
    viewportEl.style.setProperty("--dbc-card-back", cardBack);
    viewportEl.style.setProperty("--dbc-card-back-text", backInk);
  }

  if (accent) {
    const accentInk = readableInkFor(accent, "#ffffff", "#0b0f14");
    viewportEl.style.setProperty("--dbc-accent", accent);
    viewportEl.style.setProperty("--dbc-accent-text", accentInk);
  }

  if (fontPair) {
    viewportEl.style.setProperty("--dbc-font-display", fontPair.display);
    viewportEl.style.setProperty("--dbc-font-body", fontPair.body);
  }
}

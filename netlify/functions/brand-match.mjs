import { GoogleGenAI } from "@google/genai";

const BRAND_MATCH_SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description: "One short sentence describing the extracted brand palette and upgraded design choice.",
    },
    buttonStyle: {
      type: "string",
      enum: ["clean", "glass", "architectural", "metallic", "tactile"],
    },
    tokens: {
      type: "object",
      properties: {
        pageBg: { type: "string", description: "6-digit hex color for mobile page backdrop, e.g. #0f172a" },
        cardFront: { type: "string", description: "6-digit hex color for CR80 card front stock, e.g. #faf8f2" },
        cardBack: { type: "string", description: "6-digit hex color for CR80 card back stock, e.g. #111827" },
        accent: { type: "string", description: "6-digit hex brand accent color for primary CTA and trim" },
        fontPair: {
          type: "string",
          enum: ["modern", "editorial", "swiss", "technical"],
        },
      },
      required: ["pageBg", "cardFront", "cardBack", "accent", "fontPair"],
    },
    profile: {
      type: "object",
      properties: {
        name: { type: "string" },
        role: { type: "string" },
        brokerage: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        location: { type: "string" },
        website: { type: "string" },
        ctaLabel: { type: "string" },
      },
    },
  },
  required: ["summary", "buttonStyle", "tokens"],
};

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mime_type: match[1], data: match[2] };
}

export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON payload" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { imageDataUrl, websiteOrNotes } = body || {};
  if (!imageDataUrl && !websiteOrNotes) {
    return new Response(JSON.stringify({ error: "Provide an image or website/brand notes" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    // Picks up GEMINI_API_KEY automatically (or Netlify AI Gateway injected credentials)
    const client = new GoogleGenAI({});

    const inputParts = [
      {
        type: "text",
        text: [
          "You are an executive brand & print designer upgrading a client's existing business card or brand presence into a DBCard.page locked-chassis digital & 18pt CR80 card.",
          "Extract any visible contact details (name, title/role, company/brokerage, phone, email, city/location, website) accurately.",
          "Choose refined 6-digit hex colors (#RRGGBB) for pageBg, cardFront, cardBack, and accent that honor and elevate their brand with high visual contrast, plus the best matching fontPair and buttonStyle.",
          websiteOrNotes ? `Client website / brand notes: ${String(websiteOrNotes).slice(0, 600)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      },
    ];

    const parsedImg = parseDataUrl(imageDataUrl);
    if (parsedImg) {
      inputParts.push({
        type: "image",
        data: parsedImg.data,
        mime_type: parsedImg.mime_type,
      });
    }

    const interaction = await client.interactions.create({
      model: "gemini-4-hydrogen",
      store: false,
      input: inputParts,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: BRAND_MATCH_SCHEMA,
      },
    });

    const parsed = JSON.parse(interaction.output_text || "{}");
    return new Response(JSON.stringify(parsed), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Gemini brand-match error:", err);
    return new Response(JSON.stringify({ error: "Brand scan unavailable" }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }
};

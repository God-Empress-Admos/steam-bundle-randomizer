/* Pages Function /api/search: proxies Steam storefront search and trims the response. */
/* Rows are HTML, parsed defensively; unparseable rows are dropped and counted. */
/* Prices: numeric data-price-final (cents); pre-discount price is text, parsed with currency-aware rules. */
/* Params: term (required, max 80), cc (2-letter, default DE), l (default english), page (default 1). */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=120",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

/* Decode the common HTML entities. */
function decodeEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

/* Parse a formatted price ("4,74€", "¥1,680") into hundredths; `decimals` = shown decimals (0 for JPY/KRW/VND/CLP/IDR); null when ambiguous. */
function parsePriceText(text, decimals) {
  const cleaned = text.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  if (decimals === 0) {
    const n = Number(cleaned.replace(/[.,]/g, ""));
    return Number.isInteger(n) ? n * 100 : null;
  }
  // The last separator is the decimal mark; the others group thousands.
  const dec = Math.max(cleaned.lastIndexOf("."), cleaned.lastIndexOf(","));
  if (dec < 0) return null; // no decimal mark: not a recognized price
  const whole = cleaned.slice(0, dec).replace(/[.,]/g, "");
  const frac = cleaned.slice(dec + 1);
  if (frac.length !== decimals) return null;
  const n = Number(whole) * 10 ** decimals + Number(frac);
  return Number.isInteger(n) ? n : null;
}

export async function onRequest(context) {
  const { request } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const url = new URL(request.url);
  const term = (url.searchParams.get("term") || "").trim();
  const cc = (url.searchParams.get("cc") || "DE").trim().toUpperCase();
  const language = (url.searchParams.get("l") || "english").trim().toLowerCase();
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);

  if (!term) return jsonResponse({ error: "Missing 'term' parameter" }, 400);
  if (term.length > 80) return jsonResponse({ error: "'term' is too long" }, 400);
  if (!/^[A-Z]{2}$/.test(cc)) return jsonResponse({ error: "'cc' must be a 2-letter country code" }, 400);
  // Accept 2-letter codes and full names like "english".
  if (!/^([a-z]{2}(-[a-z]{2})?|english)$/.test(language)) {
    return jsonResponse({ error: "'l' must be a language code like 'english' or 'german'" }, 400);
  }

  const steamUrl =
    "https://store.steampowered.com/search/results/?" +
    new URLSearchParams({ term, cc, l: language, infinite: "1", page: String(page) });

  let res;
  try {
    res = await fetch(steamUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (steam-bundle-randomizer)" },
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return jsonResponse({ error: "Steam is unreachable" }, 502);
  }
  if (!res.ok) return jsonResponse({ error: `Steam responded with ${res.status}` }, 502);

  let data;
  try {
    data = await res.json();
  } catch {
    return jsonResponse({ error: "Steam returned an unexpected response" }, 502);
  }

  // One <a> block per result row; split before every tag, keep the row chunks.
  const rows = (data.results_html || "")
    .split(/(?=<a[\s>])/)
    .filter((row) => row.includes("search_result_row"));

  // No decimal digits for JPY, KRW, VND, CLP, IDR.
  const decimals = ["JP", "KR", "VN", "CL", "ID"].includes(cc) ? 0 : 2;

  const items = [];
  const seen = new Set();
  let hidden = 0;

  for (const row of rows) {
    const appid = Number((row.match(/data-ds-appid="(\d+)"/) || [])[1]);
    const title = decodeEntities((row.match(/<span class="title">([^<]+)<\/span>/) || [])[1] || "");
    if (!appid || !title) continue; // malformed row: ignore entirely

    const price = Number((row.match(/data-price-final="(\d+)"/) || [])[1]);
    // Keep only items with a positive price; the rest are dropped and counted as hidden.
    if (!Number.isInteger(price) || price <= 0) {
      hidden++;
      continue;
    }
    if (seen.has(appid)) continue; // duplicate within the page: ignore
    seen.add(appid);

    const item = { id: appid, name: title, price };

    const image = (row.match(/src="(https:[^"]*capsule_231x87\.jpg[^"]*)"/) || [])[1];
    if (image) item.image = image;

    // The discount percent comes from data-discount; the original price is text, kept only when unambiguous.
    const discount = Number((row.match(/data-discount="(\d+)"/) || [])[1]);
    if (Number.isInteger(discount) && discount > 0) {
      item.discount = discount;
      const original = parsePriceText((row.match(/discount_original_price">([^<]+)</) || [])[1] || "", decimals);
      if (original !== null && original > price) item.initial = original;
    }

    items.push(item);
  }

  return jsonResponse({ items, hidden });
}
/* Steam Bundle Randomizer Worker: static site plus the Steam proxy at /api/*. */
/* /api/search: Steam storefront search, trimmed to priced items. */
/* /api/prices: appdetails price lookup for up to 20 app IDs. */
/* Every other request is served from static assets. */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data, status = 200, cacheSeconds = 120) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${cacheSeconds}`,
      ...CORS_HEADERS,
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

async function handleSearch(request) {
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

async function fetchOneApp(id, cc) {
  const params = new URLSearchParams({
    appids: id,
    cc,
    l: "english",
  });

  const res = await fetch(
    "https://store.steampowered.com/api/appdetails/?" + params,
    {
      headers: { "User-Agent": "steam-bundle-randomizer/1.0 (Cloudflare Worker)" },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`Steam responded with ${res.status}`);
  const data = await res.json();
  const entry = data && data[id];
  if (!entry || !entry.success) return null;
  const d = entry.data;
  // No object: the app has no price data here.
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const po = d.price_overview;
  return {
    // No price_overview: 0 when is_free, else null.
    price: po ? po.final : d.is_free ? 0 : null,
    initial: po ? po.initial : d.is_free ? 0 : null,
    discount: po ? po.discount_percent : 0,
    currency: po ? po.currency : null,
    // header_image, capsule_image as fallback.
    image: d.header_image || d.capsule_image || null,
  };
}

async function fetchSteamPrices(ids, cc) {
  const results = await Promise.allSettled(ids.map((id) => fetchOneApp(id, cc)));
  const prices = {};
  results.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value) prices[ids[i]] = r.value;
  });
  return prices;
}

async function handlePrices(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, 60);
  }

  const url = new URL(request.url);
  const cc = (url.searchParams.get("cc") || "DE").trim().toUpperCase();
  const rawIds = (url.searchParams.get("ids") || "").trim();

  if (!/^[A-Z]{2}$/.test(cc)) {
    return jsonResponse({ error: "'cc' must be a 2-letter country code" }, 400, 60);
  }

  const ids = [...new Set(rawIds.split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return jsonResponse({ error: "Missing 'ids' parameter" }, 400, 60);
  if (ids.length > 20) return jsonResponse({ error: "Too many ids. Max 20 per request." }, 400, 60);
  if (ids.some((id) => !/^\d{1,10}$/.test(id))) {
    return jsonResponse({ error: "'ids' must be comma-separated numeric app IDs" }, 400, 60);
  }

  try {
    const prices = await fetchSteamPrices(ids, cc);
    return jsonResponse({ prices }, 200, 60);
  } catch (err) {
    return jsonResponse({ error: err.message || "Steam is unreachable" }, 502, 60);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/search") return handleSearch(request);
    if (pathname === "/api/prices") return handlePrices(request);
    // Unknown /api paths: JSON 404 instead of the asset fallback.
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};

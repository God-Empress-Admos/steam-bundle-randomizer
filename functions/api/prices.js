/* Pages Function /api/prices: proxies appdetails for a batch of app IDs, extracting only price info. */
/* Params: ids (required, comma-separated, max 20), cc (2-letter, default DE). */
/* One filtered appdetails request per id, fanned out in parallel. */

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
      "Cache-Control": "public, max-age=60",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function fetchOneApp(id, cc) {
  const params = new URLSearchParams({
    appids: id,
    cc,
    l: "english",
    filters: "price_overview",
  });

  const res = await fetch(
    "https://store.steampowered.com/api/appdetails/?" + params,
    {
      headers: { "User-Agent": "steam-bundle-randomizer/1.0 (GitHub Pages)" },
      signal: AbortSignal.timeout(15000),
    }
  );
  if (!res.ok) throw new Error(`Steam responded with ${res.status}`);
  const data = await res.json();
  const entry = data && data[id];
  if (!entry || !entry.success || !entry.data) return null;
  const d = entry.data;
  const po = d.price_overview;
  return {
    // No price_overview: 0 when is_free, else null.
    price: po ? po.final : d.is_free ? 0 : null,
    initial: po ? po.initial : d.is_free ? 0 : null,
    discount: po ? po.discount_percent : 0,
    currency: po ? po.currency : null,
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

export async function onRequest(context) {
  const { request } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const url = new URL(request.url);
  const cc = (url.searchParams.get("cc") || "DE").trim().toUpperCase();
  const rawIds = (url.searchParams.get("ids") || "").trim();

  if (!/^[A-Z]{2}$/.test(cc)) {
    return jsonResponse({ error: "'cc' must be a 2-letter country code" }, 400);
  }

  const ids = [...new Set(rawIds.split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0) return jsonResponse({ error: "Missing 'ids' parameter" }, 400);
  if (ids.length > 20) return jsonResponse({ error: "Too many ids. Max 20 per request." }, 400);
  if (ids.some((id) => !/^\d{1,10}$/.test(id))) {
    return jsonResponse({ error: "'ids' must be comma-separated numeric app IDs" }, 400);
  }

  try {
    const prices = await fetchSteamPrices(ids, cc);
    return jsonResponse({ prices });
  } catch (err) {
    return jsonResponse({ error: err.message || "Steam is unreachable" }, 502);
  }
}
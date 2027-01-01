/* Steam Bundle Randomizer: live Steam search, random bundles within a price range. */
/* Search and prices go through /api/*; on file:// there is no proxy and search is disabled. */

/* ===== Config ===== */
const PROXY_BASE =
  location.protocol === "http:" || location.protocol === "https:" ? "api" : null;
const SEARCH_DEBOUNCE_MS = 300;
const MIN_QUERY = 2;
const PRICE_CHUNK = 20;     // max app IDs per price refresh request
const PRICE_TTL_MS = 10 * 60 * 1000; // cached prices older than this are refetched
const LS_SELECTED = "sbr:selected.v1";
const LS_REGION = "sbr:region";
const LS_SETTINGS = "sbr:settings.v1";

/* Region selector options: [country code, display name, currency]. */
const REGIONS = [
  ["DE", "Germany", "EUR"], ["AT", "Austria", "EUR"], ["BE", "Belgium", "EUR"],
  ["FR", "France", "EUR"], ["ES", "Spain", "EUR"], ["IT", "Italy", "EUR"],
  ["NL", "Netherlands", "EUR"], ["PT", "Portugal", "EUR"], ["FI", "Finland", "EUR"],
  ["IE", "Ireland", "EUR"], ["GR", "Greece", "EUR"], ["LU", "Luxembourg", "EUR"],
  ["SK", "Slovakia", "EUR"], ["EE", "Estonia", "EUR"], ["LV", "Latvia", "EUR"],
  ["LT", "Lithuania", "EUR"], ["SI", "Slovenia", "EUR"], ["CY", "Cyprus", "EUR"],
  ["MT", "Malta", "EUR"], ["HR", "Croatia", "EUR"],
  ["US", "United States", "USD"], ["CA", "Canada", "CAD"], ["GB", "United Kingdom", "GBP"],
  ["AR", "Argentina", "USD"], ["MX", "Mexico", "MXN"], ["BR", "Brazil", "BRL"],
  ["CL", "Chile", "CLP"], ["CO", "Colombia", "COP"], ["CR", "Costa Rica", "CRC"],
  ["PE", "Peru", "PEN"], ["UY", "Uruguay", "UYU"],
  ["CH", "Switzerland", "CHF"], ["PL", "Poland", "PLN"], ["CZ", "Czechia", "EUR"],
  ["SE", "Sweden", "EUR"], ["NO", "Norway", "NOK"], ["DK", "Denmark", "EUR"],
  ["AU", "Australia", "AUD"], ["NZ", "New Zealand", "NZD"],
  ["JP", "Japan", "JPY"], ["KR", "South Korea", "KRW"], ["KZ", "Kazakhstan", "KZT"],
  ["CN", "China", "CNY"], ["HK", "Hong Kong", "HKD"], ["TW", "Tai", "TWD"],
  ["SG", "Singapore", "SGD"], ["MY", "Malaysia", "MYR"], ["TH", "Thailand", "THB"],
  ["PH", "Philippines", "PHP"], ["ID", "Indonesia", "IDR"], ["VN", "Vietnam", "VND"],
  ["IN", "India", "INR"],
  ["TR", "Türkiye", "USD"], ["SA", "Saudi Arabia", "SAR"], ["AE", "United Arab Emirates", "AED"],
  ["QA", "Qatar", "QAR"], ["KW", "Kuwait", "KWD"], ["IL", "Israel", "ILS"],
  ["UA", "Ukraine", "UAH"], ["ZA", "South Africa", "ZAR"],
];

/* selected: Map<appId, game>, prices in cents + pricesFetchedAt epoch ms; persisted. */
let selected = loadSelected();
let region = loadRegion();

/* ===== DOM refs ===== */
const searchWrap      = document.getElementById("searchWrap");
const searchInput     = document.getElementById("searchInput");
const searchResultsEl = document.getElementById("searchResults");
const regionSelect    = document.getElementById("regionSelect");
const selectionCount  = document.getElementById("selectionCount");
const refreshBtn      = document.getElementById("refreshBtn");
const clearBtn        = document.getElementById("clearBtn");
const importBtn       = document.getElementById("importBtn");
const exportBtn       = document.getElementById("exportBtn");
const importFile      = document.getElementById("importFile");
const minPriceInput   = document.getElementById("minPrice");
const maxPriceInput   = document.getElementById("maxPrice");
const countInput      = document.getElementById("count");
const minCountInput   = document.getElementById("minCount");
const biasInput       = document.getElementById("bias");
const biasPreviewEl   = document.getElementById("biasPreview");
const generateBtn     = document.getElementById("generateBtn");
const resetBtn        = document.getElementById("resetBtn");
const messageEl       = document.getElementById("message");
const resultsEl       = document.getElementById("results");
const resultsBar      = document.getElementById("resultsBar");
const showAllBtn      = document.getElementById("showAllBtn");
const bundleTotalEl   = document.getElementById("bundleTotal");
const btLabel         = document.getElementById("btLabel");
const btAmount        = document.getElementById("btAmount");
const btRange         = document.getElementById("btRange");
const btStatus        = document.getElementById("btStatus");

/* ===== Persistence ===== */
function loadSelected() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_SELECTED) || "[]");
    return new Map(arr.filter((g) => g && typeof g.id === "number").map((g) => [g.id, g]));
  } catch {
    return new Map();
  }
}

function saveSelected() {
  try {
    localStorage.setItem(LS_SELECTED, JSON.stringify([...selected.values()]));
  } catch { /* ignore write errors */ }
}

function loadRegion() {
  const saved = localStorage.getItem(LS_REGION);
  return REGIONS.some(([cc]) => cc === saved) ? saved : "DE";
}

/* Settings fields, persisted under their element ids. */
const SETTINGS_FIELDS = [minPriceInput, maxPriceInput, biasInput, minCountInput, countInput];

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || "{}");
    if (!s || typeof s !== "object") return;
    for (const el of SETTINGS_FIELDS) {
      if (typeof s[el.id] === "string") el.value = s[el.id]; // number inputs sanitize bad values to ""
    }
  } catch { /* ignore parse errors */ }
}

function saveSettings() {
  try {
    const s = {};
    for (const el of SETTINGS_FIELDS) s[el.id] = el.value;
    localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
  } catch { /* ignore write errors */ }
}

/* ===== Helpers ===== */
function regionCurrency() {
  const r = REGIONS.find(([cc]) => cc === region);
  return r ? r[2] : "EUR";
}

function formatPrice(cents, currency) {
  if (cents === null || cents === undefined) return "N/A";
  const cur = currency || regionCurrency();
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: cur }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${cur}`;
  }
}

function parsePrice(input) {
  const v = parseFloat(input.value.replace(",", "."));
  if (isNaN(v)) return null;
  return Math.max(0, v);                      // ignore negative entries
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function setMessage(text, isError) {
  messageEl.textContent = text || "";
  messageEl.classList.toggle("error", !!isError);
}

/* Games eligible for bundling: those with a known price. */
function bundleCandidates() {
  return [...selected.values()].filter((g) => typeof g.price === "number");
}

/* Priced games in one currency: the dominant one (the first game's currency). */
function bundlePool() {
  const priced = bundleCandidates();
  const cur = priced.find((g) => g.currency)?.currency || regionCurrency();
  return { cur, games: priced.filter((g) => (g.currency || cur) === cur) };
}

/* ===== Search ===== */
let searchTimer = null;
let searchAbort = null;
let searchSeq = 0;
// Latest successful search, restored when the input is re-focused.
let lastSearch = null;

function hideSearchResults() {
  searchResultsEl.hidden = true;
  searchResultsEl.innerHTML = "";
}

function searchStatus(text) {
  searchResultsEl.innerHTML = "";
  const div = document.createElement("div");
  div.className = "search-status";
  div.textContent = text;
  searchResultsEl.appendChild(div);
  searchResultsEl.hidden = false;
}

async function runSearch(term) {
  if (!PROXY_BASE) return;                    // file:// — no proxy available
  if (searchAbort) searchAbort.abort();
  const ctrl = new AbortController();
  searchAbort = ctrl;
  const seq = ++searchSeq;

  try {
    const res = await fetch(
      `${PROXY_BASE}/search?term=${encodeURIComponent(term)}&cc=${encodeURIComponent(region)}`,
      { signal: ctrl.signal }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (seq !== searchSeq) return;            // stale: a newer search is active
    const hidden = data.hidden || 0;
    lastSearch = { term, items: data.items || [], hidden };
    renderSearchResults(data.items || [], term, hidden);
  } catch (err) {
    if (err.name === "AbortError" || seq !== searchSeq) return;
    searchStatus("Search failed. Check your connection and try again.");
  }
}

function renderSearchResults(items, term, hidden = 0) {
  searchResultsEl.innerHTML = "";
  if (items.length === 0) {
    searchStatus(
      hidden > 0
        ? `No results with a price for “${term}” (${hidden} result${hidden === 1 ? "" : "s"} hidden: no price available).`
        : `No results for “${term}”.`
    );
    return;
  }

  for (const item of items) {
    const isAdded = selected.has(item.id);

    const row = document.createElement("button");
    row.type = "button";
    row.className = "search-row" + (isAdded ? " added" : "");

    if (item.image) {
      const thumb = document.createElement("img");
      thumb.src = item.image;
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.addEventListener("error", () => thumb.remove());
      row.appendChild(thumb);
    }

    const name = document.createElement("span");
    name.className = "sr-name";
    name.textContent = item.name;
    row.appendChild(name);

    const price = document.createElement("span");
    price.className = "sr-price";
    price.textContent = item.price === 0 ? "Free" : formatPrice(item.price, item.currency);
    row.appendChild(price);

    const action = document.createElement("span");
    action.className = "sr-action";
    action.textContent = isAdded ? "✓ In list" : "+ Add";
    row.appendChild(action);

    row.addEventListener("click", () => {
      if (selected.has(item.id)) {
        removeGame(item.id);
      } else {
        addGame({
          id: item.id,
          name: item.name,
          price: item.price,
          initial: item.initial,
          // Prefer the item's discount percent; derive from the initial price if missing.
          discount:
            typeof item.discount === "number"
              ? item.discount
              : item.initial > item.price
                ? Math.round((1 - item.price / item.initial) * 100)
                : 0,
          // Search prices are always in the selected region's currency.
          currency: item.currency || regionCurrency(),
          image: item.image,
          // Timestamp only when a price is present.
          pricesFetchedAt: typeof item.price === "number" ? Date.now() : undefined,
        });
      }
      // Update this row in place; the dropdown stays open.
      const nowAdded = selected.has(item.id);
      row.classList.toggle("added", nowAdded);
      action.textContent = nowAdded ? "✓ In list" : "+ Add";
    });

    searchResultsEl.appendChild(row);
  }
  if (hidden > 0) {
    const note = document.createElement("div");
    note.className = "search-status";
    note.textContent =
      `${hidden} more result${hidden === 1 ? "" : "s"} hidden: no price available.`;
    searchResultsEl.appendChild(note);
  }
  searchResultsEl.hidden = false;
}

/* ===== Selection list ===== */
function addGame(game) {
  selected.set(game.id, game);
  saveSelected();
  renderSelection();
  setMessage(`Added “${game.name}”. ${selected.size} game${selected.size === 1 ? "" : "s"} in your list.`);
}

function removeGame(id) {
  const g = selected.get(id);
  selected.delete(id);
  saveSelected();
  renderSelection();
  if (g) setMessage(`Removed “${g.name}”. ${selected.size} game${selected.size === 1 ? "" : "s"} in your list.`);
}

/* Fetch prices, skipping fresh cached ones unless force; stamps pricesFetchedAt; returns failed requests. */
async function refreshPrices(force = false) {
  const now = Date.now();
  const ids = [...selected.values()]
    .filter((g) => force || !g.pricesFetchedAt || now - g.pricesFetchedAt > PRICE_TTL_MS)
    .map((g) => g.id);
  if (ids.length === 0 || !PROXY_BASE) return 0;

  const chunks = [];
  for (let i = 0; i < ids.length; i += PRICE_CHUNK) {
    chunks.push(ids.slice(i, i + PRICE_CHUNK));
  }

  let failures = 0;
  await Promise.all(chunks.map(async (chunk) => {
    try {
      const res = await fetch(`${PROXY_BASE}/prices?ids=${chunk.join(",")}&cc=${encodeURIComponent(region)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      for (const [idStr, p] of Object.entries(data.prices || {})) {
        const g = selected.get(Number(idStr));
        if (!g) continue;
        g.price = p.price;
        g.initial = p.initial;
        g.discount = p.discount;
        g.currency = p.currency;
        if (p.image) g.image = p.image;
        g.pricesFetchedAt = Date.now();
      }
    } catch {
      failures++;
    }
  }));

  saveSelected();
  renderSelection();
  return failures;
}

/* ===== Rendering ===== */
function renderCard(game, opts = {}) {
  const card = document.createElement("article");
  card.className = "card";

  const storeUrl = `https://store.steampowered.com/app/${game.id}/`;

  // Thumbnail: header.jpg first, search-time capsule as fallback.
  const img = document.createElement("img");
  const urls = [
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${game.id}/header.jpg`,
    game.image || null,
  ].filter(Boolean);
  let stage = 0;
  img.src = urls[0];
  img.alt = game.name;
  img.loading = "lazy";
  img.addEventListener("error", () => {
    stage++;
    if (stage < urls.length) {
      img.src = urls[stage];
    } else {
      const fb = document.createElement("div");
      fb.className = "img-fallback";
      fb.textContent = "No image";
      img.replaceWith(fb);
    }
  });

  // Thumbnail links to the Steam page, like the title and button
  const thumbLink = document.createElement("a");
  thumbLink.className = "card-thumb";
  thumbLink.href = storeUrl;
  thumbLink.target = "_blank";
  thumbLink.rel = "noopener noreferrer";
  thumbLink.title = `Open "${game.name}" on the Steam store (new tab)`;
  thumbLink.appendChild(img);

  const body = document.createElement("div");
  body.className = "card-body";

  // Title is a link to the Steam page (same destination as the button below)
  const title = document.createElement("a");
  title.className = "card-title";
  title.href = storeUrl;
  title.target = "_blank";
  title.rel = "noopener noreferrer";
  title.title = `Open "${game.name}" on the Steam store (new tab)`;
  title.textContent = game.name;

  const priceRow = document.createElement("div");
  priceRow.className = "price-row";

  if (game.discount > 0) {
    const badge = document.createElement("span");
    badge.className = "discount-badge";
    badge.textContent = `-${game.discount}%`;
    priceRow.appendChild(badge);
  }

  const priceCol = document.createElement("div");
  priceCol.className = "price-col";

  if (game.discount > 0 && typeof game.initial === "number") {
    const orig = document.createElement("span");
    orig.className = "original-price";
    orig.textContent = formatPrice(game.initial, game.currency);
    priceCol.appendChild(orig);
  }

  const finalPrice = document.createElement("span");
  finalPrice.className = "final-price";
  finalPrice.textContent =
    game.price === null || game.price === undefined
      ? "Not purchasable"
      : game.price === 0
        ? "Free"
        : formatPrice(game.price, game.currency);
  priceCol.appendChild(finalPrice);

  priceRow.appendChild(priceCol);

  const link = document.createElement("a");
  link.className = "store-link";
  link.href = storeUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = `Open "${game.name}" on the Steam store (new tab)`;
  link.textContent = "View on Steam";

  body.append(title, priceRow, link);
  card.append(thumbLink, body);

  // Optional per-card remove button (list view only)
  if (opts.removable) {
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "card-remove";
    removeBtn.textContent = "×";
    removeBtn.title = `Remove "${game.name}" from your list.`;
    removeBtn.setAttribute("aria-label", `Remove ${game.name} from your list`);
    removeBtn.addEventListener("click", () => removeGame(game.id));
    card.appendChild(removeBtn);
  }

  return card;
}

function renderGames(games, opts = {}) {
  resultsEl.innerHTML = "";
  games.forEach((g) => resultsEl.appendChild(renderCard(g, opts)));
}

function renderSelection() {
  selectionCount.textContent =
    selected.size === 0
      ? "No games selected"
      : `${selected.size} game${selected.size === 1 ? "" : "s"} selected`;
  resultsBar.hidden = true; // the full list view replaces any generated bundle

  // List view: show the combined value of everything listed (priced games only)
  const games = [...selected.values()];
  const priced = games.filter((g) => typeof g.price === "number");
  if (games.length === 0) {
    // Empty list: zero in the current region's currency.
    btLabel.textContent = "List total";
    btAmount.textContent = formatPrice(0, regionCurrency());
    btRange.textContent = "";
    btStatus.textContent = "No games in the list";
    btStatus.className = "bt-status";
    bundleTotalEl.hidden = false;
  } else if (priced.length === 0) {
    bundleTotalEl.hidden = true;
  } else {
    // Total via bundlePool(): one currency only.
    const { cur, games: inCur } = bundlePool();
    const totalC = inCur.reduce((sum, g) => sum + g.price, 0);
    const mixed = inCur.length !== priced.length;
    const allPriced = priced.length === games.length;
    btLabel.textContent = "List total";
    btAmount.textContent = formatPrice(totalC, cur);
    btRange.textContent = "";
    btStatus.textContent = mixed
      ? `${inCur.length} in ${cur}, ${priced.length - inCur.length} in another currency`
      : allPriced
        ? "All games priced"
        : `${priced.length} of ${games.length} games priced`;
    btStatus.className = "bt-status " + (allPriced && !mixed ? "ok" : "warn");
    bundleTotalEl.hidden = false;
  }

  renderGames(games, { removable: true });
  updateBiasPreview(); // list changes affect the reachability checks
}

/* Every conflict between the settings and the selected list. */
function settingsConflicts() {
  const conflicts = [];
  let min = parsePrice(minPriceInput);
  let max = parsePrice(maxPriceInput);
  if (min === null) min = 0;

  const minC = Math.round(min * 100);
  const maxC = max === null ? Infinity : Math.round(max * 100);

  // Inverted range: generate() refuses it, so report it and stop.
  if (max !== null && min > max) {
    conflicts.push("minimum above maximum");
    return conflicts;
  }

  const { games: pool } = bundlePool();
  const pricedCount = pool.length;

  const countRaw = parseInt(countInput.value, 10);
  const minCountRaw = parseInt(minCountInput.value, 10);
  const minCount = isNaN(minCountRaw) ? 1 : Math.max(1, minCountRaw);
  const maxCount = isNaN(countRaw) ? null : Math.max(1, Math.min(countRaw, pricedCount));

  // Reachable maximum: priciest games fitting under max, within the count cap.
  const fitting = pool.filter((g) => g.price <= maxC).sort((a, b) => b.price - a.price);
  const reachPool = maxCount === null ? fitting : fitting.slice(0, maxCount);
  const reachableC = reachPool.reduce((sum, g) => sum + g.price, 0);

  const aimRaw = parsePrice(biasInput);
  const targetC = aimRaw === null ? null : Math.round(aimRaw * 100);
  if (targetC !== null && targetC < minC) {
    conflicts.push("aim below minimum");
  }
  if (targetC !== null && maxC !== Infinity && targetC > maxC) {
    conflicts.push("aim above maximum");
  }
  if (pricedCount > 0 && targetC !== null && targetC > reachableC) {
    conflicts.push("aim above what your list can reach");
  }

  if (!isNaN(minCountRaw) && !isNaN(countRaw) && minCountRaw > countRaw) {
    conflicts.push("minimum games above games to pick");
  }
  if (pricedCount > 0 && minCount > pricedCount) {
    conflicts.push("minimum games above the priced games in your list");
  }
  if (pricedCount > 0 && minC > reachableC) {
    conflicts.push("minimum above what your list can reach");
  }

  return conflicts;
}

/* Live "Target: ..." line: red conflicts, blue target info while consistent. */
function updateBiasPreview() {
  const el = biasPreviewEl;

  const conflicts = settingsConflicts();
  if (conflicts.length > 0) {
    el.textContent =
      (conflicts.length === 1 ? "Conflict: " : "Conflicts: ") + conflicts.join("; ");
    el.classList.add("error");
    return;
  }
  el.classList.remove("error");

  const aim = parsePrice(biasInput);
  if (aim === null) {
    el.textContent = "No target: the bundle size is random, between 1 game and your whole list";
    return;
  }

  // Shown exactly as entered; a below-minimum aim is already a reported conflict.
  el.textContent = `Target: ${formatPrice(Math.round(aim * 100))}`;
}

/* Bundle within maxC/maxCount caps; target=null → random size, else fill toward the aim, then top up toward minC. */
function makeBundle(pool, minC, maxC, minCount, maxCount, target) {
  const shuffled = shuffle(pool);
  const bundle = [];
  const inBundle = new Set();
  let total = 0;
  const room = () => maxCount === null || bundle.length < maxCount;
  const noTarget = target === null;

  if (noTarget) {
    // Random size between floor and cap, then that many games within maxC.
    const fitting = shuffled.filter((g) => g.price <= maxC);
    const hi = maxCount === null ? fitting.length : Math.min(maxCount, fitting.length);
    const lo = Math.min(Math.max(1, minCount), hi);
    const k = lo + Math.floor(Math.random() * (hi - lo + 1));
    let taken = 0;
    for (const g of fitting) {
      if (taken >= k) break;
      if (total + g.price > maxC) continue;          // over the max, skip
      bundle.push(g);
      inBundle.add(g);
      total += g.price;
      taken++;
    }
  } else {
    for (const g of shuffled) {
      if (total + g.price > maxC) continue;          // over the max, skip
      const fillingCore = total < target && room();  // fill toward the target, within the count cap
      const randomExtra = bundle.length > 0
        && total >= minC
        && Math.random() < 0.3;
      if (room() && (fillingCore || randomExtra || bundle.length === 0)) {
        bundle.push(g);
        inBundle.add(g);
        total += g.price;
      }
    }
  }

  // Hard floor: still below the minimum, so add anything else that fits.
  if (total < minC) {
    for (const g of shuffled) {
      if (!room()) break;
      if (inBundle.has(g) || total + g.price > maxC) continue;
      bundle.push(g);
      inBundle.add(g);
      total += g.price;
      if (total >= minC) break;
    }
  }

  // Minimum-count floor: top up toward minCount, within maxC and the cap.
  if (bundle.length < minCount) {
    for (const g of shuffled) {
      if (bundle.length >= minCount || !room()) break;
      if (inBundle.has(g) || total + g.price > maxC) continue;
      bundle.push(g);
      inBundle.add(g);
      total += g.price;
    }
  }

  return { bundle, total, meetsMin: bundle.length >= minCount };
}

/* Pull a target-mode bundle closer to the aim: swaps/removals/additions, each strictly reducing |total - target|. */
function refineToward(bundle, total, target, minC, maxC, minCount, maxCount, pool) {
  const inside = new Set(bundle);
  const out = pool.filter((g) => !inside.has(g));
  const cur = bundle.slice();
  let curTotal = total;
  const dist = () => Math.abs(curTotal - target);
  const room = () => maxCount === null || cur.length < maxCount;

  for (let pass = 0; pass < 4; pass++) {
    let improved = false;

    // Swaps: replace one bundled game with a non-bundled one
    for (let i = 0; i < cur.length && !improved; i++) {
      for (const h of out) {
        const nt = curTotal - cur[i].price + h.price;
        if (nt < minC || nt > maxC) continue;
        if (Math.abs(nt - target) < dist()) {
          out.push(cur[i]);
          out.splice(out.indexOf(h), 1);
          cur[i] = h;
          curTotal = nt;
          improved = true;
          break;
        }
      }
    }
    if (improved) continue; // restart passes after a structural change

    // Removals: drop a game when that lands closer to the target
    if (cur.length > minCount) {
      for (let i = 0; i < cur.length; i++) {
        const nt = curTotal - cur[i].price;
        if (nt < minC) continue;
        if (Math.abs(nt - target) < dist()) {
          out.push(cur[i]);
          cur.splice(i, 1);
          curTotal = nt;
          improved = true;
          break;
        }
      }
      if (improved) continue;
    }

    // Additions: within the count cap
    if (!improved && room()) {
      for (const h of out) {
        const nt = curTotal + h.price;
        if (nt < minC || nt > maxC) continue;
        if (Math.abs(nt - target) < dist()) {
          out.splice(out.indexOf(h), 1);
          cur.push(h);
          curTotal = nt;
          improved = true;
          break;
        }
      }
    }

    if (!improved) break;
  }

  return { bundle: cur, total: curTotal };
}

/* ===== Main action ===== */
function generate() {
  const { cur, games: pool } = bundlePool();
  resultsBar.hidden = true;
  bundleTotalEl.hidden = true;

  if (selected.size === 0) {
    resultsEl.innerHTML = "";
    setMessage("Your list is empty. Search for games above and add them first.", true);
    renderSelection(); // the empty list keeps its zero total visible
    return;
  }
  if (pool.length === 0) {
    resultsEl.innerHTML = "";
    setMessage("None of the games in your list have a price. Hit “Refresh prices” and try again.", true);
    return;
  }

  let min = parsePrice(minPriceInput);
  let max = parsePrice(maxPriceInput);

  if (min === null) min = 0;
  if (max === null) max = Infinity;

  // Inverted range: refuse to generate.
  if (min > max) {
    resultsEl.innerHTML = "";
    setMessage(
      `Minimum (${formatPrice(Math.round(min * 100), cur)}) is above maximum (${formatPrice(Math.round(max * 100), cur)}). Adjust the range and try again.`,
      true
    );
    return;
  }

  const minC = Math.round(min * 100);
  const maxC = max === Infinity ? Infinity : Math.round(max * 100);
  const rangeTxt = `${formatPrice(minC, cur)} – ${max === Infinity ? "Any" : formatPrice(maxC, cur)}`;

  // Aim used exactly as entered; no aim → random bundle size within the limits.
  const aimRaw = parsePrice(biasInput);
  const targetC = aimRaw === null ? null : Math.round(aimRaw * 100);

  const countRaw = parseInt(countInput.value, 10);
  const maxCount = isNaN(countRaw) ? null : Math.max(1, Math.min(countRaw, pool.length));
  const minCountRaw = parseInt(minCountInput.value, 10);
  const minCount = isNaN(minCountRaw) ? 1 : Math.max(1, minCountRaw);

  if (maxCount !== null && minCount > maxCount) {
    resultsEl.innerHTML = "";
    setMessage(`Minimum games (${minCount}) is greater than Games to pick (${maxCount}). Adjust the two and try again.`, true);
    return;
  }
  if (minCount > pool.length) {
    resultsEl.innerHTML = "";
    setMessage(
      `Your list has only ${pool.length} priced game${pool.length === 1 ? "" : "s"}, so a minimum of ${minCount} is not possible.`,
      true
    );
    return;
  }

  // On-target band: within 5% of the aim, never tighter than 50 cents.
  const aimTol = targetC === null ? 0 : Math.max(50, Math.round(targetC * 0.05));

  // Up to 40 arrangements: best near the aim, else first reaching minC; fallback keeps the best when none qualify.
  let result = null;
  let bestNear = null;
  let fallback = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    let r = makeBundle(pool, minC, maxC, minCount, maxCount, targetC);
    if (r.bundle.length === 0) break;               // nothing fits at all — give up early
    if (targetC !== null) {
      r = refineToward(r.bundle, r.total, targetC, minC, maxC, minCount, maxCount, pool);
    }
    if (r.bundle.length < minCount) continue;       // too few games — try another arrangement
    if (targetC === null) {
      if (!fallback || r.total > fallback.total) fallback = r;
      if (r.total >= minC) { result = r; break; }
      continue;
    }
    const dev = Math.abs(r.total - targetC);
    if (r.total >= minC) {
      if (!bestNear || dev < bestNear.dev) bestNear = { r, dev };
      if (dev <= aimTol) break;
    } else if (!fallback || r.total > fallback.total) {
      fallback = r;
    }
  }

  // With an aim, fall back to the in-range bundle closest to it.
  if (targetC !== null && !result && bestNear) result = bestNear.r;

  if (!result && !fallback) {
    resultsEl.innerHTML = "";
    // Status lines explain conflicts; here only report that nothing fits.
    const consistent = settingsConflicts().length === 0;
    setMessage(
      `No bundle possible${consistent ? " despite healthy settings" : ""}: no combination of the ${pool.length} priced game${pool.length === 1 ? "" : "s"} fits the range ${rangeTxt}${minCount > 1 ? ` with at least ${minCount} games` : ""}.`,
      true
    );
    return;
  }
  if (!result) result = fallback;                    // no qualifying bundle: use the fallback

  renderGames(result.bundle);
  resultsBar.hidden = false; // reveal the back-to-list bar

  // Prominent total readout above the cards
  const dev = targetC === null ? 0 : result.total - targetC;
  const aimOff = targetC !== null && Math.abs(dev) > aimTol; // aim missed beyond tolerance
  btLabel.textContent = "Bundle total";
  btAmount.textContent = formatPrice(result.total, cur);
  btRange.textContent =
    `your range: ${rangeTxt}` +
    (targetC === null ? "" : `, aim ${formatPrice(targetC, cur)}`);

  // Status line re-checks the settings (same as the live line); aim results go in the message.
  const conflicts = settingsConflicts();
  if (conflicts.length === 0) {
    btStatus.textContent = "✓ Settings consistent";
    btStatus.className = "bt-status ok";
  } else {
    btStatus.textContent = `Conflicts: ${conflicts.join("; ")}`;
    btStatus.className = "bt-status warn";
  }
  bundleTotalEl.hidden = false;

  // Message carries bundle facts only; settings conflicts live in the status lines.
  const n = result.bundle.length;
  let msg = `${n === 1 ? "Random bundle: 1 game" : `Random bundle: ${n} games`}`;
  let isError = false;
  if (aimOff) {
    const amt = formatPrice(Math.abs(dev), cur);
    const dir = dev > 0 ? "above" : "short of";
    if (result.total < minC && targetC !== minC) {
      msg += `, ${amt} ${dir} your aim and below your minimum of ${formatPrice(minC, cur)}.`;
    } else {
      // Short notice when the aim equals the minimum or the minimum is met.
      msg += `, ${amt} ${dir} your aim.`;
    }
    isError = true;
  } else if (result.total < minC) {
    msg += `, but no combination reaches your minimum of ${formatPrice(minC, cur)}.`;
    isError = true;
  }
  setMessage(msg, isError);
}

/* ===== Reset / clear ===== */
function reset() {
  minPriceInput.value = "";
  maxPriceInput.value = "";
  countInput.value = "";
  minCountInput.value = "";
  biasInput.value = "";
  saveSettings(); // persist the cleared fields
  updateBiasPreview();
  renderSelection();
  if (selected.size > 0) {
    setMessage(`Showing your ${selected.size} selected game${selected.size === 1 ? "" : "s"}. Set a price range and hit "Generate random list".`);
  } else {
    setMessage("Search for games above, add them to your list, then set a price range and generate a bundle.");
  }
  minPriceInput.focus();
}

function clearList() {
  if (selected.size === 0) return;
  selected.clear();
  saveSelected();
  renderSelection();
  resultsEl.innerHTML = "";
  setMessage("List cleared. Search for games above to start a new list.");
}

/* Export: JSON of ids + names (prices re-fetched on import). Import accepts that format or plain id arrays. */
const EXPORT_FILENAME = "steam-bundle-games.json";

function exportList() {
  if (selected.size === 0) {
    setMessage("Nothing to export. Your list is empty.", true);
    return;
  }
  const data = {
    app: "steam-bundle-randomizer",
    version: 1,
    exportedAt: new Date().toISOString(),
    games: [...selected.values()].map((g) => ({ id: g.id, name: g.name })),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = EXPORT_FILENAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setMessage(`Exported ${selected.size} game${selected.size === 1 ? "" : "s"} as "${EXPORT_FILENAME}".`);
}

function importList(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let parsed;
    try {
      parsed = JSON.parse(reader.result);
    } catch {
      setMessage("Could not read that file. It is not valid JSON.", true);
      return;
    }

    // Accept the exported {games: [...]} shape or a bare array.
    const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.games) ? parsed.games : null;
    if (!entries) {
      setMessage("That file does not contain a game list. Expected a JSON file exported from this site.", true);
      return;
    }

    let added = 0;
    let duplicates = 0;
    let invalid = 0;
    for (const entry of entries) {
      const rawId = typeof entry === "object" && entry !== null ? entry.id ?? entry.appid : entry;
      const id = typeof rawId === "string" ? Number(rawId) : rawId;
      if (!Number.isInteger(id) || id <= 0) {
        invalid++;
        continue;
      }
      if (selected.has(id)) {
        duplicates++;
        continue;
      }
      const name = typeof entry === "object" && entry !== null && typeof entry.name === "string" && entry.name
        ? entry.name
        : `App ${id}`;
      selected.set(id, {
        id,
        name,
        price: null,
        initial: null,
        discount: 0,
        currency: regionCurrency(),
        image: null,
      });
      added++;
    }

    if (added === 0) {
      const why = duplicates > 0
        ? (entries.length === 1
            ? "The 1 entry in that file is already in your list."
            : `All ${entries.length} entries in that file are already in your list.`)
        : `No valid games found in that file${invalid > 0 ? ` (${invalid} invalid entr${invalid === 1 ? "y" : "ies"} skipped)` : ""}.`;
      setMessage(why, true);
      return;
    }

    saveSelected();
    renderSelection();
    const parts = [`${added} new game${added === 1 ? "" : "s"} imported`];
    if (duplicates > 0) parts.push(`${duplicates} already in your list`);
    if (invalid > 0) parts.push(`${invalid} invalid skipped`);
    setMessage(`${parts.join(", ")}. ${PROXY_BASE ? "Refreshing prices…" : "Prices will load once the site is hosted."}`);
    refreshPrices();
  };
  reader.onerror = () => setMessage("Could not read that file.", true);
  reader.readAsText(file);
}

/* Destructive buttons arm on first click (4s window); a second click runs the action, elsewhere/timeout disarms. */
const CONFIRM_TIMEOUT_MS = 4000;
let armedButton = null;

function disarmButton() {
  if (!armedButton) return;
  const btn = armedButton;
  armedButton = null;
  clearTimeout(btn._confirmTimer);
  btn.textContent = btn.dataset.confirmLabel;
  btn.title = btn.dataset.confirmTitle;
  btn.classList.remove("confirming", "caution");
}

function requireConfirm(btn, confirmLabel, action, caution = false) {
  if (armedButton === btn) { // second click while armed: confirmed
    disarmButton();
    action();
    return;
  }
  disarmButton(); // another button is armed: disarm it first
  btn.dataset.confirmLabel = btn.textContent;
  btn.dataset.confirmTitle = btn.title;
  btn.textContent = confirmLabel;
  btn.title = `Click again within ${CONFIRM_TIMEOUT_MS / 1000} seconds to confirm, or click anywhere else to cancel.`;
  btn.classList.add("confirming");
  if (caution) btn.classList.add("caution");
  armedButton = btn;
  btn._confirmTimer = setTimeout(disarmButton, CONFIRM_TIMEOUT_MS);
}

/* ===== Events ===== */
searchInput.addEventListener("input", () => {
  const term = searchInput.value.trim();
  clearTimeout(searchTimer);
  if (term.length < MIN_QUERY) {
    hideSearchResults();
    return;
  }
  searchTimer = setTimeout(() => runSearch(term), SEARCH_DEBOUNCE_MS);
});

// Re-focus restores the last results for the current query, or searches fresh if it changed.
searchInput.addEventListener("focus", () => {
  const term = searchInput.value.trim();
  if (term.length < MIN_QUERY || !searchResultsEl.hidden) return;
  clearTimeout(searchTimer);
  if (lastSearch && lastSearch.term === term) {
    renderSearchResults(lastSearch.items, term, lastSearch.hidden || 0);
  } else {
    runSearch(term);
  }
});

searchInput.addEventListener("keydown", (e) => {
  if (e.isComposing) return; // let IME confirmations pass through untouched
  if (e.key === "Escape") {
    hideSearchResults();
  } else if (e.key === "Enter" && !searchResultsEl.hidden) {
    // Quick-add targets the first NOT-added row.
    const row = [...searchResultsEl.querySelectorAll(".search-row")]
      .find((r) => !r.classList.contains("added"));
    if (row) row.click();
  }
});

document.addEventListener("click", (e) => {
  // Clicking anywhere outside an armed button cancels its confirmation
  if (armedButton && e.target !== armedButton && !armedButton.contains(e.target)) disarmButton();
  if (!searchWrap.contains(e.target)) hideSearchResults();
});

regionSelect.addEventListener("change", () => {
  region = regionSelect.value;
  try { localStorage.setItem(LS_REGION, region); } catch { /* ignore */ }
  lastSearch = null; // cached results are from the previous region
  // Abort in-flight search and close the dropdown.
  if (searchAbort) { searchAbort.abort(); searchAbort = null; }
  hideSearchResults();
  updateBiasPreview();
  if (selected.size === 0) {
    setMessage(`Region set to ${region}. Search results and prices will use this region.`);
    return;
  }
  setMessage(`Region changed. Refreshing prices…`);
  refreshPrices(true).then((failures) => { // refetch all prices for the new region
    setMessage(
      failures > 0
        ? `Prices refreshed for region ${region}, but some games could not be updated.`
        : `Prices updated for region ${region}.`,
      failures > 0
    );
  });
});

refreshBtn.addEventListener("click", () => {
  if (selected.size === 0) {
    setMessage("Nothing to refresh. Your list is empty.", true);
    return;
  }
  setMessage("Refreshing prices…");
  refreshPrices(true).then((failures) => { // force fresh prices
    setMessage(
      failures > 0
        ? `Some prices could not be refreshed. Try again.`
        : `Prices up to date (${region}).`,
      failures > 0
    );
  });
});

clearBtn.addEventListener("click", () => {
  if (selected.size === 0) {
    setMessage("Nothing to clear. Your list is empty.", true);
    return;
  }
  requireConfirm(clearBtn, "Clear list?", clearList);
});
generateBtn.addEventListener("click", generate);
resetBtn.addEventListener("click", () => requireConfirm(resetBtn, "Reset settings?", reset, true));
showAllBtn.addEventListener("click", () => {
  renderSelection(); // full list view, with remove buttons
  setMessage(
    selected.size === 0
      ? "Your list is empty. Search for games above and add them first."
      : `Showing all ${selected.size} game${selected.size === 1 ? "" : "s"} in your list. Use the × on a card to remove a single game.`
  );
});
exportBtn.addEventListener("click", exportList);
importBtn.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", () => {
  const file = importFile.files && importFile.files[0];
  if (file) importList(file);
  importFile.value = ""; // reset the input value
});

SETTINGS_FIELDS.forEach((el) =>
  el.addEventListener("input", () => { updateBiasPreview(); saveSettings(); })
);

SETTINGS_FIELDS.forEach((el) =>
  el.addEventListener("keydown", (e) => { if (e.key === "Enter") generate(); })
);

/* ===== Init ===== */
function init() {
  for (const [cc, name, cur] of REGIONS) {
    const opt = document.createElement("option");
    opt.value = cc;
    opt.textContent = `${name} (${cur})`;
    regionSelect.appendChild(opt);
  }
  regionSelect.value = region;

  loadSettings();
  updateBiasPreview();
  renderSelection();

  if (!PROXY_BASE) {
    setMessage(
      "Search & live prices need the site to be hosted. Open the deployed version to pick games.",
      true
    );
  } else if (selected.size > 0) {
    // Refetch only prices missing or older than the TTL.
    const now = Date.now();
    const staleCount = [...selected.values()].filter(
      (g) => !g.pricesFetchedAt || now - g.pricesFetchedAt > PRICE_TTL_MS
    ).length;
    const loadedTxt = `Loaded ${selected.size} saved game${selected.size === 1 ? "" : "s"}.`;
    if (staleCount === 0) {
      const newest = Math.max(...[...selected.values()].map((g) => g.pricesFetchedAt || 0));
      const mins = Math.floor((now - newest) / 60000);
      setMessage(
        `${loadedTxt} Prices up to date (${region}), cached ${
          mins < 1 ? "less than a minute" : `${mins} minute${mins === 1 ? "" : "s"}`
        } ago.`
      );
    } else {
      setMessage(
        `${loadedTxt} Refreshing ${
          staleCount === selected.size
            ? "prices"
            : `${staleCount} stale price${staleCount === 1 ? "" : "s"}`
        }…`
      );
      refreshPrices().then((failures) => {
        setMessage(
          failures > 0
            ? `Some prices could not be refreshed. Try again.`
            : `Prices up to date (${region}).`,
          failures > 0
        );
      });
    }
  } else {
    setMessage("Search for games above, add them to your list, then set a price range and generate a bundle.");
  }
}

init();

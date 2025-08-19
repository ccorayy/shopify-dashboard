// lib/shopify.js

// ------------------------
// ORDERS (REST)
// ------------------------
export async function fetchOrders({ startISO, endISO, financial_status = "paid" }) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const params = new URLSearchParams({
    limit: "250",
    status: "any",
    created_at_min: startISO,
    created_at_max: endISO,
  });
  if (financial_status && financial_status !== "any") {
    params.set("financial_status", financial_status);
  }

  let url = `https://${shop}/admin/api/${apiVersion}/orders.json?${params}`;
  const orders = [];

  while (true) {
    const res = await fetch(url, { headers: { "X-Shopify-Access-Token": token }, cache: "no-store" });
    if (!res.ok) throw new Error(`Shopify hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    orders.push(...(data.orders || []));

    const link = res.headers.get("link") || res.headers.get("Link");
    if (!link) break;
    const next = link.split(",").map(s => s.trim()).find(s => s.endsWith('rel="next"'));
    if (!next) break;
    const m = next.match(/<([^>]+)>/);
    url = m ? m[1] : null;
    if (!url) break;
  }
  return orders;
}

// ------------------------
// SMALL UTILS
// ------------------------
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const chunk = (arr, n) => { const out = []; for (let i=0;i<arr.length;i+=n) out.push(arr.slice(i,i+n)); return out; };
const toVariantGID = (id) => `gid://shopify/ProductVariant/${id}`;
const toProductGID  = (id) => `gid://shopify/Product/${id}`;

// ------------------------
// GRAPHQL CORE
// ------------------------
async function shopifyGraphQL(query, variables = {}) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const res = await fetch(`https://${shop}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });

  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL hata: ${res.status} ${JSON.stringify(json.errors || json)}`);
  }
  return json.data;
}

// ------------------------
// VARIANT STOCK (REST fallback: inventory_quantity)
// ------------------------
async function fetchVariantQuantitiesMap({ shop, token, apiVersion, variantIds }) {
  const map = new Map(); // variant_id -> inventory_quantity
  const headers = { "X-Shopify-Access-Token": token };

  for (const ids of chunk(variantIds, 250)) {
    const params = new URLSearchParams({ ids: ids.join(","), fields: "id,inventory_quantity" });
    const url = `https://${shop}/admin/api/${apiVersion}/variants.json?${params}`;
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`variants hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    for (const v of (data.variants || [])) map.set(v.id, Number(v.inventory_quantity ?? 0));
  }
  return map;
}

// Ayrı fallback olarak da kullanılabilir
export async function attachInventoryToOrders(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const set = new Set();
  for (const o of orders) for (const li of (o.line_items || [])) if (li?.variant_id) set.add(li.variant_id);
  const ids = Array.from(set);
  if (ids.length === 0) return orders;

  let qtyMap = new Map();
  try {
    qtyMap = await fetchVariantQuantitiesMap({ shop, token, apiVersion, variantIds: ids });
  } catch (e) {
    console.warn("fetchVariantQuantitiesMap hata:", e?.status || "", e?.message || e);
  }

  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.variant_id && qtyMap.has(li.variant_id)) li.in_stock = qtyMap.get(li.variant_id);
      else if (typeof li.in_stock === "undefined") li.in_stock = 0;
      if (!Array.isArray(li.stock_locations)) li.stock_locations = [];
    }
  }
  return orders;
}

// ------------------------
// GRAPHQL (AVAILABLE: InventoryLevel.quantities["available"])
// ------------------------
const STOCK_QUERY = `
  query Stock($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        inventoryItem {
          tracked
          inventoryLevels(first: 250) {
            nodes {
              location { name }
              quantities(names: ["available"]) { name quantity }
            }
          }
        }
      }
    }
  }
`;

async function getAvailableByVariantIdsChunked(variantIds = []) {
  const byVariant = new Map(), byLocation = new Map(), missing = new Set();
  if (!variantIds.length) return { byVariant, byLocation, missing };
  for (const group of chunk(variantIds, 200)) {
    const idsGid = group.map(toVariantGID);
    let data;
    try { data = await shopifyGraphQL(STOCK_QUERY, { ids: idsGid }); }
    catch { group.forEach(id => missing.add(Number(id))); continue; }
    const found = new Set();
    for (const node of (data?.nodes || [])) {
      if (!node?.id) continue;
      const vid = Number(node.id.split("/").pop());
      found.add(vid);
      const tracked = !!node?.inventoryItem?.tracked;
      const levels = node?.inventoryItem?.inventoryLevels?.nodes || [];
      if (!tracked) { missing.add(vid); continue; }
      let total = 0; const locs = [];
      for (const lvl of levels) {
        const q = (lvl.quantities || []).find(x => x.name === "available");
        const qty = q ? Number(q.quantity || 0) : 0;
        total += qty; locs.push({ locationName: lvl.location?.name || "Lokasyon", qty });
      }
      byVariant.set(vid, total); byLocation.set(vid, locs);
    }
    for (const id of group) if (!found.has(Number(id))) missing.add(Number(id));
    await wait(120);
  }
  return { byVariant, byLocation, missing };
}

// ------------------------
// STOCK ENRICH
// ------------------------
export async function attachAvailableStockByVariant(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const set = new Set();
  for (const o of orders) for (const li of (o.line_items || [])) if (li?.variant_id) set.add(li.variant_id);
  const variantIds = Array.from(set);
  if (!variantIds.length) {
    for (const o of orders) for (const li of (o.line_items || [])) {
      if (typeof li.in_stock === "undefined") li.in_stock = 0;
      if (!Array.isArray(li.stock_locations)) li.stock_locations = [];
    }
    return orders;
  }

  let byVariant = new Map(), byLocation = new Map(), missing = new Set();
  try { ({ byVariant, byLocation, missing } = await getAvailableByVariantIdsChunked(variantIds)); }
  catch { missing = new Set(variantIds.map(Number)); }

  if (missing.size > 0) {
    try {
      const restMap = await fetchVariantQuantitiesMap({ shop, token, apiVersion, variantIds: Array.from(missing) });
      for (const [vid, qty] of restMap.entries()) if (!byVariant.has(vid)) byVariant.set(vid, Number(qty ?? 0));
    } catch (e) {
      console.warn("REST fallback hata:", e?.message || e);
      for (const vid of missing) if (!byVariant.has(Number(vid))) byVariant.set(Number(vid), 0);
    }
  }

  for (const o of orders) for (const li of (o.line_items || [])) {
    const vid = li?.variant_id;
    if (!vid) { li.in_stock = 0; li.stock_locations = []; continue; }
    li.in_stock = Number(byVariant.get(vid) || 0);
    li.stock_locations = byLocation.get(vid) || [];
  }
  return orders;
}

// -----------------------------------------------------------
// Stok arama: SKU / Barkod ile available (lokasyon toplamı)
// -----------------------------------------------------------
const SEARCH_STOCK_QUERY = `
  query Variants($q: String!) {
    productVariants(first: 20, query: $q) {
      edges {
        node {
          id
          sku
          barcode
          title
          product { title }
          inventoryItem {
            inventoryLevels(first: 250) {
              nodes {
                location { name }
                quantities(names: ["available"]) { name quantity }
              }
            }
          }
        }
      }
    }
  }
`;

async function searchVariantsWithAvailable(queryStr) {
  const data = await shopifyGraphQL(SEARCH_STOCK_QUERY, { q: queryStr });
  const edges = data?.productVariants?.edges || [];
  const rows = [];
  for (const e of edges) {
    const v = e.node;
    let total = 0; const byLocation = [];
    for (const lvl of v?.inventoryItem?.inventoryLevels?.nodes || []) {
      const q = (lvl.quantities || []).find(x => x.name === "available");
      const qty = q ? Number(q.quantity || 0) : 0;
      total += qty; byLocation.push({ locationName: lvl.location?.name || "Lokasyon", qty });
    }
    rows.push({
      variant_id: v.id.split("/").pop(),
      sku: v.sku || "",
      barcode: v.barcode || "",
      product_title: v.product?.title || "",
      variant_title: v.title || "",
      available_total: total,
      locations: byLocation,
    });
  }
  return rows;
}

export async function searchAvailableBySkuOrBarcode(input) {
  if (!input || !input.trim()) return [];
  const q = input.trim();
  const queries = [`sku:"${q}"`, `barcode:"${q}"`];
  const seen = new Set(); const out = [];
  for (const queryStr of queries) {
    try {
      const rows = await searchVariantsWithAvailable(queryStr);
      for (const r of rows) { const key = r.variant_id; if (!seen.has(key)) { seen.add(key); out.push(r); } }
    } catch (e) { console.warn("searchVariantsWithAvailable hata:", queryStr, e?.message || e); }
  }
  return out;
}

// -----------------------------------------------------------
// Vendor zenginleştirme (line_item.vendor boşsa product->vendor)
// -----------------------------------------------------------
export async function enrichOrdersWithProductVendors(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";
  const headers = { "X-Shopify-Access-Token": token };

  const chunk250 = (arr) => { const out=[]; for (let i=0;i<arr.length;i+=250) out.push(arr.slice(i,i+250)); return out; };

  const productIdsSet = new Set();
  const needVariantProductMap = new Set();
  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.vendor) continue;
      if (li?.product_id) productIdsSet.add(li.product_id);
      else if (li?.variant_id) needVariantProductMap.add(li.variant_id);
    }
  }
  if (!productIdsSet.size && !needVariantProductMap.size) return orders;

  if (needVariantProductMap.size) {
    const varIds = Array.from(needVariantProductMap);
    for (const part of chunk250(varIds)) {
      const params = new URLSearchParams({ ids: part.join(","), fields: "id,product_id" });
      const url = `https://${shop}/admin/api/${apiVersion}/variants.json?${params}`;
      const res = await fetch(url, { headers, cache: "no-store" });
      if (!res.ok) throw new Error(`variants (vendor enrich) hata: ${res.status} ${await res.text()}`);
      const data = await res.json();
      for (const v of (data.variants || [])) if (v?.product_id) productIdsSet.add(v.product_id);
    }
  }

  const productVendorMap = new Map();
  const productIds = Array.from(productIdsSet);
  for (const part of chunk250(productIds)) {
    const params = new URLSearchParams({ ids: part.join(","), fields: "id,vendor" });
    const url = `https://${shop}/admin/api/${apiVersion}/products.json?${params}`;
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`products (vendor enrich) hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    for (const p of (data.products || [])) productVendorMap.set(p.id, p.vendor || "");
  }

  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.vendor) continue;
      const pid = li?.product_id;
      if (pid && productVendorMap.has(pid)) li.vendor = productVendorMap.get(pid) || li.vendor;
    }
  }
  return orders;
}

/* ---------------------------
   Kampanya Serisi (custom.kampanya_seri)
   — sade ve sürüm uyumlu
---------------------------- */

async function fetchVariantToProductMapForSerie({ shop, token, apiVersion, variantIds }) {
  const headers = { "X-Shopify-Access-Token": token };
  const map = new Map();
  for (const ids of chunk(variantIds, 250)) {
    const params = new URLSearchParams({ ids: ids.join(","), fields: "id,product_id" });
    const url = `https://${shop}/admin/api/${apiVersion}/variants.json?${params}`;
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`variants (v->p) hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    for (const v of (data.variants || [])) if (v?.id && v?.product_id) map.set(Number(v.id), Number(v.product_id));
  }
  return map;
}

// Kampanya serileri: edges tabanlı okuma (tekil metafield yok!)
// Parametreli: productNS / variantNS / key
const SERIE_QUERY_EDGES = `
  query SerieEdges($ids: [ID!]!) {
    nodes(ids: $ids) {
      __typename
      ... on Product {
        id
        metafields(first: 250) {
          edges { node { namespace key value } }
        }
      }
      ... on ProductVariant {
        id
        metafields(first: 250) {
          edges { node { namespace key value } }
        }
        product {
          id
          metafields(first: 250) {
            edges { node { namespace key value } }
          }
        }
      }
    }
  }
`;

async function fetchCampaignSerieMapsSimple({
  productIds = [],
  variantIds = [],
  productNS = "custom",
  variantNS = "custom",
  key = "kampanya_seri",
}) {
  const productMap = new Map();
  const variantMap = new Map();

  const idsGID = [
    ...productIds.map(toProductGID),
    ...variantIds.map(toVariantGID),
  ];
  if (!idsGID.length) return { productMap, variantMap };

  for (const part of chunk(idsGID, 100)) {
    const data = await shopifyGraphQL(SERIE_QUERY_EDGES, { ids: part });

    for (const node of (data?.nodes || [])) {
      if (!node?.id) continue;

      if (node.__typename === "Product") {
        const pid = Number(node.id.split("/").pop());
        const edge = (node.metafields?.edges || [])
          .find(e => e?.node?.namespace === productNS && e?.node?.key === key);
        const value = edge?.node?.value?.trim();
        if (value) productMap.set(pid, value);
      }

      if (node.__typename === "ProductVariant") {
        const vid = Number(node.id.split("/").pop());

        // Variant üstündeki metafield
        const vEdge = (node.metafields?.edges || [])
          .find(e => e?.node?.namespace === variantNS && e?.node?.key === key);
        const vValue = vEdge?.node?.value?.trim();
        if (vValue) variantMap.set(vid, vValue);

        // Variant -> Product fallback
        const pid = node.product?.id ? Number(node.product.id.split("/").pop()) : null;
        const pEdge = (node.product?.metafields?.edges || [])
          .find(e => e?.node?.namespace === productNS && e?.node?.key === key);
        const pValue = pEdge?.node?.value?.trim();
        if (pid && pValue && !productMap.has(pid)) productMap.set(pid, pValue);
      }
    }

    await wait(80);
  }

  return { productMap, variantMap };
}

export async function attachCampaignSerieToOrders(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const productIdsSet = new Set();
  const variantIdsSet = new Set();
  const needResolve = [];

  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.variant_id) variantIdsSet.add(Number(li.variant_id));
      if (li?.product_id) productIdsSet.add(Number(li.product_id));
      else if (li?.variant_id) needResolve.push(Number(li.variant_id));
    }
  }

  if (needResolve.length) {
    try {
      const v2p = await fetchVariantToProductMapForSerie({ shop, token, apiVersion, variantIds: needResolve });
      for (const vId of needResolve) {
        const pid = v2p.get(vId);
        if (pid) productIdsSet.add(pid);
      }
    } catch (e) {
      console.warn("variant->product eşleme hatası:", e?.message || e);
    }
  }

  const productIds = Array.from(productIdsSet);
  const variantIds = Array.from(variantIdsSet);
  const KEY = "kampanya_seri";
  const NS = process.env.KAMPANYA_NS || "custom";

  const { productMap, variantMap } = await fetchCampaignSerieMapsSimple({
    productIds, variantIds, productNS: NS, variantNS: NS, key: KEY
  });

  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      const vId = li?.variant_id ? Number(li.variant_id) : null;
      const pId = li?.product_id ? Number(li.product_id) : null;
      li.kampanya_seri = (vId && variantMap.get(vId)) || (pId && productMap.get(pId)) || "";
    }
  }
  return orders;
}

// Kampanya Seri İsim (ör. custom.kampanya_seri_isim) — line_item.kampanya_seri_isim
export async function attachCampaignSerieIsimToOrders(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const productIdsSet = new Set();
  const variantIdsSet = new Set();
  const needResolve = [];

  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.variant_id) variantIdsSet.add(Number(li.variant_id));
      if (li?.product_id) productIdsSet.add(Number(li.product_id));
      else if (li?.variant_id) needResolve.push(Number(li.variant_id));
    }
  }

  // product_id eksikse varyanttan çöz
  if (needResolve.length) {
    try {
      const v2p = await fetchVariantToProductMapForSerie({ shop, token, apiVersion, variantIds: needResolve });
      for (const vId of needResolve) {
        const pid = v2p.get(vId);
        if (pid) productIdsSet.add(pid);
      }
    } catch (e) {
      console.warn("variant->product (isim) eşleme hatası:", e?.message || e);
    }
  }

  const productIds = Array.from(productIdsSet);
  const variantIds = Array.from(variantIdsSet);

  const NS  = process.env.KAMPANYA_SERI_ISIM_NS || process.env.KAMPANYA_NS || "custom";
  const KEY = process.env.KAMPANYA_SERI_ISIM_KEY || "kampanya_seri_isim";

  const { productMap, variantMap } = await fetchCampaignSerieMapsSimple({
    productIds, variantIds, productNS: NS, variantNS: NS, key: KEY
  });

  // Line item'lara yaz (öncelik: varyant -> ürün)
  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      const vId = li?.variant_id ? Number(li.variant_id) : null;
      const pId = li?.product_id ? Number(li.product_id) : null;
      li.kampanya_seri_isim =
        (vId && variantMap.get(vId)) ||
        (pId && productMap.get(pId)) ||
        "";
    }
  }
  return orders;
}

// Türkçe alias'lar
export { attachCampaignSerieToOrders as attachKampanyaSeriToOrders };
export { attachCampaignSerieIsimToOrders as attachKampanyaSeriIsimToOrders };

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
  if (financial_status && financial_status !== "any") params.set("financial_status", financial_status);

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
const chunk = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};
const toVariantGID = (id) => `gid://shopify/ProductVariant/${id}`;

// ------------------------
// GRAPHQL CORE
// ------------------------
async function shopifyGraphQL(query, variables = {}) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const res = await fetch(`https://${shop}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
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
    const params = new URLSearchParams({
      ids: ids.join(","),
      fields: "id,inventory_quantity",
    });
    const url = `https://${shop}/admin/api/${apiVersion}/variants.json?${params}`;
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`variants hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    for (const v of (data.variants || [])) {
      map.set(v.id, Number(v.inventory_quantity ?? 0));
    }
  }
  return map;
}

// (İsterseniz ayrı fallback olarak da kullanabilirsiniz)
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
      if (li?.variant_id && qtyMap.has(li.variant_id)) {
        li.in_stock = qtyMap.get(li.variant_id);
      } else if (typeof li.in_stock === "undefined") {
        li.in_stock = 0;
      }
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

// Güçlü sürüm: 200'lük chunk, tracked kontrolü, bulunamayanlar/missing listesi
async function getAvailableByVariantIdsChunked(variantIds = []) {
  const byVariant = new Map();   // variant_id -> number
  const byLocation = new Map();  // variant_id -> [{locationName, qty}]
  const missing = new Set();     // GraphQL'den sağlanamayanlar (fallback adayı)

  if (!variantIds.length) return { byVariant, byLocation, missing };

  for (const group of chunk(variantIds, 200)) {
    const idsGid = group.map(toVariantGID);
    let data;
    try {
      data = await shopifyGraphQL(STOCK_QUERY, { ids: idsGid });
    } catch (e) {
      // Bu grubun tamamı başarısız → fallback
      group.forEach(id => missing.add(String(id)));
      continue;
    }

    // Dönen nodeları işle
    const found = new Set();
    for (const node of (data?.nodes || [])) {
      if (!node || !node.id) continue;
      const vid = Number(node.id.split("/").pop());
      found.add(vid);

      const tracked = !!node?.inventoryItem?.tracked;
      const levels = node?.inventoryItem?.inventoryLevels?.nodes || [];

      if (!tracked) {
        // Envanter izlenmiyor → GraphQL available yok; fallback'a bırak
        missing.add(String(vid));
        continue;
      }

      let total = 0;
      const locs = [];
      for (const lvl of levels) {
        const q = (lvl.quantities || []).find(x => x.name === "available");
        const qty = q ? Number(q.quantity || 0) : 0;
        total += qty;
        locs.push({ locationName: lvl.location?.name || "Lokasyon", qty });
      }
      byVariant.set(vid, total);
      byLocation.set(vid, locs);
    }

    // GID listesinde yer alıp node dönmeyenler → missing
    for (const id of group) if (!found.has(Number(id))) missing.add(String(id));

    // nazik bekleme (rate limit)
    await wait(120);
  }

  return { byVariant, byLocation, missing };
}

// ------------------------
// STOCK ENRICH (Öncelik: GraphQL available; Fallback: variant.inventory_quantity)
// ------------------------
export async function attachAvailableStockByVariant(orders) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  // 1) Siparişlerden varyant ID'lerini topla
  const set = new Set();
  for (const o of orders) for (const li of (o.line_items || [])) if (li?.variant_id) set.add(li.variant_id);
  const variantIds = Array.from(set);
  if (!variantIds.length) {
    // yine de tablo boş kalmasın
    for (const o of orders) for (const li of (o.line_items || [])) {
      if (typeof li.in_stock === "undefined") li.in_stock = 0;
      if (!Array.isArray(li.stock_locations)) li.stock_locations = [];
    }
    return orders;
  }

  // 2) GraphQL available + lokasyonlar (chunk'lı)
  let byVariant = new Map(), byLocation = new Map(), missing = new Set();
  try {
    const r = await getAvailableByVariantIdsChunked(variantIds);
    byVariant = r.byVariant;
    byLocation = r.byLocation;
    missing = r.missing;
  } catch (e) {
    // GraphQL tamamen çökerse tümünü fallback'e at
    missing = new Set(variantIds.map(String));
  }

  // 3) Fallback: REST inventory_quantity (GraphQL'de gelmeyenler için)
  if (missing.size > 0) {
    try {
      const fallbackIds = Array.from(missing).map(Number);
      const restMap = await fetchVariantQuantitiesMap({ shop, token, apiVersion, variantIds: fallbackIds });
      for (const [vid, qty] of restMap.entries()) {
        if (!byVariant.has(vid)) byVariant.set(vid, Number(qty ?? 0));
        // REST lokasyon vermez → byLocation boş kalır
      }
    } catch (e) {
      console.warn("REST fallback hata:", e?.message || e);
      // fallback de olmadıysa 0 yaz
      for (const vid of missing) if (!byVariant.has(Number(vid))) byVariant.set(Number(vid), 0);
    }
  }

  // 4) Line item'lara yaz
  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      const vid = li?.variant_id;
      if (!vid) {
        li.in_stock = 0;
        li.stock_locations = [];
        continue;
      }
      const qty = byVariant.has(vid) ? byVariant.get(vid) : 0;
      li.in_stock = Number(qty);
      li.stock_locations = byLocation.get(vid) || [];
    }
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
    let total = 0;
    const byLocation = [];
    for (const lvl of v?.inventoryItem?.inventoryLevels?.nodes || []) {
      const q = (lvl.quantities || []).find(x => x.name === "available");
      const qty = q ? Number(q.quantity || 0) : 0;
      total += qty;
      byLocation.push({ locationName: lvl.location?.name || "Lokasyon", qty });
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

// Dışa açılan yardımcı: tek bir input ile hem SKU hem barkod dener, sonuçları birleştirir
export async function searchAvailableBySkuOrBarcode(input) {
  if (!input || !input.trim()) return [];
  const q = input.trim();

  const queries = [
    `sku:"${q}"`,
    `barcode:"${q}"`,
    // Gerekirse fuzzy:
    // `sku:*${q}*`,
    // `barcode:*${q}*`,
  ];

  const seen = new Set();
  const out = [];

  for (const queryStr of queries) {
    try {
      const rows = await searchVariantsWithAvailable(queryStr);
      for (const r of rows) {
        const key = r.variant_id;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(r);
        }
      }
    } catch (e) {
      console.warn("searchVariantsWithAvailable hata:", queryStr, e?.message || e);
    }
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

  const chunk250 = (arr) => {
    const out = [];
    for (let i = 0; i < arr.length; i += 250) out.push(arr.slice(i, i + 250));
    return out;
  };

  // 1) Vendor'ı eksik line item'lardan product_id / variant_id topla
  const productIdsSet = new Set();
  const needVariantProductMap = new Set();
  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.vendor) continue;
      if (li?.product_id) {
        productIdsSet.add(li.product_id);
      } else if (li?.variant_id) {
        needVariantProductMap.add(li.variant_id);
      }
    }
  }
  if (productIdsSet.size === 0 && needVariantProductMap.size === 0) return orders;

  // 2) product_id'si eksik olanlar için variant -> product_id
  if (needVariantProductMap.size > 0) {
    const varIds = Array.from(needVariantProductMap);
    for (const part of chunk250(varIds)) {
      const params = new URLSearchParams({ ids: part.join(","), fields: "id,product_id" });
      const url = `https://${shop}/admin/api/${apiVersion}/variants.json?${params}`;
      const res = await fetch(url, { headers, cache: "no-store" });
      if (!res.ok) throw new Error(`variants (vendor enrich) hata: ${res.status} ${await res.text()}`);
      const data = await res.json();
      for (const v of (data.variants || [])) {
        if (v?.product_id) productIdsSet.add(v.product_id);
      }
    }
  }

  // 3) products.json ile id -> vendor
  const productVendorMap = new Map();
  const productIds = Array.from(productIdsSet);
  for (const part of chunk250(productIds)) {
    const params = new URLSearchParams({ ids: part.join(","), fields: "id,vendor" });
    const url = `https://${shop}/admin/api/${apiVersion}/products.json?${params}`;
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`products (vendor enrich) hata: ${res.status} ${await res.text()}`);
    const data = await res.json();
    for (const p of (data.products || [])) {
      productVendorMap.set(p.id, p.vendor || "");
    }
  }

  // 4) Line item'lara vendor yaz
  for (const o of orders) {
    for (const li of (o.line_items || [])) {
      if (li?.vendor) continue;
      const pid = li?.product_id;
      if (pid && productVendorMap.has(pid)) {
        li.vendor = productVendorMap.get(pid) || li.vendor;
      }
    }
  }

  return orders;
}

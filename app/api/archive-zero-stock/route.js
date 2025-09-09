// app/api/archive-zero-stock/route.js
// Server-only: no "use client" http://localhost:3000/api/archive-zero-stock?dry=0&pageSize=40&paceMs=600&mutatePaceMs=250&onlyZeroTotal=1

const SHOP  = process.env.SHOP || process.env.SHOPIFY_STORE_DOMAIN; // xxx.myshopify.com
const TOKEN = process.env.ADMIN_TOKEN || process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
const API_VERSION = process.env.API_VERSION || "2024-10"; // GraphQL endpoint buna göre kurulur

function gqlHeaders() {
  if (!SHOP || !TOKEN) throw new Error("SHOP / ADMIN_TOKEN env eksik");
  return {
    "X-Shopify-Access-Token": TOKEN,
    "Content-Type": "application/json",
    "Accept": "application/json",
  };
}

function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

/**
 * THROTTLED / 429 durumlarında otomatik backoff + tekrar deneyen GraphQL çağrısı
 */
async function graphql(query, variables = {}, { maxRetries = 8, baseDelayMs = 500 } = {}) {
  const url = `https://${SHOP}/admin/api/${API_VERSION}/graphql.json`;

  let attempt = 0;
  while (attempt <= maxRetries) {
    const res  = await fetch(url, {
      method: "POST",
      headers: gqlHeaders(),
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    });

    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = {}; }

    // Başarılı yanıt
    if (res.ok && !json.errors) {
      return json.data;
    }

    // Throttle yakala (Shopify bazen 200 OK + body.errors içinde THROTTLED döndürür)
    const errors = json?.errors || [];
    const isThrottled =
      res.status === 429 ||
      errors.some(e => e?.extensions?.code === "THROTTLED" || /throttled/i.test(e?.message || ""));

    if (isThrottled) {
      const backoff = Math.min(8000, baseDelayMs * (attempt + 1)); // 0.5s,1s,1.5s,... max 8s
      await sleep(backoff);
      attempt += 1;
      continue;
    }

    // Diğer hata türleri -> fırlat
    throw new Error(`GraphQL error: ${res.status} ${res.statusText} ${text}`);
  }

  throw new Error("GraphQL throttled: maksimum tekrar denemesi aşıldı.");
}

function toInt(n) { const x = Number(n); return Number.isFinite(x) ? x : 0; }

function shouldArchiveProduct(prod, { respectContinue, excludeUntracked }) {
  const variants = (prod.variants?.nodes || []);
  if (variants.length === 0) return false;

  // continue selling varsa ve saygı göstermek istiyorsak işlem dışı
  if (respectContinue && variants.some(v => v.inventoryPolicy === "CONTINUE")) {
    return false;
  }
  // tracked:false varyant varsa ve istemiyorsak işlem dışı
  if (excludeUntracked && variants.some(v => v.inventoryItem && v.inventoryItem.tracked === false)) {
    return false;
  }
  // Toplam varyant stokları 0 veya altı mı?
  const sumQty = variants.reduce((a, v) => a + toInt(v.inventoryQuantity), 0);
  return sumQty <= 0;
}

/** Sayfalı ürün listeleme sorgusu — pageSize değişken */
const PRODUCT_PAGE_QUERY = `
  query ProductsToCheck($cursor: String, $query: String!, $first: Int!) {
    products(first: $first, after: $cursor, query: $query) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        status
        totalInventory
        variants(first: 120) {
          nodes {
            id
            title
            inventoryQuantity
            inventoryPolicy      # CONTINUE / DENY
            inventoryItem { tracked }
          }
        }
      }
    }
  }
`;

const PRODUCT_ARCHIVE_MUTATION = `
  mutation ArchiveProduct($id: ID!) {
    productUpdate(input: { id: $id, status: ARCHIVED }) {
      product { id status }
      userErrors { field message }
    }
  }
`;

/**
 * Arama sorgusunu kurar.
 * - includeActive/includeDraft: durum filtresi
 * - onlyZeroTotal=1 ise inventory_total:0 filtresi eklenir (daha verimli tarama)
 * - customQuery ile istenirse tamamen override edilebilir
 */
function buildSearchQuery({ includeActive, includeDraft, onlyZeroTotal, customQuery }) {
  if (customQuery && String(customQuery).trim()) {
    return String(customQuery).trim();
  }
  const statuses = [];
  if (includeActive) statuses.push("status:active");
  if (includeDraft)  statuses.push("status:draft");
  if (statuses.length === 0) statuses.push("status:active");

  let q = `(${statuses.join(" OR ")})`;
  if (onlyZeroTotal) q += " AND inventory_total:0";
  return q;
}

/**
 * GET /api/archive-zero-stock
 * Query Params:
 *  - dry=1 (vars): sadece listele, arşivleme yapma
 *  - dry=0: arşivlemeyi uygula
 *  - includeActive=1 (vars)
 *  - includeDraft=1 (vars)
 *  - respectContinue=1 (vars)  -> inventoryPolicy: CONTINUE olan ürünleri atla
 *  - excludeUntracked=1 (vars) -> tracked:false varyant varsa atla
 *  - onlyZeroTotal=1 (vars)    -> sorguya inventory_total:0 filtresi ekle
 *  - pageSize=50               -> sayfa başına kaç ürün çekileceği (10–120 arası önerilir)
 *  - paceMs=400                -> her sayfa arasında bekleme süresi (ms)
 *  - mutatePaceMs=150          -> her arşivleme çağrısı arasında bekleme (ms)
 *  - limit=0                   -> en fazla kaç ürünü arşivlesin (0 = sınırsız)
 *  - query=...                 -> tamamen özel Shopify arama sorgusu (opsiyonel)
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);

    const dry               = (searchParams.get("dry") ?? "1") !== "0";
    const includeActive     = (searchParams.get("includeActive") ?? "1") === "1";
    const includeDraft      = (searchParams.get("includeDraft") ?? "1") === "1";
    const respectContinue   = (searchParams.get("respectContinue") ?? "1") === "1";
    const excludeUntracked  = (searchParams.get("excludeUntracked") ?? "1") === "1";
    const onlyZeroTotal     = (searchParams.get("onlyZeroTotal") ?? "1") === "1";
    const pageSizeReq       = Math.max(10, Math.min(120, parseInt(searchParams.get("pageSize") || "50", 10) || 50));
    const paceMs            = Math.max(0, parseInt(searchParams.get("paceMs") || "400", 10) || 0);
    const mutatePaceMs      = Math.max(0, parseInt(searchParams.get("mutatePaceMs") || "150", 10) || 0);
    const limit             = Math.max(0, parseInt(searchParams.get("limit") || "0", 10) || 0);
    const customQuery       = searchParams.get("query") || "";

    const search = buildSearchQuery({ includeActive, includeDraft, onlyZeroTotal, customQuery });

    let after = null;
    let hasNext = true;
    const candidates = []; // arşivlenmeye adaylar (id, title, reason)

    while (hasNext) {
      const data = await graphql(PRODUCT_PAGE_QUERY, { cursor: after, query: search, first: pageSizeReq });
      const page = data?.products;
      const nodes = page?.nodes || [];

      for (const p of nodes) {
        if (p.status === "ARCHIVED") continue; // güvenlik
        const eligible = shouldArchiveProduct(p, { respectContinue, excludeUntracked });
        if (eligible) {
          const sumQty = (p.variants?.nodes || []).reduce((a, v) => a + toInt(v.inventoryQuantity), 0);
          candidates.push({
            id: p.id,
            title: p.title,
            status: p.status,
            totalInventory: toInt(p.totalInventory),
            sumVariantQty: sumQty,
          });
        }
      }

      hasNext = Boolean(page?.pageInfo?.hasNextPage);
      after   = page?.pageInfo?.endCursor || null;

      if (limit > 0 && candidates.length >= limit) break;
      if (hasNext && paceMs > 0) await sleep(paceMs);
    }

    const toArchive = limit > 0 ? candidates.slice(0, limit) : candidates;

    if (dry) {
      return new Response(JSON.stringify({
        ok: true,
        mode: "dry-run",
        query: search,
        respectContinue,
        excludeUntracked,
        onlyZeroTotal,
        pageSize: pageSizeReq,
        count: toArchive.length,
        products: toArchive,
      }, null, 2), { status: 200, headers: { "content-type": "application/json" } });
    }

    // Gerçek arşivleme (mutation aralarında nazik bekleme)
    const results = [];
    for (const p of toArchive) {
      const m = await graphql(PRODUCT_ARCHIVE_MUTATION, { id: p.id });
      const upd = m?.productUpdate;
      const err = upd?.userErrors?.[0]?.message;
      results.push({
        id: p.id,
        title: p.title,
        archived: !err && upd?.product?.status === "ARCHIVED",
        error: err || null,
      });
      if (mutatePaceMs > 0) await sleep(mutatePaceMs);
    }

    return new Response(JSON.stringify({
      ok: true,
      mode: "apply",
      archivedCount: results.filter(r => r.archived).length,
      results,
    }, null, 2), { status: 200, headers: { "content-type": "application/json" } });

  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e?.message || e) }, null, 2), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
}

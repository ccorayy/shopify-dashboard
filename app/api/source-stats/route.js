import { NextResponse } from "next/server";
import { fetchOrders } from "../../../lib/shopify"; // sizde zaten var

const SHOP  = process.env.SHOP || process.env.SHOPIFY_STORE_DOMAIN;
const TOKEN = process.env.ADMIN_TOKEN || process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
const API_VERSION = process.env.API_VERSION || "2024-10";

/* ------------ HTTP helpers ------------ */
function reqHeaders() {
  return {
    "X-Shopify-Access-Token": TOKEN,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}
async function shopifyGraphql(query, variables) {
  if (!SHOP || !TOKEN) throw new Error("SHOP / ADMIN_TOKEN env eksik");
  const url = `https://${SHOP}/admin/api/${API_VERSION}/graphql.json`;
  const res = await fetch(url, {
    method: "POST",
    headers: reqHeaders(),
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`GraphQL ${res.status}: ${JSON.stringify(json)}`);
  if (json.errors?.length) throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  return json.data;
}

/* ------------ utils ------------ */
const toNum = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : (typeof v === "number" ? v : 0);
  return Number.isFinite(n) ? n : 0;
};
const n2 = (x) => Number((+x || 0).toFixed(2));
const norm = (s) => String(s ?? "").trim();

function domainFrom(u) {
  try {
    if (!u) return null;
    const h = new URL(u, u.startsWith("http") ? undefined : "https://dummy.local").hostname || "";
    return h.replace(/^www\./, "") || null;
  } catch { return null; }
}
function parseUtmFromLanding(landing_site) {
  try {
    if (!landing_site) return null;
    const url = new URL(landing_site, "https://dummy.local");
    const p = url.searchParams;
    const get = (k) => p.get(`utm_${k}`) || p.get(k);
    const obj = {
      source:   get("source"),
      medium:   get("medium"),
      campaign: get("campaign"),
      content:  get("content"),
      term:     get("term"),
    };
    return Object.values(obj).some(Boolean) ? obj : null;
  } catch { return null; }
}
const isLikelyDomain = (s) => !!(s && /^[\w.-]+\.[a-z]{2,}$/i.test(s));

/* ------------ Journey (GraphQL) ------------ */
async function fetchJourney(orderIdNum) {
  const gid = `gid://shopify/Order/${orderIdNum}`;
  const q = `
    query OrderJourney($id: ID!) {
      order(id: $id) {
        id
        customerJourneySummary {
          customerOrderIndex
          daysToConversion
          ready
          momentsCount { count }
          firstVisit {
            landingPage
            referrerUrl
            source
            sourceDescription
            utmParameters { campaign content medium source term }
          }
          lastVisit {
            landingPage
            referrerUrl
            source
            sourceDescription
            utmParameters { campaign content medium source term }
          }
        }
      }
    }`;
  const d = await shopifyGraphql(q, { id: gid });
  const s = d?.order?.customerJourneySummary || null;
  if (!s) return null;
  return {
    customerOrderIndex: s.customerOrderIndex ?? null,
    daysToConversion:   s.daysToConversion ?? null,
    ready:              s.ready ?? null,
    momentsCount:       s.momentsCount?.count ?? null,
    firstVisit:  s.firstVisit  ? {
      landingPage: s.firstVisit.landingPage,
      referrerUrl: s.firstVisit.referrerUrl,
      source:      s.firstVisit.source,
      sourceDescription: s.firstVisit.sourceDescription,
      utmParameters: s.firstVisit.utmParameters,
    } : null,
    lastVisit:   s.lastVisit ? {
      landingPage: s.lastVisit.landingPage,
      referrerUrl: s.lastVisit.referrerUrl,
      source:      s.lastVisit.source,
      sourceDescription: s.lastVisit.sourceDescription,
      utmParameters: s.lastVisit.utmParameters,
    } : null,
  };
}

/* ------------ Source choose ------------ */
function chooseSource(order, journey) {
  const utm = parseUtmFromLanding(order.landing_site);
  let description = null;
  let label = null;

  if (journey?.lastVisit) {
    description = journey.lastVisit.sourceDescription || journey.firstVisit?.sourceDescription || null;
    label = domainFrom(journey.lastVisit.referrerUrl)
         || (isLikelyDomain(journey.lastVisit.source) ? journey.lastVisit.source : null);
  }
  if (!label && order.referring_site) label = domainFrom(order.referring_site);
  if (!label && utm?.source) label = utm.source;
  if (!label) label = order.source_name && order.source_name !== "web" ? order.source_name : "(direct)";

  return {
    key: label.toLowerCase(),
    label,
    description,
    utm,
  };
}

/* ------------ Group shape ------------ */
function ensureGroup(map, key, label) {
  const g = map.get(key) || {
    key, label,
    ordersCount: 0,
    itemsCount:  0,
    subtotal:    0,
    discount:    0,
    shipping:    0,
    tax:         0,
    revenue:     0,
    newCustomers: 0,
    daysToConversionSum: 0,
    _desc: new Map(),     // sourceDescription -> count
    _utm:  new Map(),     // utm.campaign -> count
  };
  map.set(key, g);
  return g;
}

/* ------------ GET handler ------------ */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start  = searchParams.get("start");
    const end    = searchParams.get("end");
    const status = searchParams.get("status") || "paid";
    const includeParam = (searchParams.get("include") || "").toLowerCase(); // "journey" | "all"
    const includeJourney = includeParam === "all" || includeParam.split(",").map(s=>s.trim()).includes("journey");
    const debug = searchParams.get("debug") === "1";

    if (!start || !end) {
      return NextResponse.json({ error: "start ve end gerekli (YYYY-MM-DD)" }, { status: 400 });
    }

    // TR saatine göre aralık
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişleri çek (REST, sizde mevcut helper)
    const orders = await fetchOrders({ startISO, endISO, financial_status: status });

    let currency = "TRY";
    const groups = new Map();

    // 2) Journey istenirse sırayla çek (kısa aralıklar için pratik)
    //   Not: Büyük aralıklarda Bulk GraphQL önerilir.
    for (const o of orders) {
      if (o.currency) currency = o.currency;

      let journey = null;
      if (includeJourney) {
        try { journey = await fetchJourney(o.id); } catch { /* sessiz devam */ }
      }

      const s = chooseSource(o, journey);

      // metrikler
      const g = ensureGroup(groups, s.key, s.label);
      const itemsCount = (o.line_items || []).reduce((a, li) => a + toNum(li.quantity), 0);
      const subtotal   = (o.line_items || []).reduce((a, li) => a + toNum(li.price) * toNum(li.quantity), 0);
      const discount   = (o.line_items || []).reduce((a, li) => a + toNum(li.total_discount), 0);
      const tax        = (o.tax_lines || []).reduce((a, tl) => a + toNum(tl.price), 0);
      const shipping   = (o.shipping_lines || []).reduce((a, sl) => a + toNum(sl.price), 0);
      const revenue    = subtotal - discount + tax + shipping;

      g.ordersCount += 1;
      g.itemsCount  += itemsCount;
      g.subtotal    += subtotal;
      g.discount    += discount;
      g.shipping    += shipping;
      g.tax         += tax;
      g.revenue     += revenue;

      if (journey?.customerOrderIndex === 1) g.newCustomers += 1;
      if (Number.isFinite(+journey?.daysToConversion)) g.daysToConversionSum += +journey.daysToConversion;

      if (s.description) {
        g._desc.set(s.description, (g._desc.get(s.description) || 0) + 1);
      }
      if (s.utm?.campaign) {
        const key = String(s.utm.campaign).trim();
        if (key) g._utm.set(key, (g._utm.get(key) || 0) + 1);
      }
    }

    // 3) Çıkış formatı
    const out = [];
    for (const [, g] of groups) {
      const ordersCount = g.ordersCount || 1;
      const topDescriptions = Array.from(g._desc.entries())
        .sort((a,b) => b[1]-a[1]).slice(0,5)
        .map(([text,count]) => ({ text, count }));
      const topCampaigns = Array.from(g._utm.entries())
        .sort((a,b) => b[1]-a[1]).slice(0,5)
        .map(([campaign,count]) => ({ campaign, count }));

      out.push({
        key: g.key,
        label: g.label,
        ordersCount: g.ordersCount,
        itemsCount:  g.itemsCount,
        subtotal:    n2(g.subtotal),
        discount:    n2(g.discount),
        shipping:    n2(g.shipping),
        tax:         n2(g.tax),
        revenue:     n2(g.revenue),
        aov:         n2(g.revenue / ordersCount),
        newCustomers: g.newCustomers,
        avgDaysToConversion: g.daysToConversionSum ? n2(g.daysToConversionSum / ordersCount) : null,
        topDescriptions,
        topCampaigns,
      });
    }

    // Türkçe sıralama
    out.sort((a, b) => a.label.localeCompare(b.label, "tr"));

    if (debug) {
      return NextResponse.json({
        currency,
        _debug: { orders: orders.length, includeJourney },
        groups: out,
      });
    }
    return NextResponse.json({ currency, groups: out });
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e) }, { status: 500 });
  }
}

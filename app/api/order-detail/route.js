// app/api/order-detail/route.js
// Server code (no "use client")

const SHOP =
  process.env.SHOP || process.env.SHOPIFY_STORE_DOMAIN; // "xxx.myshopify.com"
const TOKEN =
  process.env.ADMIN_TOKEN || process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
const API_VERSION = process.env.API_VERSION || "2024-10";

/* ----------------- helpers: HTTP ----------------- */
function reqHeaders() {
  return {
    "X-Shopify-Access-Token": TOKEN,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

async function shopifyGet(pathWithQuery) {
  if (!SHOP || !TOKEN) throw new Error("SHOP / ADMIN_TOKEN env eksik");
  const url = `https://${SHOP}/admin/api/${API_VERSION}${pathWithQuery}`;
  const res = await fetch(url, { headers: reqHeaders(), cache: "no-store" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Shopify ${res.status} ${res.statusText}: ${text || url}`);
  }
  return res.json();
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
  if (!res.ok) {
    throw new Error(
      `GraphQL ${res.status} ${res.statusText}: ${JSON.stringify(json)}`
    );
  }
  if (json.errors && json.errors.length) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

/* --------------- shape helpers (REST) --------------- */
function pickOrder(o) {
  return {
    id: o.id,
    name: o.name,
    order_number: o.order_number,
    created_at: o.created_at,
    processed_at: o.processed_at,
    currency: o.currency,
    financial_status: o.financial_status,
    fulfillment_status: o.fulfillment_status,
    source_name: o.source_name,
    app_id: o.app_id,
    referring_site: o.referring_site,
    landing_site: o.landing_site,
    payment_gateway_names: o.payment_gateway_names,
    client_details: o.client_details,
    customer: o.customer
      ? {
          id: o.customer.id,
          email: o.customer.email,
          first_name: o.customer.first_name,
          last_name: o.customer.last_name,
          phone: o.customer.phone,
          tags: o.customer.tags,
        }
      : null,
    billing_address: o.billing_address || null,
    shipping_address: o.shipping_address || null,
    shipping_lines: (o.shipping_lines || []).map((s) => ({
      title: s.title,
      code: s.code,
      price: s.price,
      carrier_identifier: s.carrier_identifier,
    })),
    tax_lines: (o.tax_lines || []).map((t) => ({
      title: t.title,
      price: t.price,
      rate: t.rate,
    })),
    line_items: (o.line_items || []).map((li) => ({
      id: li.id,
      product_id: li.product_id,
      variant_id: li.variant_id,
      title: li.title,
      variant_title: li.variant_title,
      sku: li.sku,
      quantity: li.quantity,
      price: li.price,
      total_discount: li.total_discount,
      tax_lines: (li.tax_lines || []).map((t) => ({
        title: t.title,
        price: t.price,
        rate: t.rate,
      })),
      properties: li.properties || [],
    })),
    totals: {
      subtotal_price: o.subtotal_price,
      total_discounts: o.total_discounts,
      total_tax: o.total_tax,
      total_price: o.total_price,
    },
    tags: o.tags,
    note: o.note,
    note_attributes: o.note_attributes,
  };
}

function pickTransaction(t) {
  return {
    id: t.id,
    created_at: t.created_at,
    kind: t.kind, // sale, capture, authorization, refund, void
    status: t.status, // success, failure, pending
    amount: t.amount,
    currency: t.currency,
    gateway: t.gateway, // iyzico/paypal/shopify_payments...
    authorization: t.authorization,
    source_name: t.source_name,
    test: t.test,
    payments_refund_id: t.parent_id || null,
    error_code: t.error_code || null,
  };
}

function pickFulfillment(f) {
  return {
    id: f.id,
    created_at: f.created_at,
    status: f.status, // success / cancelled / open / pending
    service: f.service,
    tracking_company: f.tracking_company,
    tracking_numbers: f.tracking_numbers || [],
    tracking_urls: f.tracking_urls || [],
    location_id: f.location_id,
    line_items: (f.line_items || []).map((li) => ({
      id: li.id,
      sku: li.sku,
      title: li.title,
      quantity: li.quantity,
    })),
  };
}

function pickEvent(e) {
  return {
    id: e.id,
    created_at: e.created_at,
    subject_type: e.subject_type, // Order
    subject_id: e.subject_id,
    verb: e.verb, // e.g. confirmed, cancelled, fulfilled
    arguments: e.arguments,
    message: e.message,
    author: e.author,
  };
}

/* --------------- helpers: UTM parse & Journey --------------- */
function parseUtmFromLanding(landing_site) {
  try {
    if (!landing_site) return null;
    // landing_site genelde "/?utm_source=..." formatında olur
    const url = new URL(landing_site, "https://dummy.local");
    const p = url.searchParams;
    const get = (k) => p.get(`utm_${k}`) || p.get(k);
    const obj = {
      source: get("source") || null,
      medium: get("medium") || null,
      campaign: get("campaign") || null,
      content: get("content") || null,
      term: get("term") || null,
    };
    // hepsi null ise null dön
    return Object.values(obj).some(Boolean) ? obj : null;
  } catch {
    return null;
  }
}

async function fetchJourneyGQL(numericOrderId) {
  const gid = `gid://shopify/Order/${numericOrderId}`;
  const q = `
    query OrderJourney($id: ID!) {
      order(id: $id) {
        id
        name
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
            utmParameters {
              campaign
              content
              medium
              source
              term
            }
          }
          lastVisit {
            landingPage
            referrerUrl
            source
            sourceDescription
            utmParameters {
              campaign
              content
              medium
              source
              term
            }
          }
        }
      }
    }
  `;
  const data = await shopifyGraphql(q, { id: gid });
  const s = data?.order?.customerJourneySummary || null;
  if (!s) return null;

  // Şekli sadeleştir
  const firstVisit = s.firstVisit
    ? {
        landingPage: s.firstVisit.landingPage,
        referrerUrl: s.firstVisit.referrerUrl,
        source: s.firstVisit.source,
        sourceDescription: s.firstVisit.sourceDescription,
        utmParameters: s.firstVisit.utmParameters,
      }
    : null;

  const lastVisit = s.lastVisit
    ? {
        landingPage: s.lastVisit.landingPage,
        referrerUrl: s.lastVisit.referrerUrl,
        source: s.lastVisit.source,
        sourceDescription: s.lastVisit.sourceDescription,
        utmParameters: s.lastVisit.utmParameters,
      }
    : null;

  return {
    customerOrderIndex: s.customerOrderIndex ?? null,
    daysToConversion: s.daysToConversion ?? null,
    ready: s.ready ?? null,
    momentsCount: s.momentsCount?.count ?? null,
    firstVisit,
    lastVisit,
  };
}

/* --------------------- GET handler --------------------- */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const name = searchParams.get("name") || "";

    const includeParam = (searchParams.get("include") || "").toLowerCase(); // "all" or "transactions,events,journey"
    const include = new Set(
      includeParam === "all"
        ? ["transactions", "fulfillments", "events", "journey"]
        : includeParam
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
    );
    const withGraphql =
      searchParams.get("withGraphql") === "1" || include.has("journey");

    if (!name) {
      return new Response(
        JSON.stringify({
          error: "name parametresi gerekli (örn: ?name=%23WB20255319)",
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    }

    // 1) Ada göre getir
    let data = await shopifyGet(
      `/orders.json?status=any&limit=1&name=${encodeURIComponent(name)}`
    );
    let order = (data.orders && data.orders[0]) || null;

    // 2) Bulunamazsa, "#123" -> order_number=123 fallback
    if (!order && name.startsWith("#")) {
      const num = name.slice(1);
      if (/^\d+$/.test(num)) {
        data = await shopifyGet(
          `/orders.json?status=any&limit=1&order_number=${num}`
        );
        order = (data.orders && data.orders[0]) || null;
      }
    }

    if (!order) {
      return new Response(
        JSON.stringify({ ok: false, notFound: true, query: name }),
        { status: 404, headers: { "content-type": "application/json" } }
      );
    }

    const orderId = order.id;
    const out = { ok: true, order: pickOrder(order) };

    /* ---- Source details (REST + opsiyonel GraphQL) ---- */
    const sourceDetails = {
      channel: order.source_name || null,
      referring_site: order.referring_site || null,
      landing_site: order.landing_site || null,
      utm_from_landing: parseUtmFromLanding(order.landing_site),
    };

    if (withGraphql) {
      try {
        const journey = await fetchJourneyGQL(orderId);
        if (journey) {
          sourceDetails.journey = journey;
          // Kolay tüketim: önce lastVisit, yoksa firstVisit
          sourceDetails.sourceDescription =
            journey?.lastVisit?.sourceDescription ??
            journey?.firstVisit?.sourceDescription ??
            null;
        } else {
          sourceDetails.journey = null;
          sourceDetails.sourceDescription = null;
        }
      } catch (e) {
        sourceDetails.journey_error = String(e.message || e);
      }
    }

    out.sourceDetails = sourceDetails;

    /* ---- Ek REST çağrıları (paralel) ---- */
    const promises = [];
    if (include.has("transactions"))
      promises.push(
        shopifyGet(`/orders/${orderId}/transactions.json`).then((j) => ({
          type: "transactions",
          data: (j.transactions || []).map(pickTransaction),
        }))
      );
    if (include.has("fulfillments"))
      promises.push(
        shopifyGet(`/orders/${orderId}/fulfillments.json`).then((j) => ({
          type: "fulfillments",
          data: (j.fulfillments || []).map(pickFulfillment),
        }))
      );
    if (include.has("events"))
      promises.push(
        shopifyGet(`/orders/${orderId}/events.json`).then((j) => ({
          type: "events",
          data: (j.events || []).map(pickEvent),
        }))
      );

    const extras = promises.length
      ? await Promise.all(promises).catch((e) => [
          { type: "extrasError", data: String(e.message || e) },
        ])
      : [];

    for (const ex of extras) {
      if (ex.type && ex.type !== "extrasError") out[ex.type] = ex.data;
      if (ex.type === "extrasError") out.extrasError = ex.data;
    }

    return new Response(JSON.stringify(out, null, 2), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ ok: false, error: String(e.message || e) }),
      { status: 500, headers: { "content-type": "application/json" } }
    );
  }
}

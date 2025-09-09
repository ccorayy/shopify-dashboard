// app/api/debug-orders/route.js
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// .env.local içinde bunlar olmalı:
// SHOPIFY_STORE_DOMAIN=xxxx.myshopify.com
// SHOPIFY_ADMIN_ACCESS_TOKEN=shpat_...
// (opsiyonel) SHOPIFY_API_VERSION=2024-07
const STORE = process.env.SHOPIFY_STORE_DOMAIN
           || process.env.SHOP
           || process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN;

const TOKEN = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN
           || process.env.ADMIN_TOKEN
           || process.env.NEXT_PUBLIC_SHOPIFY_ADMIN_ACCESS_TOKEN;

const APIV  = process.env.SHOPIFY_API_VERSION
           || process.env.API_VERSION
           || "2025-07";

function isoTR(date) {
  // TR (+03:00) başlangıç/bitiş
  const d = new Date(date);
  return d.toISOString();
}

function toNum(v) { const n = +v; return Number.isFinite(n) ? n : 0; }

function mapOrder(o) {
  // Yanıtı sadeleştiriyoruz; ham alanlar da dursun istersen fields paramını kaldır.
  return {
    id: o.id,
    name: o.name,
    created_at: o.created_at,
    currency: o.currency,
    financial_status: o.financial_status,
    source_name: o.source_name,        // KANAL: web / pos / api / iphone / android ...
    app_id: o.app_id,                  // siparişi oluşturan app
    location_id: o.location_id,        // POS ise lokasyon
    referring_site: o.referring_site,  // yönlendiren site
    landing_site: o.landing_site,      // iniş sayfası
    tags: o.tags,
    note_attributes: o.note_attributes,
    payment_gateway_names: o.payment_gateway_names,
    totals: {
      subtotal_price: toNum(o.subtotal_price),
      total_discounts: toNum(o.total_discounts),
      total_tax: toNum(o.total_tax),
      total_price: toNum(o.total_price),
    },
    shipping_lines: (o.shipping_lines || []).map(sl => ({
      title: sl.title, code: sl.code, price: toNum(sl.price)
    })),
    tax_lines: (o.tax_lines || []).map(tl => ({
      title: tl.title, price: toNum(tl.price), rate: tl.rate
    })),
    line_items: (o.line_items || []).map(li => ({
      product_id: li.product_id,
      variant_id: li.variant_id,
      title: li.title,
      variant_title: li.variant_title,
      sku: li.sku,
      quantity: toNum(li.quantity),
      price: toNum(li.price),
      total_discount: toNum(li.total_discount),
      tax_lines: (li.tax_lines || []).map(tl => ({ title: tl.title, price: toNum(tl.price) })),
      properties: li.properties, // varsa görebil
    })),
  };
}

export async function GET(req) {
  try {
    if (!STORE || !TOKEN) {
      return NextResponse.json(
        { error: "SHOPIFY_STORE_DOMAIN / SHOPIFY_ADMIN_ACCESS_TOKEN eksik" },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(req.url);
    const days   = Math.max(1, Math.min(30, +(searchParams.get("days") || 5)));
    const status = searchParams.get("status") || "paid";   // paid / any ...
    const max    = Math.max(1, Math.min(250, +(searchParams.get("max") || 50)));

    const endDate   = new Date();                 // şimdi
    const startDate = new Date(); startDate.setDate(endDate.getDate() - (days - 1));

    const created_at_min = `${startDate.toISOString()}`;                   // UTC iso
    const created_at_max = `${new Date().toISOString()}`;

    // Top-level fields listesi (Shopify REST'te sadece üst anahtarları seçebilirsin)
    const fields = [
      "id","name","created_at","currency","financial_status",
      "source_name","app_id","location_id","referring_site","landing_site",
      "tags","note_attributes","payment_gateway_names",
      "subtotal_price","total_discounts","total_tax","total_price",
      "shipping_lines","tax_lines","line_items"
    ].join(",");

    const url =
      `https://${STORE}/admin/api/${APIV}/orders.json` +
      `?status=${encodeURIComponent(status)}` +
      `&created_at_min=${encodeURIComponent(created_at_min)}` +
      `&created_at_max=${encodeURIComponent(created_at_max)}` +
      `&limit=${max}` +
      `&order=created_at+desc` +
      `&fields=${fields}`;

    const res = await fetch(url, {
      headers: {
        "X-Shopify-Access-Token": TOKEN,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      const text = await res.text();
      return NextResponse.json({ error: `Shopify ${res.status}: ${text}` }, { status: 500 });
    }

    const json = await res.json();
    const orders = Array.isArray(json.orders) ? json.orders : [];

    return NextResponse.json({
      window: {
        start: created_at_min,
        end: created_at_max,
        status,
        days,
        count: orders.length,
      },
      // ham görmek istersen "raw": orders, satırını açabilirsin
      orders: orders.map(mapOrder),
    });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

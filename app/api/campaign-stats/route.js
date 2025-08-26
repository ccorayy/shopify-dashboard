// app/api/campaign-stats/route.js
import { NextResponse } from "next/server";
import {
  fetchOrders,
  attachKampanyaSeriIsimToOrders, // line_item.kampanya_seri_isim için doldurma/fallback
} from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/* -------------------- yardımcılar -------------------- */
const toNum = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : (typeof v === "number" ? v : 0);
  return Number.isFinite(n) ? n : 0;
};
const n2   = (x) => Number((+x || 0).toFixed(2));
const norm = (s) => String(s ?? "").trim();

/** Kampanya grubunu oluştur/geri ver; ürün kırılımını Map olarak saklıyoruz */
function ensureGroup(groups, key) {
  const g = groups.get(key) || {
    ordersCount: 0,
    itemsCount:  0,
    subtotal:    0,
    discount:    0,
    shipping:    0,
    tax:         0,
    revenue:     0,
    products:    new Map(), // prodKey -> { productId, variantId, title, variantTitle, sku, qty, subtotal }
  };
  groups.set(key, g);
  return g;
}

function prodKey(li) {
  const pid = li?.product_id ?? "p0";
  const vid = li?.variant_id ?? "v0";
  return `${pid}:${vid}`;
}

function addProductRow(g, li) {
  const key = prodKey(li);
  const row = g.products.get(key) || {
    productId: li?.product_id ?? null,
    variantId: li?.variant_id ?? null,
    title: li?.title ?? "",
    variantTitle: li?.variant_title ?? "",
    sku: li?.sku ?? "",
    qty: 0,
    subtotal: 0,
  };
  const qty   = toNum(li?.quantity);
  const price = toNum(li?.price);
  row.qty     += qty;
  row.subtotal += qty * price;
  g.products.set(key, row);
}

/** Sipariş düzeyi kampanya metnini mümkün olduğunca esnek al */
function getOrderCampaignName(o) {
  const nas = Array.isArray(o.note_attributes) ? o.note_attributes : [];

  // Öncelik sırası: kampanya_bilgisi → _kampanya_seri_isim → kampanya_seri_isim
  const fromNote =
    nas.find(na => na?.name === "kampanya_bilgisi")?.value ??
    nas.find(na => na?.name === "_kampanya_seri_isim")?.value ??
    nas.find(na => na?.name === "kampanya_seri_isim")?.value;

  return norm(fromNote);
}

/** Order-level kampanya varsa; tüm siparişi tek kampanyaya ekle + ürün kırılımını da bu kampanyaya yaz */
function addForOrderKey(groups, keyRaw, o) {
  const key = norm(keyRaw);
  if (!key) return;

  const g = ensureGroup(groups, key);

  const itemsCount = (o.line_items || []).reduce((a, li) => a + toNum(li.quantity), 0);
  const subtotal   = (o.line_items || []).reduce((a, li) => a + toNum(li.price) * toNum(li.quantity), 0);
  const discount   = (o.line_items || []).reduce((a, li) => a + toNum(li.total_discount), 0);
  const tax        = (o.line_items || []).reduce((a, li) => a + (li.tax_lines || []).reduce((t, tl) => t + toNum(tl.price), 0), 0);
  const shipping   = (o.shipping_lines || []).reduce((a, sl) => a + toNum(sl.price), 0);
  const revenue    = subtotal - discount + tax + shipping;

  g.ordersCount += 1;
  g.itemsCount  += itemsCount;
  g.subtotal    += subtotal;
  g.discount    += discount;
  g.shipping    += shipping;
  g.tax         += tax;
  g.revenue     += revenue;

  // Ürün kırılımı
  for (const li of (o.line_items || [])) addProductRow(g, li);
}

/* -------------------- GET -------------------- */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start  = searchParams.get("start");
    const end    = searchParams.get("end");
    const status = searchParams.get("status") || "paid";
    const debug  = searchParams.get("debug") === "1";

    if (!start || !end) {
      return NextResponse.json({ error: "start ve end gerekli (YYYY-MM-DD)" }, { status: 400 });
    }

    // TR saati aralığı
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişler
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // 2) Line item kampanya isimlerini doldur (kampanya seri isim yoksa doldurur)
    orders = await attachKampanyaSeriIsimToOrders(orders);

    // 3) Gruplama
    const groups = new Map();
    let currency = "TRY";

    // (isteğe bağlı debug sayaçları)
    let ordersWithOrderKey = 0;
    let ordersWithOnlyLI   = 0;
    let ordersWithNoKey    = 0;

    for (const o of orders) {
      if (o.currency) currency = o.currency;

      // Sipariş düzeyi kampanya ismi (note_attributes içinden esnekçe)
      const orderKey = getOrderCampaignName(o);

      if (orderKey) {
        ordersWithOrderKey += 1;
        addForOrderKey(groups, orderKey, o);
      } else {
        // Fallback: satır bazlı kampanya adına göre dağıt
        const byName = new Map(); // name -> { items:[], qty, subtotal, discount, tax }
        for (const li of (o.line_items || [])) {
          const k = norm(li?.kampanya_seri_isim);
          if (!k) continue;
          if (!byName.has(k)) byName.set(k, { items: [], qty: 0, subtotal: 0, discount: 0, tax: 0 });
          const b = byName.get(k);

          const q = toNum(li.quantity);
          b.qty      += q;
          b.subtotal += toNum(li.price) * q;
          b.discount += toNum(li.total_discount);
          for (const tl of (li.tax_lines || [])) b.tax += toNum(tl.price);
          b.items.push(li);
        }

        if (byName.size > 0) {
          ordersWithOnlyLI += 1;

          const orderQtyTotal = (o.line_items || []).reduce((a, li) => a + toNum(li.quantity), 0);
          const shipTotal     = (o.shipping_lines || []).reduce((a, sl) => a + toNum(sl.price), 0);

          for (const [k, b] of byName) {
            const g = ensureGroup(groups, k);

            const shippingShare = (orderQtyTotal > 0 && shipTotal > 0 && b.qty > 0)
              ? shipTotal * (b.qty / orderQtyTotal)
              : 0;

            const revenue = b.subtotal - b.discount + b.tax + shippingShare;

            g.ordersCount += 1;
            g.itemsCount  += b.qty;
            g.subtotal    += b.subtotal;
            g.discount    += b.discount;
            g.tax         += b.tax;
            g.shipping    += shippingShare;
            g.revenue     += revenue;

            // Ürün kırılımı
            for (const li of b.items) addProductRow(g, li);
          }
        } else {
          ordersWithNoKey += 1;
        }
      }
    }

    // 4) Çıkış dizisi
    const out = [];
    for (const [key, g] of groups) {
      // products Map → dizi (adetine göre azalan)
      const products = Array.from(g.products.values())
        .sort((a, b) => b.qty - a.qty)
        .map(p => ({
          productId:    p.productId,
          variantId:    p.variantId,
          title:        p.title,
          variantTitle: p.variantTitle,
          sku:          p.sku,
          quantity:     p.qty,
          subtotal:     n2(p.subtotal),
        }));

      out.push({
        key,
        ordersCount: g.ordersCount,
        itemsCount:  g.itemsCount,
        subtotal:    n2(g.subtotal),
        discount:    n2(g.discount),
        shipping:    n2(g.shipping),
        tax:         n2(g.tax),
        revenue:     n2(g.revenue),
        products, // kampanya altında satılan ürünler
      });
    }

    // Türkçe alfabe sırasına göre kampanya adı
    out.sort((a, b) => a.key.localeCompare(b.key, "tr"));

    if (debug) {
      return NextResponse.json({
        currency,
        _debug: {
          orders: orders.length,
          ordersWithOrderKey,
          ordersWithOnlyLI,
          ordersWithNoKey,
          distinctCampaigns: out.length,
        },
        groups: out,
      });
    }

    return NextResponse.json({ currency, groups: out });
  } catch (e) {
    console.error("API /campaign-stats error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

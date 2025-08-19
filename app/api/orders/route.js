// app/api/orders/route.js
import { NextResponse } from "next/server";
import {
  fetchOrders,
  enrichOrdersWithProductVendors,
  attachAvailableStockByVariant,
  attachKampanyaSeriToOrders,
  attachKampanyaSeriIsimToOrders, // ← EKLENDİ
} from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start    = searchParams.get("start");
    const end      = searchParams.get("end");
    const status   = searchParams.get("status") || "paid";
    const kampanya = (searchParams.get("kampanya") || "").trim();         // numara
    const kampanyaIsim = (searchParams.get("kampanya_isim") || "").trim(); // isim
    const debug    = searchParams.get("debug") === "1";

    if (!start || !end) {
      return NextResponse.json({ error: "start ve end gerekli (YYYY-MM-DD)" }, { status: 400 });
    }

    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişler
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // 2) Vendor zenginleştirme (gerekirse)
    if (orders.some(o => (o.line_items || []).some(li => !li?.vendor))) {
      orders = await enrichOrdersWithProductVendors(orders);
    }

    // 3) Stok (available + REST fallback)
    orders = await attachAvailableStockByVariant(orders);

    // 4) Kampanya alanlarını ekle (filter paramı varsa kesin ekleyelim)
    if (kampanya || kampanyaIsim) {
      orders = await attachKampanyaSeriToOrders(orders);
      orders = await attachKampanyaSeriIsimToOrders(orders);
    } else {
      // kampanya paramı yoksa da eklemek istiyorsan bu iki satırı kaldırma:
      orders = await attachKampanyaSeriToOrders(orders);
      orders = await attachKampanyaSeriIsimToOrders(orders);
    }

    // 5) Parametrelere göre line_item bazlı filtre (AND)
    if (kampanya || kampanyaIsim) {
      orders = orders
        .map(o => ({
          ...o,
          line_items: (o.line_items || []).filter(li => {
            const okSeri = kampanya
              ? String(li?.kampanya_seri ?? "").trim() === kampanya
              : true;
            const okIsim = kampanyaIsim
              ? String(li?.kampanya_seri_isim ?? "").trim() === kampanyaIsim
              : true;
            return okSeri && okIsim;
          }),
        }))
        .filter(o => (o.line_items || []).length > 0);
    }

    if (debug) {
      const stats = { orders: orders.length, lineItems: 0, withKampanyaSeri: 0, withKampanyaSeriIsim: 0 };
      for (const o of orders) for (const li of (o.line_items || [])) {
        stats.lineItems += 1;
        if ((li.kampanya_seri || "").trim()) stats.withKampanyaSeri += 1;
        if ((li.kampanya_seri_isim || "").trim()) stats.withKampanyaSeriIsim += 1;
      }
      return NextResponse.json({ orders, _debug: stats });
    }

    return NextResponse.json({ orders });
  } catch (e) {
    console.error("API /orders error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

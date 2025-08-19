// app/api/orders/route.js
import { NextResponse } from "next/server";
import {
  fetchOrders,
  enrichOrdersWithProductVendors,
  attachAvailableStockByVariant,
  attachKampanyaSeriToOrders, // kampanya_seri zenginleştirici
} from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start    = searchParams.get("start");
    const end      = searchParams.get("end");
    const status   = searchParams.get("status") || "paid";
    const kampanya = (searchParams.get("kampanya") || "").trim();
    const debug    = searchParams.get("debug") === "1";

    if (!start || !end) {
      return NextResponse.json({ error: "start ve end gerekli (YYYY-MM-DD)" }, { status: 400 });
    }

    // TR saatine göre gün başı/sonu → ISO
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişleri çek
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // 2) Line item'lara kampanya_seri'i yaz
    orders = await attachKampanyaSeriToOrders(orders);

    // 3) Eğer kampanya seçiliyse line_item bazında **ÖNCE** filtrele
    if (kampanya) {
      const k = kampanya;
      orders = orders
        .map(o => ({
          ...o,
          line_items: (o.line_items || []).filter(
            li => (li?.kampanya_seri || "").toString().trim() === k
          ),
        }))
        .filter(o => (o.line_items || []).length > 0);
    }

    // 4) Kalan siparişlerde vendor boşsa ürünlerden tamamla
    if (orders.some(o => (o.line_items || []).some(li => !li?.vendor))) {
      orders = await enrichOrdersWithProductVendors(orders);
    }

    // 5) Kalan satırlara stok bilgisi ekle (GraphQL+REST fallback)
    orders = await attachAvailableStockByVariant(orders);

    if (debug) {
      const stats = { orders: orders.length, lineItems: 0, withKampanyaSeri: 0 };
      for (const o of orders) for (const li of (o.line_items || [])) {
        stats.lineItems += 1;
        if ((li.kampanya_seri || "").trim()) stats.withKampanyaSeri += 1;
      }
      return NextResponse.json({ orders, _debug: stats });
    }

    return NextResponse.json({ orders });
  } catch (e) {
    console.error("API /orders error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

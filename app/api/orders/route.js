// app/api/orders/route.js
import { NextResponse } from "next/server";
import {
  fetchOrders,
  enrichOrdersWithProductVendors,
  attachAvailableStockByVariant,
} from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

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

    // TR saatine göre gün başı/sonu → ISO
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişler
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // 2) Vendor (marka) eksik olan varsa ürünlerden tamamla
    const needsVendor = orders.some(o => (o.line_items || []).some(li => !li?.vendor));
    if (needsVendor) {
      orders = await enrichOrdersWithProductVendors(orders);
    }

    // 3) Satır kalemlerine stok ekle (GraphQL available toplamı; gerektiğinde REST inventory_quantity fallback)
    orders = await attachAvailableStockByVariant(orders);

    if (debug) {
      const stats = { orders: orders.length, lineItems: 0, withInStock: 0, withLocationBreakdown: 0 };
      for (const o of orders) for (const li of (o.line_items || [])) {
        stats.lineItems += 1;
        if (typeof li.in_stock !== "undefined") stats.withInStock += 1;
        if (Array.isArray(li.stock_locations) && li.stock_locations.length) stats.withLocationBreakdown += 1;
      }
      return NextResponse.json({ orders, _debug: stats });
    }

    return NextResponse.json({ orders });
  } catch (e) {
    console.error("API /orders error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

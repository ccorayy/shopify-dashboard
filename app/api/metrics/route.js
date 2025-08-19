// app/api/metrics/route.js
import { NextResponse } from "next/server";
import { fetchOrders, attachKampanyaSeriToOrders } from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const toNum = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : (typeof v === "number" ? v : 0);
  return Number.isFinite(n) ? n : 0;
};

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start    = searchParams.get("start");
    const end      = searchParams.get("end");
    const status   = searchParams.get("status") || "paid";
    const kampanya = (searchParams.get("kampanya") || "").trim(); // ← kampanya_seri paramı

    if (!start || !end) {
      return NextResponse.json({ error: "start ve end gerekli (YYYY-MM-DD)" }, { status: 400 });
    }

    // TR saatine göre gün başı/sonu → ISO
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // Siparişleri çek
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // Eğer kampanya filtresi varsa line_item.kampanya_seri alanını ekleyip
    // sadece o kampanyaya ait kalemlerle hesaplayacağız.
    let useOrders = orders;
    let currency  = "TRY";

    if (kampanya) {
      // line item’lara kampanya_seri ekle
      useOrders = await attachKampanyaSeriToOrders(orders);

      // her sipariş içinde sadece kampanya ile eşleşen kalemleri bırak
      const k = kampanya;
      useOrders = useOrders
        .map(o => ({
          ...o,
          line_items: (o.line_items || []).filter(
            li => (li?.kampanya_seri || "").toString().trim() === k
          ),
        }))
        .filter(o => (o.line_items || []).length > 0);
    }

    // --- METRİKLERİ HESAPLA ---
    let ordersCount = 0; // kampanyaya giren sipariş sayısı (>=1 eşleşen kalem)
    let itemsCount  = 0; // toplam satılan ürün adedi (eşleşen kalemlerden)
    let subtotal    = 0; // eşleşen kalemlerin (price * quantity) toplamı
    let discount    = 0; // eşleşen kalemlerin total_discount toplamı
    let tax         = 0; // eşleşen kalemlerin tax_lines toplamı
    let shipping    = 0; // sipariş kargosunun adet oranlı payı
    let revenue     = 0; // subtotal - discount + tax + shipping

    for (const o of useOrders) {
      // Bu siparişte kaç adet eşleşen kalem var?
      const matchedItems = o.line_items || [];
      if (matchedItems.length === 0) continue;

      // Sipariş dövizi
      if (o.currency) currency = o.currency;

      ordersCount += 1;

      // Siparişin tamamındaki toplam adet (oranlama için)
      const orderQtyTotal = (o.line_items || []).reduce((a, li) => a + toNum(li.quantity), 0);
      const matchedQty    = matchedItems.reduce((a, li) => a + toNum(li.quantity), 0);
      itemsCount         += matchedQty;

      // Line item bazlı ara toplam & iskonto & vergi
      for (const li of matchedItems) {
        const qty   = toNum(li.quantity);
        const price = toNum(li.price); // birim
        subtotal   += price * qty;
        discount   += toNum(li.total_discount);

        // li.tax_lines[].price genelde kalem vergi toplamı
        for (const tl of (li.tax_lines || [])) {
          tax += toNum(tl.price);
        }
      }

      // Kargoyu adet oranında paylaştır
      const shipTotal = (o.shipping_lines || []).reduce((a, sl) => a + toNum(sl.price), 0);
      if (orderQtyTotal > 0 && shipTotal > 0 && matchedQty > 0) {
        shipping += shipTotal * (matchedQty / orderQtyTotal);
      }
    }

    revenue = subtotal - discount + tax + shipping;
    const aov = ordersCount ? revenue / ordersCount : 0;

    return NextResponse.json({
      ordersCount,
      itemsCount,
      subtotal: Number(subtotal.toFixed(2)),
      discount: Number(discount.toFixed(2)),
      shipping: Number(shipping.toFixed(2)),
      tax:      Number(tax.toFixed(2)),
      revenue:  Number(revenue.toFixed(2)),
      aov:      Number(aov.toFixed(2)),
      currency,
      uniqueCustomers: undefined, // kampanya kırılımında tipik olarak gösterilmiyor; istenirse eklenebilir
    });
  } catch (e) {
    console.error("API /metrics error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

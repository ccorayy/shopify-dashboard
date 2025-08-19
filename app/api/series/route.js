// app/api/series/route.js
import { NextResponse } from "next/server";
import {
  fetchOrders,
  attachKampanyaSeriToOrders,       // numara (ör. 1044)
  attachKampanyaSeriIsimToOrders,   // isim  (ör. Yaz İndirimi)
} from "../../../lib/shopify";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const start  = searchParams.get("start");
    const end    = searchParams.get("end");
    const status = searchParams.get("status") || "paid";

    if (!start || !end) {
      return NextResponse.json(
        { error: "start ve end gerekli (YYYY-MM-DD)" },
        { status: 400 }
      );
    }

    // TR saatine göre gün başı/sonu → ISO
    const startISO = new Date(`${start}T00:00:00+03:00`).toISOString();
    const endISO   = new Date(`${end}T23:59:59.999+03:00`).toISOString();

    // 1) Siparişleri çek
    let orders = await fetchOrders({ startISO, endISO, financial_status: status });

    // 2) Line item'lara kampanya alanlarını ekle
    orders = await attachKampanyaSeriToOrders(orders);       // li.kampanya_seri
    orders = await attachKampanyaSeriIsimToOrders(orders);   // li.kampanya_seri_isim

    // 3) Benzersiz listeleri oluştur
    const seriesSet      = new Set(); // numara
    const seriesNameSet  = new Set(); // isim

    for (const o of orders) {
      for (const li of (o.line_items || [])) {
        const s  = (li?.kampanya_seri ?? "").toString().trim();
        const sn = (li?.kampanya_seri_isim ?? "").toString().trim();
        if (s)  seriesSet.add(s);
        if (sn) seriesNameSet.add(sn);
      }
    }

    // Numara olanları sayısal sıralayalım; isimler TR alfabetik
    const series = Array.from(seriesSet).sort((a, b) => {
      const an = Number(a), bn = Number(b);
      const aIsNum = Number.isFinite(an), bIsNum = Number.isFinite(bn);
      if (aIsNum && bIsNum) return an - bn;
      return a.localeCompare(b, "tr", { numeric: true });
    });

    const seriesNames = Array.from(seriesNameSet).sort((a, b) =>
      a.localeCompare(b, "tr")
    );

    // 👇 Artık iki liste birden dönüyor
    return NextResponse.json({ series, seriesNames });
  } catch (e) {
    console.error("API /series error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// İki YYYY-MM-DD tarihi arasındaki fark (her iki gün DAHİL)
export function dateDiffInDaysInclusive(startYYYYMMDD, endYYYYMMDD) {
  if (!startYYYYMMDD || !endYYYYMMDD) return 1;
  const s = new Date(startYYYYMMDD + "T00:00:00");
  const e = new Date(endYYYYMMDD + "T00:00:00");
  const ms = e - s;
  const days = Math.floor(ms / 86400000) + 1;
  return Math.max(days, 1);
}

/**
 * Satış hızı — varyant bazında özet
 * - vendorFilter varsa o markadaki satırları sayar
 * - kampanya_seri: line_item.kampanya_seri ilk DOLU değer yakalanır, sonra boşlarla ezilmez
 */
export function salesVelocityByVariant(orders, days = 10, vendorFilter = null) {
  const map = new Map(); // variant_id -> agg

  for (const o of orders || []) {
    for (const li of o.line_items || []) {
      const vid = li?.variant_id;
      if (!vid) continue;
      if (vendorFilter && li.vendor && li.vendor !== vendorFilter) continue;

      const prev = map.get(vid) || {
        sold: 0,
        inStock: (typeof li.in_stock === "number" ? li.in_stock : 0),
        title: li.title,
        sku: li.sku,
        vendor: li.vendor,
        kampanya_seri: undefined, // özellikle undefined başlat
      };

      // satış adedi topla
      prev.sold += Number(li.quantity || 0);

      // stok son görülen değerle güncellenir
      if (typeof li.in_stock === "number") {
        prev.inStock = li.in_stock;
      }

      // temel alanlar boşsa doldur
      if (!prev.title && li.title) prev.title = li.title;
      if (!prev.sku && li.sku) prev.sku = li.sku;
      if (!prev.vendor && li.vendor) prev.vendor = li.vendor;

      // KAMPANYA SERİ: sadece DOLU bir değeri, ve henüz set edilmemişse ata
      const ks = (li.kampanya_seri ?? "").toString().trim();
      if ((prev.kampanya_seri == null || prev.kampanya_seri === "") && ks) {
        prev.kampanya_seri = ks;
      }

      map.set(vid, prev);
    }
  }

  const out = [];
  for (const [variant_id, v] of map.entries()) {
    const daily = days > 0 ? v.sold / days : 0;
    const daysLeft = daily > 0 ? v.inStock / daily : null; // null = hesaplanamaz

    out.push({
      variant_id,
      sku: v.sku || "-",
      vendor: v.vendor || "-",
      title: v.title || "-",
      sold: v.sold,
      inStock: v.inStock,
      daily: Number(daily.toFixed(2)),
      daysLeft: (daysLeft != null && isFinite(daysLeft)) ? Math.round(daysLeft) : null,
      kampanya_seri: (v.kampanya_seri != null && String(v.kampanya_seri).trim() !== "") ? String(v.kampanya_seri) : "", // tablo için net
    });
  }

  // en kritikler (en az gün kalan) önce
  return out.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));
}

export function channelFromOrder(o) {
  const ref = (o.landing_site_ref || "").toLowerCase();
  const refer = (o.referring_site || "").toLowerCase();
  if (ref.includes("akakce")) return "Akakçe";
  if (refer.includes("google")) return "Google";
  if (!refer && !ref) return "Direct";
  try {
    const url = new URL(o.referring_site);
    return url.hostname.replace(/^www\./, "");
  } catch {
    return refer || ref || "Other";
  }
}

export function deviceFromUA(o) {
  const ua = (o.client_details?.user_agent || "").toLowerCase();
  if (!ua) return "Unknown";
  if (ua.includes("iphone") || ua.includes("android") || ua.includes("mobile")) return "Mobile";
  return "Desktop";
}

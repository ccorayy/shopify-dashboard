// app/components/Kpis.jsx
"use client";

export default function Kpis({ kpi }) {
  // kpi henüz gelmediyse kartları göstermeyelim
  if (!kpi) return null;

  // Güvenli alan okumaları (anahtar adları değişse de tolere etmeye çalışalım)
  const revenue =
    pickNumber(kpi.totalRevenue, kpi.revenue, kpi.grossRevenue, kpi.current_total_price) ?? 0;
  const orderCount =
    pickNumber(kpi.orderCount, kpi.orders, kpi.totalOrders) ?? 0;
  const unitsSold =
    pickNumber(kpi.unitsSold, kpi.totalUnits, kpi.items) ?? 0;
  const aov =
    pickNumber(kpi.avgOrderValue, kpi.aov) ?? (orderCount ? revenue / orderCount : 0);

  const wrap = {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: 12,
    marginBottom: 16,
  };
  const card = {
    border: "1px solid #eee",
    borderRadius: 12,
    padding: 12,
    background: "#fff",
  };
  const label = { fontSize: 12, opacity: 0.7, marginBottom: 6 };
  const value = { fontSize: 22, fontWeight: 800, lineHeight: 1.1 };
  const sub = { fontSize: 12, opacity: 0.7, marginTop: 6 };

  return (
    <div style={wrap}>
      <div style={card}>
        <div style={label}>Toplam Ciro</div>
        <div style={value}>{formatTRY(revenue)}</div>
        <div style={sub}>Dönem toplam tahsilat</div>
      </div>

      <div style={card}>
        <div style={label}>Sipariş Adedi</div>
        <div style={value}>{fmt(orderCount)}</div>
        <div style={sub}>Toplam sipariş sayısı</div>
      </div>

      <div style={card}>
        <div style={label}>Adet Satış</div>
        <div style={value}>{fmt(unitsSold)}</div>
        <div style={sub}>Toplam satılan ürün adedi</div>
      </div>

      <div style={card}>
        <div style={label}>Sepet Ortalaması (AOV)</div>
        <div style={value}>{formatTRY(aov)}</div>
        <div style={sub}>Ciro / Sipariş</div>
      </div>
    </div>
  );
}

/* ---------------- helpers ---------------- */

function pickNumber(...vals) {
  for (const v of vals) {
    const n = Number(v);
    if (isFinite(n)) return n;
  }
  return undefined;
}

function fmt(n) {
  // Basit binlik ayırıcı; locale kullanmıyoruz ki hydration farkı olmasın
  return Number(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatTRY(n) {
  // Sade, sabit format (locale farklılıkları => hydration hatası olmasın)
  const num = Number(n || 0);
  return "₺ " + fmt(num.toFixed(2));
}

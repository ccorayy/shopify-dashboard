// app/components/Kpis.jsx
"use client";

function num(n) { return Number(n || 0); }
function fmtNum(n) { return new Intl.NumberFormat("tr-TR").format(num(n)); }
function fmtMoney(n, c = "TRY") {
  try {
    return new Intl.NumberFormat("tr-TR", { style: "currency", currency: c }).format(num(n));
  } catch {
    return fmtNum(n);
  }
}

// kpi gelmezse orders'tan basit fallback
function fromOrders(orders = []) {
  let revenue = 0, ordersCount = 0, itemsCount = 0, currency = "TRY";
  for (const o of orders) {
    ordersCount += 1;
    itemsCount  += (o.line_items || []).reduce((a, li) => a + num(li.quantity), 0);
    revenue     += num(o.total_price ?? o.subtotal_price);
    if (o.currency) currency = o.currency;
  }
  const aov = ordersCount ? revenue / ordersCount : 0;
  return { revenue, ordersCount, itemsCount, aov, currency };
}

export default function Kpis({ kpi, orders }) {
  const src = kpi && typeof kpi === "object" ? kpi : fromOrders(orders);

  // belirgin kart stilleri
  const wrap = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: 16,
    margin: "8px 0 16px",
  };
  const card = {
    border: "1px solid #d1d5db",       // gray-300
    borderRadius: 12,
    background: "#ffffff",
    boxShadow: "0 2px 6px rgba(0,0,0,.06)",
    padding: "14px 16px",
  };
  const label = { fontSize: 13, color: "#6b7280", marginBottom: 6 }; // gray-500
  const value = { fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", color: "#111827" }; // gray-900
  const sub   = { fontSize: 12, color: "#9ca3af", marginTop: 2 }; // gray-400

  return (
    <div style={wrap}>
      <div style={card}>
        <div style={label}>Toplam Ciro</div>
        <div style={value}>{fmtMoney(src.revenue, src.currency || "TRY")}</div>
        <div style={sub}>Dönem toplam tahsilat</div>
      </div>
      <div style={card}>
        <div style={label}>Sipariş Adedi</div>
        <div style={value}>{fmtNum(src.ordersCount)}</div>
        <div style={sub}>Toplam sipariş sayısı</div>
      </div>
      <div style={card}>
        <div style={label}>Adet Satış</div>
        <div style={value}>{fmtNum(src.itemsCount)}</div>
        <div style={sub}>Toplam satılan ürün adedi</div>
      </div>
      <div style={card}>
        <div style={label}>Sepet Ortalaması (AOV)</div>
        <div style={value}>{fmtMoney(src.aov, src.currency || "TRY")}</div>
        <div style={sub}>Ciro / Sipariş</div>
      </div>
    </div>
  );
}

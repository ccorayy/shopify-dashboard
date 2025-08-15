"use client";
import { useMemo } from "react";
import { Bar } from "react-chartjs-2";
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from "chart.js";
ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend);

function fmtDate(dtISO) {
  try { return new Date(dtISO).toLocaleString("tr-TR"); } catch { return dtISO; }
}

export default function OrdersChart({ orders, brand = null }) {
  // --- Grafik & KPI ---
  const { labels, values, currency, total, orderCount, avg, unitsSold } = useMemo(() => {
    const byDay = new Map();
    let curr = "";
    let units = 0;

    if (brand) {
      const brandOrderIds = new Set();
      for (const o of orders) {
        curr = o.currency || curr;
        const day = new Date(o.created_at).toISOString().slice(0, 10);
        let sumForDay = 0;
        for (const li of (o.line_items || [])) {
          if (li?.vendor === brand) {
            const qty = Number(li.quantity || 0);
            const price = Number(li.price || 0);
            sumForDay += qty * price;
            units += qty;                         // <-- satılan adet
            brandOrderIds.add(o.id || o.name || `${o.created_at}`);
          }
        }
        if (sumForDay > 0) byDay.set(day, (byDay.get(day) || 0) + sumForDay);
      }
      const entries = Array.from(byDay.entries()).sort(([a],[b]) => a.localeCompare(b));
      const labels = entries.map(([d]) => d);
      const values = entries.map(([,v]) => v);
      const total = values.reduce((a,b)=>a+b, 0);
      const orderCount = brandOrderIds.size;
      const avg = orderCount ? total / orderCount : 0;
      return { labels, values, currency: curr, total, orderCount, avg, unitsSold: units };
    } else {
      for (const o of orders) {
        curr = o.currency || curr;
        const day = new Date(o.created_at).toISOString().slice(0, 10);
        const price = Number(o.total_price || 0);
        byDay.set(day, (byDay.get(day) || 0) + price);
        for (const li of (o.line_items || [])) {
          units += Number(li.quantity || 0);     // <-- tüm siparişlerden adet
        }
      }
      const entries = Array.from(byDay.entries()).sort(([a],[b]) => a.localeCompare(b));
      const labels = entries.map(([d]) => d);
      const values = entries.map(([,v]) => v);
      const total = values.reduce((a,b)=>a+b, 0);
      const orderCount = orders.length;
      const avg = orderCount ? total / orderCount : 0;
      return { labels, values, currency: curr, total, orderCount, avg, unitsSold: units };
    }
  }, [orders, brand]);

  // --- Detay tablo (satır: order line item) ---
  const detailRows = useMemo(() => {
    const rows = [];
    for (const o of orders) {
      for (const li of (o.line_items || [])) {
        if (brand && li?.vendor !== brand) continue;
        const qty = Number(li.quantity || 0);
        const unit = Number(li.price || 0);
        rows.push({
          orderName: o.name || "",
          orderDate: o.created_at || "",
          product: li.title || "(Ürün)",
          variant: li.variant_title || "",
          sku: li.sku || "",
          quantity: qty,
          unitPrice: unit,
          total: qty * unit,
          inStock: (li.in_stock ?? null),           // <-- mevcut stok
          currency: o.currency || "",
        });
      }
    }
    rows.sort((a,b) => {
      const ta = new Date(a.orderDate).getTime();
      const tb = new Date(b.orderDate).getTime();
      if (tb !== ta) return tb - ta;
      return b.total - a.total;
    });
    return rows;
  }, [orders, brand]);

  return (
    <div style={{ paddingTop: 12 }}>
      {/* KPI'lar */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, marginBottom:12 }}>
        <div><b>Toplam Ciro:</b> {total.toFixed(2)} {currency}</div>
        <div><b>Sipariş Adedi:</b> {orderCount}</div>
        <div><b>Ortalama Sepet:</b> {avg.toFixed(2)} {currency}</div>
        <div><b>Toplam Satış Adedi:</b> {unitsSold}</div> {/* <-- yeni KPI */}
      </div>

      {/* Grafik */}
      <Bar data={{ labels, datasets: [{ label: brand ? `Günlük Ciro – ${brand}` : "Günlük Ciro", data: values }] }} />

      {/* Detay Tablo */}
      <h2 style={{ marginTop: 24, marginBottom: 8 }}>Satılan Ürünler (Detay)</h2>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ background:"#f5f5f5" }}>
              <th style={th}>Sipariş No</th>
              <th style={th}>Sipariş Tarihi</th>
              <th style={th}>Ürün</th>
              <th style={th}>Varyant</th>
              <th style={th}>SKU</th>
              <th style={{...th, textAlign:"right"}}>Adet</th>
              <th style={{...th, textAlign:"right"}}>Birim Fiyat</th>
              <th style={{...th, textAlign:"right"}}>Toplam</th>
              <th style={{...th, textAlign:"right"}}>Mevcut Stok</th> {/* <-- başlık güncellendi */}
            </tr>
          </thead>
          <tbody>
            {detailRows.length === 0 ? (
              <tr><td colSpan={9} style={{ padding: 12, textAlign:"center", opacity:.7 }}>Bu aralıkta ürün bulunamadı.</td></tr>
            ) : (
              detailRows.map((r, idx) => (
                <tr key={idx}>
                  <td style={td}>{r.orderName}</td>
                  <td style={td}>{fmtDate(r.orderDate)}</td>
                  <td style={td}>{r.product}</td>
                  <td style={td}>{r.variant || "-"}</td>
                  <td style={td}>{r.sku || "-"}</td>
                  <td style={{...td, textAlign:"right"}}>{r.quantity}</td>
                  <td style={{...td, textAlign:"right"}}>{r.unitPrice.toFixed(2)} {r.currency}</td>
                  <td style={{...td, textAlign:"right"}}>{r.total.toFixed(2)} {r.currency}</td>
                  <td style={{...td, textAlign:"right"}}>{(r.inStock ?? "-")}</td> {/* <-- hücre güncellendi */}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const th = { padding:"10px 8px", borderBottom:"1px solid #ddd", textAlign:"left", whiteSpace:"nowrap" };
const td = { padding:"8px 8px", borderBottom:"1px solid #eee", whiteSpace:"nowrap" };

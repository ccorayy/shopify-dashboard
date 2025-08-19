"use client";

import React from "react";
import { salesVelocityByVariant } from "../../lib/analytics";

const th = { padding: "10px 8px", borderBottom: "1px solid #ddd", textAlign: "left", whiteSpace: "nowrap" };
const td = { padding: "8px 8px", borderBottom: "1px solid #eee", whiteSpace: "nowrap" };

export default function VelocityTable({ orders, days, vendorFilter }) {
  // Stok ŞARTI YOK: Sadece satışı olanları (sold > 0) göster
  const rowsAll = salesVelocityByVariant(orders, days, vendorFilter);
  const rows = rowsAll.filter((r) => r.sold > 0);

  if (!rows.length) {
    return <p style={{ marginTop: 8, opacity: 0.7 }}>Veri yok…</p>;
  }

  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
        <thead>
          <tr style={{ background: "#f5f5f5" }}>
            <th style={th}>SKU</th>
            <th style={th}>Marka</th>
            <th style={th}>Ürün</th>
            <th style={{ ...th, textAlign: "right" }}>Satış</th>
            <th style={{ ...th, textAlign: "right" }}>Stok</th>
            <th style={{ ...th, textAlign: "right" }}>Günlük Satış</th>
            <th style={{ ...th, textAlign: "right" }}>Tahmini Gün Kaldı</th>
            <th style={th}>Kampanya Serisi</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.variant_id}>
              <td style={td}>{r.sku || "-"}</td>
              <td style={td}>{r.vendor || "-"}</td>
              <td style={td}>{r.title || "-"}</td>
              <td style={{ ...td, textAlign: "right" }}>{r.sold}</td>
              <td style={{ ...td, textAlign: "right" }}>{r.inStock}</td>
              <td style={{ ...td, textAlign: "right" }}>{r.daily?.toFixed?.(2) ?? r.daily}</td>
              <td style={{ ...td, textAlign: "right" }}>
                {r.daysLeft == null || !isFinite(r.daysLeft) ? "-" : r.daysLeft}
              </td>
              <td style={td}>{r.kampanya_seri || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

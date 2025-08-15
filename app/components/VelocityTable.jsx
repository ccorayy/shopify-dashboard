"use client";
import { salesVelocityByVariant } from "../../lib/analytics";

const th = { padding:"10px 8px", borderBottom:"1px solid #ddd", textAlign:"left", whiteSpace:"nowrap" };
const td = { padding:"8px 8px", borderBottom:"1px solid #eee", whiteSpace:"nowrap" };

export default function VelocityTable({ orders, days, vendorFilter=null, limit=20 }) {
  const rows = salesVelocityByVariant(orders, days, vendorFilter).slice(0, limit);
  if (!rows.length) return null;

  const badge = (n) => {
    if (n==null) return <span style={{opacity:.6}}>—</span>;
    const color = n<=7 ? "#cc2936" : n<=14 ? "#e69500" : "#2e7d32";
    return <span style={{padding:"2px 6px",borderRadius:8,background:"#f7f7f7",color:color,fontWeight:700}}>{n} gün</span>;
  };

  return (
    <div style={{padding:12,border:"1px solid #eee",borderRadius:12}}>
      <div style={{fontWeight:700,marginBottom:8}}>Hızlı Tükenenler (stok / satış hızı)</div>
      <div style={{overflowX:"auto"}}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ background: "#f5f5f5" }}>
              <th style={th}>SKU</th>
              <th style={th}>Marka</th>
              <th style={th}>Ürün</th>
              <th style={{...th,textAlign:"right"}}>Satılan</th>
              <th style={{...th,textAlign:"right"}}>Stok</th>
              <th style={{...th,textAlign:"right"}}>Günlük Hız</th>
              <th style={{...th,textAlign:"right"}}>Kalan Gün</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r=>(
              <tr key={r.variant_id}>
                <td style={td}>{r.sku}</td>
                <td style={td}>{r.vendor || "-"}</td>
                <td style={td}>{r.title}</td>
                <td style={{...td,textAlign:"right"}}>{r.sold}</td>
                <td style={{...td,textAlign:"right"}}>{r.inStock}</td>
                <td style={{...td,textAlign:"right"}}>{r.daily}</td>
                <td style={{...td,textAlign:"right"}}>{badge(r.daysLeft)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{opacity:.65, fontSize:12, marginTop:6}}>
        * Dönem: {days} gün. Günlük hız = Satılan / gün. Kalan gün = Stok / Günlük hız.
      </div>
    </div>
  );
}

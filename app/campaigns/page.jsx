// app/campaigns/page.jsx
"use client";

import React, { useEffect, useMemo, useState } from "react";

const th = { padding:"10px 8px", borderBottom:"1px solid #ddd", textAlign:"left", whiteSpace:"nowrap" };
const td = { padding:"8px 8px",  borderBottom:"1px solid #eee", whiteSpace:"nowrap" };

function todayYYYYMMDD() { const d=new Date(); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }
function tenDaysAgoYYYYMMDD() { const d=new Date(); d.setDate(d.getDate()-9); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }

const STATUS_OPTIONS = [
  { value:"paid",               label:"Ödendi" },
  { value:"any",                label:"Tümü" },
  { value:"authorized",         label:"Yetkilendirildi" },
  { value:"refunded",           label:"İade Edildi" },
  { value:"voided",             label:"İptal (Voided)" },
  { value:"partially_paid",     label:"Kısmi Ödeme" },
  { value:"partially_refunded", label:"Kısmi İade" },
  { value:"pending",            label:"Beklemede" },
];

export default function CampaignsPage() {
  const [start, setStart]   = useState(tenDaysAgoYYYYMMDD());
  const [end, setEnd]       = useState(todayYYYYMMDD());
  const [status, setStatus] = useState("paid");

  const [loading, setLoading] = useState(false);
  const [err, setErr]         = useState("");
  const [currency, setCurrency] = useState("TRY");
  const [groups, setGroups]   = useState([]);

  // satır aç/kapa
  const [open, setOpen] = useState(new Set());
  const toggle = (key) => {
    setOpen(prev => {
      const s = new Set(prev);
      if (s.has(key)) s.delete(key); else s.add(key);
      return s;
    });
  };

  const viewKey = useMemo(() => `${start}|${end}|${status}`, [start,end,status]);

  async function load() {
    setLoading(true); setErr("");
    try {
      const url = `/api/campaign-stats?start=${start}&end=${end}&status=${status}`;
      const res = await fetch(url, { cache:"no-store" });
      const ct  = res.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await res.json() : { error: await res.text() };
      if (!res.ok) throw new Error(data?.error || res.statusText || `HTTP ${res.status}`);

      setCurrency(data.currency || "TRY");
      setGroups(Array.isArray(data.groups) ? data.groups : []);
      setOpen(new Set()); // her yüklemede kapat
    } catch(e) {
      setErr(String(e.message || e));
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [start,end,status]);

  const fmtMoney = (n) => (Number.isFinite(+n) ? (+n).toLocaleString("tr-TR", { style:"currency", currency }) : "-");
  const fmtInt   = (n) => (Number.isFinite(+n) ? Math.round(+n).toLocaleString("tr-TR") : "-");

  return (
    <main style={{ padding:24, maxWidth:1100, margin:"0 auto" }}>
      <h1>📊 Kampanya İstatistikleri</h1>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:12, margin:"12px 0" }}>
        <label>
          Başlangıç
          <input type="date" value={start} onChange={(e)=>setStart(e.target.value)} style={{ width:"100%" }}/>
        </label>
        <label>
          Bitiş
          <input type="date" value={end} onChange={(e)=>setEnd(e.target.value)} style={{ width:"100%" }}/>
        </label>
        <label>
          Ödeme Durumu
          <select value={status} onChange={(e)=>setStatus(e.target.value)} style={{ width:"100%" }}>
            {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div style={{ display:"flex", alignItems:"end", gap:8 }}>
          <button onClick={load} disabled={loading} style={{ padding:"8px 12px" }}>
            {loading ? "Yükleniyor..." : "Verileri Getir"}
          </button>
        </div>
      </div>

      {err && <p style={{ color:"crimson" }}>Hata: {err}</p>}

      <div style={{ overflowX:"auto", marginTop: 8 }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:14 }}>
          <thead>
            <tr style={{ background:"#f5f5f5" }}>
              <th style={th}>Kampanya</th>
              <th style={{...th, textAlign:"right"}}>Sipariş Adedi</th>
              <th style={{...th, textAlign:"right"}}>Adet</th>
              <th style={{...th, textAlign:"right"}}>Ara Toplam</th>
              <th style={{...th, textAlign:"right"}}>İndirim</th>
              <th style={{...th, textAlign:"right"}}>Kargo</th>
              <th style={{...th, textAlign:"right"}}>Vergi</th>
              <th style={{...th, textAlign:"right"}}>Ciro</th>
            </tr>
          </thead>
<tbody>
  {groups.length === 0 ? (
    <tr>
      <td style={{ ...td, padding: "20px 8px" }} colSpan={8}>
        Bu aralıkta kampanya verisi yok.
      </td>
    </tr>
  ) : groups.map((g, idx) => (
    <React.Fragment key={`grp:${g.key}:${idx}`}>
      <tr
        style={{ cursor: "pointer" }}
        onClick={() => toggle(g.key)}
        title="Ürün kırılımını göster/gizle"
      >
        <td style={td}><b>{g.key}</b></td>
        <td style={{ ...td, textAlign: "right" }}>{fmtInt(g.ordersCount)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtInt(g.itemsCount)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtMoney(g.subtotal)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtMoney(g.discount)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtMoney(g.shipping)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtMoney(g.tax)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmtMoney(g.revenue)}</td>
      </tr>

      {open.has(g.key) && (
        <tr key={`detail:${g.key}:${idx}`}>
          <td style={{ padding: 0 }} colSpan={8}>
            <div style={{ background: "#fafafa", padding: "8px 8px 12px 8px", borderBottom: "1px solid #eee" }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Bu kampanyada satılan ürünler</div>

              {Array.isArray(g.products) && g.products.length > 0 ? (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: "#f0f0f0" }}>
                        <th style={th}>Ürün</th>
                        <th style={th}>Varyant</th>
                        <th style={th}>SKU</th>
                        <th style={{ ...th, textAlign: "right" }}>Adet</th>
                        <th style={{ ...th, textAlign: "right" }}>Ara Toplam</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.products.map((p, i) => (
                        <tr key={`p:${g.key}:${i}`}>
                          <td style={td}>{p.title || "-"}</td>
                          <td style={td}>{p.variantTitle || "-"}</td>
                          <td style={td}>{p.sku || "-"}</td>
                          <td style={{ ...td, textAlign: "right" }}>{fmtInt(p.quantity)}</td>
                          <td style={{ ...td, textAlign: "right" }}>{fmtMoney(p.subtotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ opacity: 0.7 }}>Bu kampanya altında ürün bulunamadı.</div>
              )}
            </div>
          </td>
        </tr>
      )}
    </React.Fragment>
  ))}
</tbody>

        </table>
      </div>
    </main>
  );
}

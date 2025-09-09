"use client";

import React, { useEffect, useMemo, useState } from "react";

/* ---- basit stiller ---- */
const th = { padding:"10px 8px", borderBottom:"1px solid #ddd", textAlign:"left", whiteSpace:"nowrap" };
const td = { padding:"8px 8px",  borderBottom:"1px solid #eee", whiteSpace:"nowrap" };

function todayYYYYMMDD(){ const d=new Date(); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }
function tenDaysAgoYYYYMMDD(){ const d=new Date(); d.setDate(d.getDate()-9); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }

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

export default function ChannelMetricsPage() {
  const [start, setStart]     = useState(tenDaysAgoYYYYMMDD());
  const [end, setEnd]         = useState(todayYYYYMMDD());
  const [status, setStatus]   = useState("paid");
  const [includeJourney, setIncludeJourney] = useState(true);

  const [loading, setLoading] = useState(false);
  const [err, setErr]         = useState("");
  const [currency, setCurrency] = useState("TRY");
  const [groups, setGroups]   = useState([]);

  const [open, setOpen] = useState(new Set());
  const toggle = (key) => {
    setOpen(prev => {
      const s = new Set(prev);
      if (s.has(key)) s.delete(key); else s.add(key);
      return s;
    });
  };

  const fmtMoney = (n) => (Number.isFinite(+n) ? (+n).toLocaleString("tr-TR", { style:"currency", currency }) : "-");
  const fmtInt   = (n) => (Number.isFinite(+n) ? Math.round(+n).toLocaleString("tr-TR") : "-");

  async function load() {
    setLoading(true); setErr("");
    try {
      const inc = includeJourney ? "journey" : "";
      const url = `/api/source-stats?start=${start}&end=${end}&status=${status}${inc ? `&include=${inc}` : ""}`;
      const res = await fetch(url, { cache:"no-store" });
      const ct  = res.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await res.json() : { error: await res.text() };
      if (!res.ok) throw new Error(data?.error || res.statusText || `HTTP ${res.status}`);
      setCurrency(data.currency || "TRY");
      setGroups(Array.isArray(data.groups) ? data.groups : []);
      setOpen(new Set());
    } catch(e) {
      setErr(String(e.message || e));
      setGroups([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [start, end, status, includeJourney]);

  // Toplamlar
  const totals = useMemo(() => {
    return groups.reduce((a, g) => {
      a.orders  += +g.ordersCount || 0;
      a.items   += +g.itemsCount  || 0;
      a.subt    += +g.subtotal    || 0;
      a.disc    += +g.discount    || 0;
      a.ship    += +g.shipping    || 0;
      a.tax     += +g.tax         || 0;
      a.rev     += +g.revenue     || 0;
      a.newc    += +g.newCustomers|| 0;
      return a;
    }, { orders:0, items:0, subt:0, disc:0, ship:0, tax:0, rev:0, newc:0 });
  }, [groups]);

  return (
    <main style={{ padding:16, maxWidth:1200, margin:"0 auto" }}>
      <h1 style={{ fontSize:22, marginBottom:12 }}>📈 Kanal Metrikleri</h1>

      {/* Filtreler: mobil uyumlu grid */}
      <div
        style={{
          display:"grid",
          gridTemplateColumns:"repeat(4, minmax(0,1fr))",
          gap:12,
          margin:"12px 0"
        }}
      >
        <label style={{ display:"grid", gap:6 }}>
          <span style={{ fontSize:12, opacity:.8 }}>Başlangıç</span>
          <input type="date" value={start} onChange={(e)=>setStart(e.target.value)} style={{ width:"100%", padding:"8px" }}/>
        </label>
        <label style={{ display:"grid", gap:6 }}>
          <span style={{ fontSize:12, opacity:.8 }}>Bitiş</span>
          <input type="date" value={end} onChange={(e)=>setEnd(e.target.value)} style={{ width:"100%", padding:"8px" }}/>
        </label>
        <label style={{ display:"grid", gap:6 }}>
          <span style={{ fontSize:12, opacity:.8 }}>Ödeme Durumu</span>
          <select value={status} onChange={(e)=>setStatus(e.target.value)} style={{ width:"100%", padding:"8px" }}>
            {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div style={{ display:"grid", alignContent:"end", gap:8 }}>
          <label style={{ display:"flex", alignItems:"center", gap:8, fontSize:13 }}>
            <input type="checkbox" checked={includeJourney} onChange={(e)=>setIncludeJourney(e.target.checked)} />
            Journey (kaynak açıklaması & yeni müşteri)
          </label>
          <button onClick={load} disabled={loading} style={{ padding:"8px 12px" }}>
            {loading ? "Yükleniyor..." : "Verileri Getir"}
          </button>
        </div>
      </div>

      {/* Mobil uyum: küçük ekranlarda 1 kolonlu filtre */}
      <style>{`
        @media (max-width: 720px) {
          main { padding:12px; }
          h1 { font-size: 18px; }
          .table-wrap { margin-top: 8px; }
          .filters { grid-template-columns: 1fr !important; }
        }
      `}</style>

      {err && <p style={{ color:"crimson" }}>Hata: {err}</p>}

      <div className="table-wrap" style={{ overflowX:"auto", marginTop: 8 }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:14, minWidth: 900 }}>
          <thead>
            <tr style={{ background:"#f5f5f5" }}>
              <th style={th}>Kanal</th>
              <th style={{...th, textAlign:"right"}} title="Sipariş sayısı">Sipariş</th>
              <th style={{...th, textAlign:"right"}} title="Satılan toplam adet">Adet</th>
              <th style={{...th, textAlign:"right"}}>Ara Toplam</th>
              <th style={{...th, textAlign:"right"}}>İndirim</th>
              <th style={{...th, textAlign:"right"}}>Kargo</th>
              <th style={{...th, textAlign:"right"}}>Vergi</th>
              <th style={{...th, textAlign:"right"}}>Ciro</th>
              <th style={{...th, textAlign:"right"}} title="Average Order Value">AOV</th>
              <th style={{...th, textAlign:"right"}} title="Yeni müşteri sipariş adedi">Yeni Müş.</th>
              <th style={{...th, textAlign:"right"}} title="Ortalama dönüşüm günü">Ort. Gün</th>
            </tr>
          </thead>
          <tbody>
            {groups.length === 0 ? (
              <tr>
                <td style={{...td, padding:"18px 8px"}} colSpan={11}>Bu aralıkta veri yok.</td>
              </tr>
            ) : groups.map((g, idx) => (
              <React.Fragment key={`row:${g.key}:${idx}`}>
                <tr
                  style={{ cursor:"pointer" }}
                  onClick={() => toggle(g.key)}
                  title="Detayları aç/kapat"
                >
                  <td style={{...td, maxWidth:380, overflow:"hidden", textOverflow:"ellipsis"}}>
                    <b>{g.label}</b>
                  </td>
                  <td style={{...td, textAlign:"right"}}>{fmtInt(g.ordersCount)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtInt(g.itemsCount)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.subtotal)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.discount)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.shipping)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.tax)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.revenue)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtMoney(g.aov)}</td>
                  <td style={{...td, textAlign:"right"}}>{fmtInt(g.newCustomers ?? 0)}</td>
                  <td style={{...td, textAlign:"right"}}>{g.avgDaysToConversion ?? "-"}</td>
                </tr>

                {open.has(g.key) && (
                  <tr key={`detail:${g.key}:${idx}`}>
                    <td style={{ padding:0 }} colSpan={11}>
                      <div style={{ background:"#fafafa", padding:"10px 8px 12px", borderBottom:"1px solid #eee" }}>
                        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                          <div>
                            <div style={{ fontWeight:600, marginBottom:6 }}>En sık Kaynak Açıklamaları</div>
                            {Array.isArray(g.topDescriptions) && g.topDescriptions.length > 0 ? (
                              <ul style={{ margin:0, paddingLeft:18 }}>
                                {g.topDescriptions.map((d,i)=>(
                                  <li key={`desc:${g.key}:${i}`} style={{ margin:"4px 0" }}>
                                    <span style={{ opacity:.9 }}>{d.text}</span>
                                    <span style={{ opacity:.6 }}> — {fmtInt(d.count)}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : <div style={{ opacity:.7 }}>Kayıt yok.</div>}
                          </div>
                          <div>
                            <div style={{ fontWeight:600, marginBottom:6 }}>En çok UTM Kampanyaları</div>
                            {Array.isArray(g.topCampaigns) && g.topCampaigns.length > 0 ? (
                              <ul style={{ margin:0, paddingLeft:18 }}>
                                {g.topCampaigns.map((c,i)=>(
                                  <li key={`utm:${g.key}:${i}`} style={{ margin:"4px 0" }}>
                                    <span style={{ opacity:.9 }}>{c.campaign}</span>
                                    <span style={{ opacity:.6 }}> — {fmtInt(c.count)}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : <div style={{ opacity:.7 }}>Kayıt yok.</div>}
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>

          {/* Toplam satırı */}
          {groups.length > 0 && (
            <tfoot>
              <tr style={{ background:"#fbfbfb" }}>
                <td style={{...th, fontWeight:700}}>TOPLAM</td>
                <td style={{...th, textAlign:"right"}}>{fmtInt(totals.orders)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtInt(totals.items)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.subt)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.disc)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.ship)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.tax)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.rev)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtMoney(totals.orders ? (totals.rev / totals.orders) : 0)}</td>
                <td style={{...th, textAlign:"right"}}>{fmtInt(totals.newc)}</td>
                <td style={{...th, textAlign:"right"}}>-</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </main>
  );
}

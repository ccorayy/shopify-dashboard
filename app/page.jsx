// app/page.jsx
"use client";

import dynamic from "next/dynamic";
import Link from "next/link"; // ← EKLENDİ
import { useEffect, useMemo, useState } from "react";
import { dateDiffInDaysInclusive } from "../lib/analytics";

const OrdersChart = dynamic(() => import("./components/OrdersChart"), { ssr: false });
import Kpis from "./components/Kpis";
import VelocityTable from "./components/VelocityTable";

const ALL = "__all__";

// Ödeme durumu seçenekleri (Shopify value → TR label)
const STATUS_OPTIONS = [
  { value: "paid",               label: "Ödendi" },
  { value: "any",                label: "Tümü" },
  { value: "authorized",         label: "Yetkilendirildi" },
  { value: "refunded",           label: "İade Edildi" },
  { value: "voided",             label: "İptal (Voided)" },
  { value: "partially_paid",     label: "Kısmi Ödeme" },
  { value: "partially_refunded", label: "Kısmi İade" },
  { value: "pending",            label: "Beklemede" },
];

const th = { padding: "10px 8px", borderBottom: "1px solid #ddd", textAlign: "left", whiteSpace: "nowrap" };
const td = { padding: "8px 8px", borderBottom: "1px solid #eee", whiteSpace: "nowrap" };

function todayYYYYMMDD() { const d = new Date(); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }
function tenDaysAgoYYYYMMDD() { const d = new Date(); d.setDate(d.getDate() - 9); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }

export default function Page() {
  const [start, setStart]   = useState(tenDaysAgoYYYYMMDD());
  const [end, setEnd]       = useState(todayYYYYMMDD());
  const [status, setStatus] = useState("paid");
  const [brand, setBrand]   = useState(ALL);

  const [orders, setOrders]   = useState([]);
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr]         = useState("");

  // KPI
  const [kpi, setKpi] = useState(null);

  // Kampanya Seri (numara) ve Kampanya Seri İsim
  const [series, setSeries] = useState(ALL);
  const [seriesList, setSeriesList] = useState([]);

  const [seriesName, setSeriesName] = useState(ALL);
  const [seriesNameList, setSeriesNameList] = useState([]);

  // Stok sorgu
  const [showLookup, setShowLookup] = useState(false);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupErr, setLookupErr] = useState("");
  const [lookupResults, setLookupResults] = useState([]);

  const viewKey = useMemo(
    () => `${start}|${end}|${status}|${series}|${seriesName}|${brand}`,
    [start, end, status, series, seriesName, brand]
  );

  // Client-side güvenlik filtresi (server filtrelese bile burada da uygula)
  const ordersFiltered = useMemo(() => {
    const hasSeri = series !== ALL;
    const hasName = seriesName !== ALL;
    if (!hasSeri && !hasName) return orders;

    return orders
      .map(o => ({
        ...o,
        line_items: (o.line_items || []).filter(li => {
          const s  = String(li?.kampanya_seri ?? "").trim();
          const sn = String(li?.kampanya_seri_isim ?? "").trim();
          const okS  = hasSeri ? s  === String(series).trim()     : true;
          const okSN = hasName ? sn === String(seriesName).trim() : true;
          return okS && okSN;
        }),
      }))
      .filter(o => (o.line_items || []).length > 0);
  }, [orders, series, seriesName]);

  // Kampanya listelerini getir (tek endpoint iki liste döndürüyor)
  async function loadSeriesList() {
    const url = `/api/series?start=${start}&end=${end}&status=${status}`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      const ct  = res.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await res.json() : { series: [], seriesNames: [] };

      const list  = Array.isArray(data.series) ? data.series : [];
      const names = Array.isArray(data.seriesNames) ? data.seriesNames : [];

      setSeriesList(list);
      setSeriesNameList(names);

      if (series !== ALL && !list.includes(series)) setSeries(ALL);
      if (seriesName !== ALL && !names.includes(seriesName)) setSeriesName(ALL);
    } catch (e) {
      console.warn("series list error:", e);
      setSeriesList([]); setSeriesNameList([]);
      setSeries(ALL); setSeriesName(ALL);
    }
  }

  // Siparişler + KPI
  async function load() {
    setLoading(true);
    setErr("");
    try {
      const qSeri = series     !== ALL ? `&kampanya=${encodeURIComponent(series)}` : "";
      const qName = seriesName !== ALL ? `&kampanya_isim=${encodeURIComponent(seriesName)}` : "";
      const kampQuery = `${qSeri}${qName}`;

      // Orders
      const ordersUrl = `/api/orders?start=${start}&end=${end}&status=${status}${kampQuery}`;
      const res = await fetch(ordersUrl, { cache: "no-store" });
      const ct  = res.headers.get("content-type") || "";
      const payload = ct.includes("application/json") ? await res.json() : { error: await res.text() };
      if (!res.ok) throw new Error(payload?.error || res.statusText || `HTTP ${res.status}`);

      const fetched = payload.orders || [];
      setOrders(fetched);

      // vendor listesi (filtre sonrası veri üzerinden)
      const setV = new Set();
      for (const o of fetched) for (const li of (o.line_items || [])) if (li?.vendor) setV.add(li.vendor);
      setVendors(Array.from(setV).sort((a, b) => a.localeCompare(b, "tr")));
      if (setV.size === 0) setBrand(ALL);

      // KPI (aynı kampQuery ile)
      const metricsUrl = `/api/metrics?start=${start}&end=${end}&status=${status}${kampQuery}`;
      const km   = await fetch(metricsUrl, { cache: "no-store" });
      const kmct = km.headers.get("content-type") || "";
      const kjson = kmct.includes("application/json") ? await km.json() : null;
      if (km.ok) setKpi(kjson);
      else console.warn("metrics error:", km.status, kjson);
    } catch (e) {
      setErr(String(e));
    } finally {
      setLoading(false);
    }
  }

  // İlk yük
  useEffect(() => {
    loadSeriesList();
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tarih/status veya kampanya seçimleri değiştiğinde yenile
  useEffect(() => {
    loadSeriesList();
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, end, status, series, seriesName]);

  // Stok sorgulama
  async function lookupStock() {
    setLookupLoading(true); setLookupErr(""); setLookupResults([]);
    try {
      const q = lookupInput.trim();
      if (!q) { setLookupLoading(false); return; }
      const res = await fetch(`/api/stock?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const ct  = res.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await res.json() : { error: await res.text() };
      if (!res.ok) throw new Error(data?.error || res.statusText);
      setLookupResults(data.results || []);
    } catch (e) {
      setLookupErr(String(e.message || e));
    } finally {
      setLookupLoading(false);
    }
  }

  const days = dateDiffInDaysInclusive(start, end);
  const vendorFilter = brand === ALL ? null : brand;

  return (
    <main style={{ padding: 24, maxWidth: 1100, margin: "0 auto" }}>
      <h1>🛒 Shopify – Satışlar</h1>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 12, margin: "12px 0" }}>
        <label>
          Başlangıç
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} style={{ width: "100%" }} />
        </label>
        <label>
          Bitiş
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} style={{ width: "100%" }} />
        </label>
        <label>
          Ödeme Durumu
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: "100%" }}>
            {STATUS_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>
        <label>
          Marka
          <select value={brand} onChange={(e) => setBrand(e.target.value)} style={{ width: "100%" }}>
            <option value={ALL}>Tümü</option>
            {vendors.map((v) => (<option key={v} value={v}>{v}</option>))}
          </select>
        </label>

        {/* Kampanya Seri (numara) */}
        <label>
          Kampanya Seri
          <select value={series} onChange={(e) => setSeries(e.target.value)} style={{ width: "100%" }}>
            <option value={ALL}>Tümü</option>
            {seriesList.map((s) => (<option key={s} value={s}>{s}</option>))}
          </select>
        </label>

        {/* Kampanya Seri İsim */}
        <label>
          Kampanya Seri İsim
          <select value={seriesName} onChange={(e) => setSeriesName(e.target.value)} style={{ width: "100%" }}>
            <option value={ALL}>Tümü</option>
            {seriesNameList.map((s) => (<option key={s} value={s}>{s}</option>))}
          </select>
        </label>

        <div style={{ display: "flex", alignItems: "end", gap: 8 }}>
          <button onClick={load} disabled={loading} style={{ padding: "8px 12px" }}>
            {loading ? "Yükleniyor..." : "Verileri Getir"}
          </button>
          <button onClick={() => setShowLookup((s) => !s)} style={{ padding: "8px 12px" }}>
            {showLookup ? "Stok Sorgulamayı Kapat" : "Stok Sorgula"}
          </button>

          {/* ← YENİ: Kampanya İstatistikleri sayfasına buton */}
          <Link
            href="/campaigns"
            style={{
              padding: "8px 12px",
              border: "1px solid #ddd",
              borderRadius: 6,
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              height: 36
            }}
          >
            Kampanya İstatistikleri
          </Link>
        </div>
      </div>

      <Kpis kpi={kpi} orders={ordersFiltered} />

      {/* Stok arama paneli */}
      {showLookup && (
        <div style={{ border: "1px solid #eee", borderRadius: 8, padding: 12, marginBottom: 16 }}>
          <form
            onSubmit={(e) => { e.preventDefault(); lookupStock(); }}
            style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}
            noValidate
          >
            <input
              placeholder="SKU veya barkod girin…"
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              style={{ padding: "8px 10px" }}
            />
            <button type="submit" disabled={lookupLoading} style={{ padding: "8px 12px" }}>
              {lookupLoading ? "Sorgulanıyor..." : "Sorgula"}
            </button>
          </form>

          {lookupErr && <p style={{ color: "crimson", marginTop: 8 }}>Hata: {lookupErr}</p>}

          {lookupResults.length > 0 ? (
            <div style={{ marginTop: 12, overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead>
                  <tr style={{ background: "#f5f5f5" }}>
                    <th style={th}>SKU</th>
                    <th style={th}>Barkod</th>
                    <th style={th}>Ürün</th>
                    <th style={th}>Varyant</th>
                    <th style={{ ...th, textAlign: "right" }}>Mevcut Stok (available)</th>
                  </tr>
                </thead>
                <tbody>
                  {lookupResults.map((r, i) => (
                    <tr key={i}>
                      <td style={td}>{r.sku || "-"}</td>
                      <td style={td}>{r.barcode || "-"}</td>
                      <td style={td}>{r.product_title || "-"}</td>
                      <td style={td}>{r.variant_title || "-"}</td>
                      <td style={{ ...td, textAlign: "right" }}>{r.available_total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <details style={{ marginTop: 8 }}>
                <summary>Lokasyon kırılımını göster</summary>
                <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                  {lookupResults.map((r, i) => (
                    <div key={i} style={{ padding: 8, border: "1px solid #eee", borderRadius: 6 }}>
                      <b>{r.product_title} / {r.variant_title}</b>
                      <ul style={{ margin: "6px 0 0 16px" }}>
                        {(r.locations || []).map((loc, j) => (
                          <li key={j}>{loc.locationName}: {loc.qty}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          ) : !lookupLoading && lookupInput.trim() ? (
            <p style={{ marginTop: 8, opacity: 0.7 }}>Sonuç bulunamadı.</p>
          ) : null}
        </div>
      )}

      {err && <p style={{ color: "crimson" }}>Hata: {err}</p>}

      {/* Kampanya filtreleri uygulanmış siparişleri child'lara gönderiyoruz */}
      <OrdersChart key={`chart:${viewKey}`} orders={ordersFiltered} brand={brand === ALL ? null : brand} />

      <div style={{ marginTop: 16 }}>
        <VelocityTable
          key={`vel:${viewKey}`}
          orders={ordersFiltered}
          days={dateDiffInDaysInclusive(start, end)}
          vendorFilter={brand === ALL ? null : brand}
        />
      </div>
    </main>
  );
}

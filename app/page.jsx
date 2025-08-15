// app/page.jsx
"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { dateDiffInDaysInclusive } from "../lib/analytics"; // gün sayısı helper

// Chart.js tabanlı bileşeni SSR dışı bırakmak iyi
const OrdersChart = dynamic(() => import("./components/OrdersChart"), { ssr: false });

// Basit bileşenleri doğrudan import et
import Kpis from "./components/Kpis";
import VelocityTable from "./components/VelocityTable";

const ALL = "__all__";

// basit tablo stilleri — stok sorgu paneli için
const th = {
  padding: "10px 8px",
  borderBottom: "1px solid #ddd",
  textAlign: "left",
  whiteSpace: "nowrap",
};
const td = {
  padding: "8px 8px",
  borderBottom: "1px solid #eee",
  whiteSpace: "nowrap",
};

function todayYYYYMMDD() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}
function tenDaysAgoYYYYMMDD() {
  const d = new Date();
  d.setDate(d.getDate() - 9);
  return d.toISOString().slice(0, 10);
}

export default function Page() {
  const [start, setStart] = useState(tenDaysAgoYYYYMMDD());
  const [end, setEnd] = useState(todayYYYYMMDD());
  const [status, setStatus] = useState("paid");
  const [brand, setBrand] = useState(ALL);
  const [orders, setOrders] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  // KPI state
  const [kpi, setKpi] = useState(null);

  // Stok sorgu paneli
  const [showLookup, setShowLookup] = useState(false);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupErr, setLookupErr] = useState("");
  const [lookupResults, setLookupResults] = useState([]); // [{sku, barcode, product_title, variant_title, available_total, locations[]}]
  
  async function load() {
    setLoading(true);
    setErr("");
    try {
      // Orders
      const res = await fetch(
        `/api/orders?start=${start}&end=${end}&status=${status}`,
        { cache: "no-store" }
      );
      const ct = res.headers.get("content-type") || "";
      const payload = ct.includes("application/json")
        ? await res.json()
        : { error: await res.text() };
      if (!res.ok) throw new Error(payload?.error || res.statusText || `HTTP ${res.status}`);

      const fetched = payload.orders || [];
      setOrders(fetched);

      // vendor listesini çıkar
      const setV = new Set();
      for (const o of fetched) {
        for (const li of o.line_items || []) {
          if (li?.vendor) setV.add(li.vendor);
        }
      }
      setVendors(Array.from(setV).sort((a, b) => a.localeCompare(b, "tr")));
      if (setV.size === 0) setBrand(ALL);

      // KPI
      const k = await fetch(
        `/api/metrics?start=${start}&end=${end}&status=${status}`,
        { cache: "no-store" }
      );
      const kct = k.headers.get("content-type") || "";
      const kjson = kct.includes("application/json") ? await k.json() : null;
      if (k.ok) setKpi(kjson);
      else console.warn("metrics error:", k.status, kjson);
    } catch (e) {
      setErr(String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // ilk açılışta yükle

  // Stok sorgulama (SKU veya barkod)
  async function lookupStock() {
    setLookupLoading(true);
    setLookupErr("");
    setLookupResults([]);
    try {
      const q = lookupInput.trim();
      if (!q) {
        setLookupLoading(false);
        return;
      }
      const res = await fetch(`/api/stock?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const ct = res.headers.get("content-type") || "";
      const data = ct.includes("application/json")
        ? await res.json()
        : { error: await res.text() };
      if (!res.ok) throw new Error(data?.error || res.statusText);

      setLookupResults(data.results || []);
    } catch (e) {
      setLookupErr(String(e.message || e));
    } finally {
      setLookupLoading(false);
    }
  }

  // Hızlı tükenenler için gün sayısı ve marka filtresi
  const days = dateDiffInDaysInclusive(start, end);
  const vendorFilter = brand === ALL ? null : brand;

  return (
    <main style={{ padding: 24, maxWidth: 1100, margin: "0 auto" }}>
      <h1>🛒 Shopify – Satışlar</h1>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(5,1fr)",
          gap: 12,
          margin: "12px 0",
        }}
      >
        <label>
          Başlangıç
          <input
            type="date"
            value={start}
            onChange={(e) => setStart(e.target.value)}
            style={{ width: "100%" }}
          />
        </label>
        <label>
          Bitiş
          <input
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            style={{ width: "100%" }}
          />
        </label>
        <label>
          Financial Status
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            style={{ width: "100%" }}
          >
            <option value="paid">paid</option>
            <option value="any">any</option>
            <option value="authorized">authorized</option>
            <option value="refunded">refunded</option>
            <option value="voided">voided</option>
            <option value="partially_paid">partially_paid</option>
            <option value="partially_refunded">partially_refunded</option>
            <option value="pending">pending</option>
          </select>
        </label>
        <label>
          Marka
          <select
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            style={{ width: "100%" }}
          >
            <option value={ALL}>Tümü</option>
            {vendors.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div style={{ display: "flex", alignItems: "end", gap: 8 }}>
          <button onClick={load} disabled={loading} style={{ padding: "8px 12px" }}>
            {loading ? "Yükleniyor..." : "Verileri Getir"}
          </button>

          {/* Stok sorgu panelini aç/kapat */}
          <button onClick={() => setShowLookup((s) => !s)} style={{ padding: "8px 12px" }}>
            {showLookup ? "Stok Sorgulamayı Kapat" : "Stok Sorgula"}
          </button>
        </div>
      </div>

      {/* KPI kartları */}
      <Kpis kpi={kpi} />

      {/* Stok arama paneli */}
      {showLookup && (
        <div
          style={{
            border: "1px solid #eee",
            borderRadius: 8,
            padding: 12,
            marginBottom: 16,
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookupStock();
            }}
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
                      <b>
                        {r.product_title} / {r.variant_title}
                      </b>
                      <ul style={{ margin: "6px 0 0 16px" }}>
                        {(r.locations || []).map((loc, j) => (
                          <li key={j}>
                            {loc.locationName}: {loc.qty}
                          </li>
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

      {/* Mevcut satış grafiğiniz (marka filtresi destekli) */}
      <OrdersChart orders={orders} brand={vendorFilter} />

      {/* Hızlı Tükenenler tablosu (marka filtresine saygılı) */}
      <div style={{ marginTop: 16 }}>
        <VelocityTable orders={orders} days={days} vendorFilter={vendorFilter} />
      </div>
    </main>
  );
}
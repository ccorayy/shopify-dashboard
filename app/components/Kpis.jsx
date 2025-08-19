"use client";

export default function Kpis({ kpi }) {
  if (!kpi) {
    return (
      <div style={{display:"grid",gridTemplateColumns:"repeat(2,1fr)",gap:12,margin:"12px 0"}}>
        <Card title="Sipariş Adedi" value="-" />
        <Card title="Adet Satış" value="-" />
      </div>
    );
  }

  // API'den gelen anahtar adlarını tek yerde topla
  const orderCount = Number(kpi.orderCount ?? kpi.ordersCount ?? 0);
  const itemsSold  = Number(kpi.itemsSold  ?? kpi.unitsSold  ?? 0);

  return (
    <div style={{display:"grid",gridTemplateColumns:"repeat(2,1fr)",gap:12,margin:"12px 0"}}>
      <Card title="Sipariş Adedi" value={orderCount.toLocaleString("tr-TR")} />
      <Card title="Adet Satış" value={itemsSold.toLocaleString("tr-TR")} />
    </div>
  );
}

function Card({ title, value }) {
  return (
    <div style={{border:"1px solid #eee",borderRadius:8,padding:14}}>
      <div style={{fontSize:12,opacity:0.7,marginBottom:4}}>{title}</div>
      <div style={{fontSize:22,fontWeight:600}}>{value}</div>
    </div>
  );
}

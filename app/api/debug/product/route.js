// app/api/debug/product/route.js
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Basit GraphQL yardımcı
async function shopifyGraphQL(query, variables = {}) {
  const shop = process.env.SHOP;
  const token = process.env.ADMIN_TOKEN;
  const apiVersion = process.env.API_VERSION || "2025-07";

  const res = await fetch(`https://${shop}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: {
      "X-Shopify-Access-Token": token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });

  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GraphQL hata: ${res.status} ${JSON.stringify(json.errors || json)}`);
  }
  return json.data;
}

// Varyantı barkod ile çekip ürün+metafield+stok bilgilerini getirir
const QUERY = /* GraphQL */ `
  query VariantByBarcode($q: String!) {
    productVariants(first: 10, query: $q) {
      edges {
        node {
          id
          title
          sku
          barcode
          inventoryPolicy
          price
          compareAtPrice
          selectedOptions { name value }

          # Varyant metafield'ları
          metafields(first: 250) {
            edges { node { id namespace key type value createdAt updatedAt } }
          }

          # Stok kalemleri ve "available/committed/on_hand" kırılımı
          inventoryItem {
            id
            tracked
            inventoryLevels(first: 250) {
              nodes {
                location { id name }
                quantities(names: ["available","committed","on_hand"]) { name quantity }
              }
            }
          }

          # Ürün bazındaki alanlar
          product {
            id
            title
            handle
            vendor
            status
            tags
            productType
            createdAt
            updatedAt
            publishedAt
            totalInventory

            options { id name values }

            images(first: 50) {
              nodes { id url altText }
            }

            collections(first: 20) {
              nodes { id title handle }
            }

            # Ürün metafield'ları
            metafields(first: 250) {
              edges { node { id namespace key type value createdAt updatedAt } }
            }

            # Kısaca diğer varyantlar
            variants(first: 50) {
              nodes { id title sku barcode }
            }
          }
        }
      }
    }
  }
`;

// Küçük yardımcı: metafield listesinde belirli namespace.key'i bul
function pickMetafield(edges = [], ns = "custom", key = "kampanya_seri") {
  if (!Array.isArray(edges)) return "";
  for (const e of edges) {
    const n = e?.node;
    if (!n) continue;
    if ((n.namespace || "").toLowerCase() === ns.toLowerCase() &&
        (n.key || "").toLowerCase() === key.toLowerCase()) {
      return n.value ?? "";
    }
  }
  return "";
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    // Varsayılan: 8058664173594
    const barcode = (searchParams.get("barcode") || "8058664173594").trim();
    if (!barcode) {
      return NextResponse.json({ error: "barcode parametresi gerekli" }, { status: 400 });
    }

    // Namespace'i .env ile özelleştirebilirsin (KAMPANYA_NS=custom gibi)
    const ns = (process.env.KAMPANYA_NS || "custom").trim() || "custom";
    const key = "kampanya_seri";

    // Shopify sorgu sözdizimi
    const q = `barcode:"${barcode}"`;

    const data = await shopifyGraphQL(QUERY, { q });
    const edges = data?.productVariants?.edges || [];
    if (!edges.length) {
      return NextResponse.json({ ok: true, barcode, found: false, message: "Bu barkodla varyant bulunamadı." });
    }

    // İlk eşleşmeyi al
    const node = edges[0].node;

    // Kampanya serisini hem varyant hem ürün metafield'larından dene
    const variantKampanya = pickMetafield(node?.metafields?.edges, ns, key);
    const productKampanya = pickMetafield(node?.product?.metafields?.edges, ns, key);
    const chosenKampanyaSeri = variantKampanya || productKampanya || "";

    // Stok özetini üret (available toplamı)
    let totalAvailable = 0;
    const byLocation = [];
    for (const lvl of node?.inventoryItem?.inventoryLevels?.nodes || []) {
      const qAvail = (lvl?.quantities || []).find((x) => x?.name === "available");
      const qty = qAvail ? Number(qAvail.quantity || 0) : 0;
      totalAvailable += qty;
      byLocation.push({
        locationId: lvl?.location?.id || "",
        locationName: lvl?.location?.name || "",
        available: qty,
      });
    }

    // Dönüş: hem ham veri, hem özet
    return NextResponse.json({
      ok: true,
      barcode,
      found: true,
      summary: {
        variantId: node.id,
        sku: node.sku,
        title: node.title,
        vendor: node?.product?.vendor || "",
        kampanya_seri: chosenKampanyaSeri,
        totalAvailable,
        stockByLocation: byLocation,
      },
      raw: node, // Shopify'ın döndürdüğü detayların tamamı
    });
  } catch (e) {
    console.error("debug/product error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

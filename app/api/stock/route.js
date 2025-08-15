import { NextResponse } from "next/server";
import { searchAvailableBySkuOrBarcode } from "../../../lib/shopify";

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q");
    if (!q) {
      return NextResponse.json({ error: "q parametresi gerekli (SKU veya barkod)" }, { status: 400 });
    }
    const results = await searchAvailableBySkuOrBarcode(q);
    return NextResponse.json({ results });
  } catch (e) {
    console.error("API /stock error:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
export const revalidate = 0;
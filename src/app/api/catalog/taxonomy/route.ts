import { NextResponse } from "next/server";
import { getCatalogTaxonomy } from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

export async function GET() {
  try {
    const data = await getCatalogTaxonomy();
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

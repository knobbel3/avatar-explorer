import { NextRequest, NextResponse } from "next/server";
import { getCatalogItemSummary } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  try {
    const { assetId } = await context.params;
    const rawType = req.nextUrl.searchParams.get("type");
    const itemType: "Asset" | "Bundle" = rawType === "Bundle" ? "Bundle" : "Asset";
    const data = await getCatalogItemSummary(parsePositiveId(assetId, "assetId"), itemType);
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

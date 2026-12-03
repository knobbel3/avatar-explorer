import { NextRequest, NextResponse } from "next/server";
import {
  getCatalogItemSummary,
  resolveRequestCookie,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ assetId: string }> }
) {
  try {
    const { assetId } = await context.params;
    const rawType = req.nextUrl.searchParams.get("type");
    const itemType: "Asset" | "Bundle" = rawType === "Bundle" ? "Bundle" : "Asset";
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );
    const data = await getCatalogItemSummary(parsePositiveId(assetId, "assetId"), itemType, cookie);
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

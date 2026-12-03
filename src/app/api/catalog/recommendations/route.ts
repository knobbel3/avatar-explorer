import { NextRequest, NextResponse } from "next/server";
import {
  getCatalogRecommendations,
  resolveRequestCookie,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveId } from "@/lib/route-helpers";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const id = parsePositiveId(sp.get("id") || "", "id");
    const rawType = sp.get("type");
    const itemType: "Asset" | "Bundle" = rawType === "Bundle" ? "Bundle" : "Asset";
    const rawAssetTypeId = sp.get("assetTypeId");
    const parsedAssetTypeId = rawAssetTypeId ? Number(rawAssetTypeId) : NaN;
    const assetTypeId =
      Number.isInteger(parsedAssetTypeId) && parsedAssetTypeId > 0
        ? parsedAssetTypeId
        : undefined;

    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const data = await getCatalogRecommendations(id, itemType, assetTypeId, cookie);
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

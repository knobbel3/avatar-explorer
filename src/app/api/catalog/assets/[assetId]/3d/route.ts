import { NextRequest, NextResponse } from "next/server";
import {
  getCatalogItem3DManifest,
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
    const sp = req.nextUrl.searchParams;
    const rawType = sp.get("type");
    const itemType: "Asset" | "Bundle" = rawType === "Bundle" ? "Bundle" : "Asset";
    const rawOutfitId = sp.get("outfitId");
    const parsedOutfitId = rawOutfitId ? Number(rawOutfitId) : NaN;
    const bundleOutfitId =
      Number.isInteger(parsedOutfitId) && parsedOutfitId > 0 ? parsedOutfitId : null;

    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const manifest = await getCatalogItem3DManifest(
      parsePositiveId(assetId, "assetId"),
      itemType,
      cookie,
      bundleOutfitId
    );
    return NextResponse.json(manifest);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

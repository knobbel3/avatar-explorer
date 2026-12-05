import { NextRequest, NextResponse } from "next/server";
import {
  getRobloxAssetBinary,
  parseRobloxAssetFormat,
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
    const id = parsePositiveId(assetId, "assetId");
    const assetFormat = parseRobloxAssetFormat(req.nextUrl.searchParams.get("format"));
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const result = await getRobloxAssetBinary(id, cookie, assetFormat);
    return new NextResponse(Buffer.from(result.bytes), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Cache-Control": "private, no-store",
        ...(result.assetTypeId !== null
          ? { "X-Roblox-Asset-Type": String(result.assetTypeId) }
          : {}),
      },
    });
  } catch (err) {
    const response = jsonErrorResponse(err);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

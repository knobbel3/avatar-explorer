import { NextRequest, NextResponse } from "next/server";
import { getRobloxOutfitSpec, resolveRequestCookie, SESSION_COOKIE_NAME } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ outfitId: string }> }
) {
  try {
    const { outfitId } = await context.params;
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );
    const data = await getRobloxOutfitSpec(parsePositiveId(outfitId, "outfitId"), cookie);
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

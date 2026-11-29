import { NextRequest, NextResponse } from "next/server";
import { getAvatar3D, resolveRequestCookie } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveUserId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;
    const cookie = resolveRequestCookie(req.headers.get("x-roblox-cookie"));
    const result = await getAvatar3D(parsePositiveUserId(userId), cookie);
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

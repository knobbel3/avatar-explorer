import { NextRequest, NextResponse } from "next/server";
import { getAvatarSpec, resolveRequestCookie, SESSION_COOKIE_NAME } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveUserId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );
    const data = await getAvatarSpec(parsePositiveUserId(userId), cookie);
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

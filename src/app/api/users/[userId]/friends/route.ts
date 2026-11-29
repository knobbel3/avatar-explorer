import { NextRequest, NextResponse } from "next/server";
import {
  getUserFriends,
  normalizeAvatarSize,
  resolveRequestCookie,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveUserId } from "@/lib/route-helpers";
import type { FriendsMode, ThumbnailType } from "@/lib/types";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;
    const sp = req.nextUrl.searchParams;
    const cursor = sp.get("cursor") || "";
    const limit = Number(sp.get("limit") || 50);
    const mode: FriendsMode = sp.get("mode") === "all" ? "all" : "paged";
    const size = normalizeAvatarSize(sp.get("size"), "420x420");
    const type: ThumbnailType = sp.get("type") === "AvatarHeadShot" ? "AvatarHeadShot" : "Avatar";
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const result = await getUserFriends({
      userId: parsePositiveUserId(userId),
      cookie,
      cursor,
      limit: Number.isFinite(limit) ? limit : 50,
      mode,
      size,
      type,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

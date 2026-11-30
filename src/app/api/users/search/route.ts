import { NextRequest, NextResponse } from "next/server";
import {
  normalizeAvatarSize,
  resolveRequestCookie,
  searchUsers,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams.get("q") || "";
    const size = normalizeAvatarSize(req.nextUrl.searchParams.get("size"), "420x420");
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );
    const result = await searchUsers(q, size, cookie);
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

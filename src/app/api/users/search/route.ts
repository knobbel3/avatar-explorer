import { NextRequest, NextResponse } from "next/server";
import { normalizeAvatarSize, searchUsers } from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

export async function GET(req: NextRequest) {
  try {
    const q = req.nextUrl.searchParams.get("q") || "";
    const size = normalizeAvatarSize(req.nextUrl.searchParams.get("size"), "420x420");
    const result = await searchUsers(q, size);
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

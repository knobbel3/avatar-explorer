import { NextRequest, NextResponse } from "next/server";
import { getUserSummary, normalizeAvatarSize } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveUserId } from "@/lib/route-helpers";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;
    const size = normalizeAvatarSize(req.nextUrl.searchParams.get("size"), "420x420");
    const result = await getUserSummary(parsePositiveUserId(userId), size);
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

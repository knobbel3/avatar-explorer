import { NextRequest, NextResponse } from "next/server";
import { getAvatarDetails } from "@/lib/roblox";
import { jsonErrorResponse, parsePositiveUserId } from "@/lib/route-helpers";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;
    const result = await getAvatarDetails(parsePositiveUserId(userId));
    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

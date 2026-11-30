import { NextRequest, NextResponse } from "next/server";
import { batchFetchThumbnails, normalizeAvatarSize } from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";
import type { ThumbnailType } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      userIds?: unknown;
      size?: string;
      type?: string;
      forceRefresh?: boolean;
    };
    const userIds = Array.isArray(body.userIds)
      ? body.userIds.map(Number).filter((id) => Number.isFinite(id) && id > 0).slice(0, 100)
      : [];
    const size = normalizeAvatarSize(body.size, "420x420");
    const type: ThumbnailType = body.type === "AvatarHeadShot" ? "AvatarHeadShot" : "Avatar";
    const forceRefresh = Boolean(body.forceRefresh);
    const thumbMap = await batchFetchThumbnails(userIds, { type, size, forceRefresh });
    return NextResponse.json({ data: [...thumbMap.values()] });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

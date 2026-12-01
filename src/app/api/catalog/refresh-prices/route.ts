import { NextRequest, NextResponse } from "next/server";
import {
  refreshCatalogPricesBatch,
  resolveRequestCookie,
  RobloxApiError,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      items?: Array<{ id?: number; itemType?: string }>;
    };
    if (!Array.isArray(body.items)) {
      throw new RobloxApiError("Missing 'items' array", 400);
    }

    const sanitized = body.items
      .filter((i) => i && Number.isInteger(i.id) && Number(i.id) > 0)
      .map((i) => ({
        id: Number(i.id),
        itemType: (i.itemType === "Bundle" ? "Bundle" : "Asset") as "Asset" | "Bundle",
      }));

    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );
    const updated = await refreshCatalogPricesBatch(sanitized, cookie);
    return NextResponse.json({ items: updated });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

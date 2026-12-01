import { NextRequest, NextResponse } from "next/server";
import {
  renderOutfitRecipe,
  resolveRequestCookie,
  RobloxApiError,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";
import type { OutfitRecipe } from "@/lib/types";

interface RenderOutfitRequestBody {
  recipe?: OutfitRecipe;
  mode?: "2d" | "3d";
  size?: "420x420" | "720x720";
  forceRefresh?: boolean;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as RenderOutfitRequestBody | null;
    if (!body?.recipe || typeof body.recipe !== "object" || !Array.isArray(body.recipe.items)) {
      throw new RobloxApiError("A valid outfit recipe is required", 400);
    }

    const mode: "2d" | "3d" = body.mode === "3d" ? "3d" : "2d";
    const size: "420x420" | "720x720" = body.size === "720x720" ? "720x720" : "420x420";
    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const result = await renderOutfitRecipe({
      recipe: body.recipe,
      mode,
      size,
      cookie,
      forceRefresh: Boolean(body.forceRefresh),
    });

    return NextResponse.json(result);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

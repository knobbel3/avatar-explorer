import { NextRequest, NextResponse } from "next/server";
import { searchCatalogItems } from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const rawCategory = sp.get("category");
    const rawSubcategory = sp.get("subcategory");
    const rawLimit = sp.get("limit");
    const rawQ = (sp.get("q") || "").trim().slice(0, 100);
    const cursor = (sp.get("cursor") || "").trim();

    const parsedCategory = rawCategory ? Number(rawCategory) : 1;
    const category =
      Number.isInteger(parsedCategory) && parsedCategory >= 0 ? parsedCategory : 1;

    const parsedSub = rawSubcategory ? Number(rawSubcategory) : 0;
    const subcategory =
      Number.isInteger(parsedSub) && parsedSub > 0 ? parsedSub : undefined;

    const parsedLimit = rawLimit ? Number(rawLimit) : 30;
    const limit: 10 | 28 | 30 = parsedLimit === 10 || parsedLimit === 28 ? parsedLimit : 30;

    const data = await searchCatalogItems({
      keyword: rawQ,
      category,
      subcategory,
      cursor,
      limit,
    });
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

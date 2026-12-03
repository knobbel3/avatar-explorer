import { NextRequest, NextResponse } from "next/server";
import {
  resolveRequestCookie,
  searchCatalogItems,
  SESSION_COOKIE_NAME,
} from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";

function parseIdList(sp: URLSearchParams, key: string): number[] {
  const out: number[] = [];
  for (const raw of sp.getAll(key)) {
    for (const part of raw.split(",")) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && n > 0) out.push(n);
    }
  }
  return [...new Set(out)];
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const taxonomy = (sp.get("taxonomy") || "").trim() || undefined;
    const assetTypeIds = parseIdList(sp, "assetTypeIds");
    const bundleTypeIds = parseIdList(sp, "bundleTypeIds");
    const keyword = (sp.get("q") || "").trim().slice(0, 100);
    const cursor = (sp.get("cursor") || "").trim();

    const parsedLimit = Number(sp.get("limit") || 60);
    const limit: 10 | 28 | 30 | 60 =
      parsedLimit === 10 || parsedLimit === 28 || parsedLimit === 30 ? parsedLimit : 60;

    const rawSortType = sp.get("sortType");
    const parsedSortType = rawSortType !== null && rawSortType !== "" ? Number(rawSortType) : NaN;
    const sortType = Number.isInteger(parsedSortType) ? parsedSortType : undefined;

    const rawSortAgg = sp.get("sortAggregation");
    const parsedSortAgg = rawSortAgg !== null && rawSortAgg !== "" ? Number(rawSortAgg) : NaN;
    const sortAggregation = Number.isInteger(parsedSortAgg) ? parsedSortAgg : undefined;

    const rawMinPrice = sp.get("minPrice");
    const parsedMinPrice = rawMinPrice !== null && rawMinPrice !== "" ? Number(rawMinPrice) : NaN;
    const minPrice =
      Number.isFinite(parsedMinPrice) && parsedMinPrice >= 0
        ? Math.trunc(parsedMinPrice)
        : undefined;

    const rawMaxPrice = sp.get("maxPrice");
    const parsedMaxPrice = rawMaxPrice !== null && rawMaxPrice !== "" ? Number(rawMaxPrice) : NaN;
    const maxPrice =
      Number.isFinite(parsedMaxPrice) && parsedMaxPrice >= 0
        ? Math.trunc(parsedMaxPrice)
        : undefined;

    const rawSales = sp.get("salesTypeFilter");
    const salesTypeFilter = rawSales === "2" ? 2 : undefined;
    const includeNotForSale = sp.get("includeNotForSale") === "true";

    const creatorName = (sp.get("creatorName") || "").trim().slice(0, 80) || undefined;
    const rawCreatorType = (sp.get("creatorType") || "").trim();
    const creatorType =
      rawCreatorType === "Group" ? "Group" : rawCreatorType === "User" ? "User" : undefined;

    const cookie = resolveRequestCookie(
      req.cookies.get(SESSION_COOKIE_NAME)?.value,
      req.headers.get("x-roblox-cookie")
    );

    const data = await searchCatalogItems({
      taxonomy,
      assetTypeIds,
      bundleTypeIds,
      keyword,
      sortType,
      sortAggregation,
      minPrice,
      maxPrice,
      salesTypeFilter,
      includeNotForSale,
      creatorName,
      creatorType,
      cursor,
      limit,
      cookie,
    });
    return NextResponse.json(data);
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

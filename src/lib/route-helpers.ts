import { NextResponse } from "next/server";
import { RobloxApiError } from "./roblox";

export function jsonErrorResponse(err: unknown): NextResponse {
  if (err instanceof RobloxApiError) {
    return NextResponse.json(
      { error: err.message, ...(err.code ? { code: err.code } : {}) },
      { status: err.status }
    );
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json({ error: message }, { status: 500 });
}

export function parsePositiveUserId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new RobloxApiError("Invalid userId", 400);
  }
  return id;
}

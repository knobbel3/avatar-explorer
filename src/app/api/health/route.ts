import { NextResponse } from "next/server";
import { getEnvCookie } from "@/lib/roblox";

export async function GET() {
  return NextResponse.json({
    ok: true,
    hasEnvCookie: Boolean(getEnvCookie()),
  });
}

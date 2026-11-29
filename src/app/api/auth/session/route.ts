import { NextRequest, NextResponse } from "next/server";
import {
  cleanRobloxCookie,
  getEnvCookie,
  SESSION_COOKIE_NAME,
  verifyRobloxSession,
} from "@/lib/roblox";
import { jsonErrorResponse } from "@/lib/route-helpers";
import type { AuthSessionResponse } from "@/lib/types";

const THIRTY_DAYS_SECONDS = 60 * 60 * 24 * 30;

async function resolveCurrentSession(cookieFromReq?: string): Promise<AuthSessionResponse> {
  const cookieToken = cleanRobloxCookie(cookieFromReq);
  const envToken = getEnvCookie();
  const hasEnvCookie = Boolean(envToken);

  if (cookieToken) {
    const user = await verifyRobloxSession(cookieToken);
    if (user) {
      return { status: "authenticated", source: "cookie", user, hasEnvCookie };
    }
    return {
      status: "invalid",
      source: "cookie",
      user: null,
      hasEnvCookie,
      error: "Saved Roblox cookie is invalid or expired.",
    };
  }

  if (envToken) {
    const user = await verifyRobloxSession(envToken);
    if (user) {
      return { status: "authenticated", source: "env", user, hasEnvCookie };
    }
    return {
      status: "invalid",
      source: "env",
      user: null,
      hasEnvCookie,
      error: "ROBLOSECURITY environment variable is invalid or expired.",
    };
  }

  return { status: "none", source: null, user: null, hasEnvCookie: false };
}

export async function GET(req: NextRequest) {
  try {
    const rawCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await resolveCurrentSession(rawCookie);
    return NextResponse.json(session, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      cookie?: unknown;
      sessionOnly?: unknown;
    };
    const raw = typeof body.cookie === "string" ? body.cookie : "";
    const sessionOnly = Boolean(body.sessionOnly);
    const cleaned = cleanRobloxCookie(raw);

    if (!cleaned) {
      return NextResponse.json({ error: "Please paste a .ROBLOSECURITY cookie." }, { status: 400 });
    }

    const user = await verifyRobloxSession(cleaned);
    if (!user) {
      return NextResponse.json(
        { error: "Roblox rejected this cookie. Make sure it's valid and not expired." },
        { status: 401 }
      );
    }

    const payload: AuthSessionResponse = {
      status: "authenticated",
      source: "cookie",
      user,
      hasEnvCookie: Boolean(getEnvCookie()),
    };

    const res = NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });

    res.cookies.set(SESSION_COOKIE_NAME, cleaned, {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      ...(sessionOnly ? {} : { maxAge: THIRTY_DAYS_SECONDS }),
    });

    return res;
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const nextSession = await resolveCurrentSession(undefined);
    const res = NextResponse.json(nextSession, {
      headers: { "Cache-Control": "no-store" },
    });
    res.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

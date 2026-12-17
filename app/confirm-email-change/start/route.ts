import { NextResponse } from "next/server";
import { EMAIL_CHANGE_COOKIE, EMAIL_CHANGE_COOKIE_PATH, EMAIL_CHANGE_COOKIE_SECONDS } from "@/lib/auth/email-change-cookie";
import { isEmailChangeTokenShape } from "@/services/account-email.service";
import { externalUrl } from "@/lib/external-origin";

/** The emailed link lands here. Nothing is changed by opening it (so a mail
 * scanner that follows links confirms nothing): the token moves into a
 * cookie and the browser goes on to the confirmation page, where the change
 * needs a button press. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const response = NextResponse.redirect(externalUrl(EMAIL_CHANGE_COOKIE_PATH, request), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  if (isEmailChangeTokenShape(token))
    response.cookies.set(EMAIL_CHANGE_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: EMAIL_CHANGE_COOKIE_PATH,
      maxAge: EMAIL_CHANGE_COOKIE_SECONDS,
    });
  return response;
}

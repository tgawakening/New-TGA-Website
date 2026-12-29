import { NextResponse } from "next/server";
import { attachSessionCookie } from "@/lib/auth/session";
import { safeNextPath, type LoginErrorCode } from "@/lib/auth/login-next";
import { DATABASE_UNAVAILABLE_MESSAGE, isDatabaseUnavailable } from "@/lib/db-errors";
import { isAllowedRequestOrigin } from "@/lib/request-origin";
import { loginSchema } from "@/lib/validations/registration";
import { loginWithEmailPassword } from "@/services/auth.service";

/* The sign-in form posts here itself when it is submitted before the page's
 * JavaScript is ready (common on the first, uncached open of the installed iOS
 * app). The cookie is set on the redirect response, so it is stored before the
 * dashboard is requested. The Location is a path, so the browser stays on the
 * host (www or apex) that holds the cookie. */
function seeOther(path: string) {
  return new NextResponse(null, { status: 303, headers: { Location: path, "Cache-Control": "private, no-store" } });
}

async function formLogin(request: Request) {
  let next: string | null = null;
  const failed = (code: LoginErrorCode) => {
    const params = new URLSearchParams({ error: code });
    if (next) params.set("next", next);
    return seeOther(`/login?${params}`);
  };
  // Unlike JSON, any site can submit a form here: only accept our own page's.
  if (!isAllowedRequestOrigin(request)) return failed("failed");
  try {
    const form = await request.formData();
    if (form.get("next")) next = safeNextPath(form.get("next"));
    const parsed = loginSchema.safeParse({ email: form.get("email"), password: form.get("password") });
    if (!parsed.success) return failed("credentials");
    const user = await loginWithEmailPassword(parsed.data);
    const response = seeOther(next ?? safeNextPath(null));
    await attachSessionCookie(response, user.id);
    return response;
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      console.error("[login] database unavailable", error);
      return failed("unavailable");
    }
    if (error instanceof Error && error.constructor === Error) return failed("credentials");
    console.error("[login] unexpected error", error);
    return failed("failed");
  }
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return formLogin(request);
  }
  try {
    const json = await request.json();
    const parsed = loginSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid login payload.",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const user = await loginWithEmailPassword(parsed.data);
    const response = NextResponse.json({
      message: "Logged in successfully.",
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
      },
      next: "/dashboard",
    });
    await attachSessionCookie(response, user.id);
    return response;
  } catch (error) {
    // Database down or unreachable: a friendly 503, never the Prisma message.
    if (isDatabaseUnavailable(error)) {
      console.error("[login] database unavailable", error);
      return NextResponse.json({ error: DATABASE_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    // Only our own thrown messages (wrong password, inactive account) reach the user.
    if (error instanceof Error && !(error.constructor.name.startsWith("PrismaClient"))) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error("[login] unexpected error", error);
    return NextResponse.json({ error: "Something went wrong while signing you in. Please try again." }, { status: 500 });
  }
}

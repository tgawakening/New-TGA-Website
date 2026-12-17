import { createHash, randomBytes } from "crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clearAdminSessionCookie } from "@/lib/auth/admin-session";

const SESSION_COOKIE_NAME = "ga_session";
/* Session lifetimes (ga_session; the env admin's ga_admin_session is separate
 * and unchanged at 12 hours, see admin-session.ts):
 *   - Students: 30 days, renewed on use (renewStudentSession), so the
 *     installed app stays signed in across opens and a student only signs in
 *     again after 30 days without opening it.
 *   - Everyone else (Sīrah team, delegated Admins, any non-STUDENT role):
 *     unchanged. 14 days from a /login sign-in, 12 hours from /admin login,
 *     never renewed. */
const SESSION_DAYS = 14;
const STUDENT_SESSION_DAYS = 30;
/** A student session is extended at most once a day, not on every request. */
const RENEW_AFTER_HOURS = 24;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function getExpiryDate(hours = SESSION_DAYS * 24): Date {
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + hours);
  return expiresAt;
}

function getCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    expires,
    path: "/",
  };
}

export async function createSession(userId: string, hours?: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = getExpiryDate(hours);

  await prisma.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
  });

  return token;
}

/** A plain student account: STUDENT role and no Admin grant. Staff and
 * delegated Admins never get the longer, renewing student session. */
// ADMIN_FULL_GRANT in admin-actor.ts (not imported: that module imports this one).
const ADMIN_FULL_GRANT = "ADMIN_FULL";

async function isStudentAccount(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
  if (!user || user.role !== "STUDENT" || user.status !== "ACTIVE") return false;
  const grant = await prisma.roleGrant.findFirst({ where: { userId, role: ADMIN_FULL_GRANT, revokedAt: null }, select: { id: true } });
  return !grant;
}

/** Sign a user in. Without an explicit `hours`, students get the 30-day
 * session and everyone else the 14-day one (unchanged). */
export async function attachSessionCookie(response: NextResponse, userId: string, requestedHours?: number) {
  const hours = requestedHours ?? ((await isStudentAccount(userId)) ? STUDENT_SESSION_DAYS * 24 : SESSION_DAYS * 24);
  const token = await createSession(userId, hours);
  // A browser holds one identity at a time: signing a student in must never
  // leave an earlier super-admin session (ga_admin_session) active alongside it.
  clearAdminSessionCookie(response);
  response.cookies.set(SESSION_COOKIE_NAME, token, getCookieOptions(getExpiryDate(hours)));
}

/** Sign a user in from a server action, where there is no NextResponse: the
 * same session lifetime and cookie as attachSessionCookie. Used after a
 * confirmed change of sign-in email, which ends every session first. */
export async function attachSessionCookieInAction(userId: string) {
  const hours = (await isStudentAccount(userId)) ? STUDENT_SESSION_DAYS * 24 : SESSION_DAYS * 24;
  const token = await createSession(userId, hours);
  (await cookies()).set(SESSION_COOKIE_NAME, token, getCookieOptions(getExpiryDate(hours)));
}

/** Lightweight, database-backed identity for scoped staff access. */
export async function getSessionIdentity(request?: Request) {
  const token = request
    ? request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE_NAME}=`))?.slice(SESSION_COOKIE_NAME.length + 1)
    : (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { expiresAt: true, user: { select: { id: true, fullName: true, email: true, role: true, status: true } } },
  });
  return session && session.expiresAt > new Date() && session.user.status === "ACTIVE" ? session.user : null;
}

/** Extend a signed-in student's session to 30 days from now (cookie and
 * database row together), at most once a day. Called when the app is opened.
 * Does nothing for a missing or expired session, and nothing for staff or
 * Admins: their sessions keep their original, shorter expiry. Returns true
 * when the session was extended. */
export async function renewStudentSession(response: NextResponse): Promise<boolean> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return false;
  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({ where: { tokenHash }, select: { id: true, userId: true, expiresAt: true } });
  const now = new Date();
  if (!session || session.expiresAt <= now) return false;
  if (!(await isStudentAccount(session.userId))) return false;

  const full = STUDENT_SESSION_DAYS * 24 * 60 * 60 * 1000;
  const sinceRenewal = full - (session.expiresAt.getTime() - now.getTime());
  if (sinceRenewal < RENEW_AFTER_HOURS * 60 * 60 * 1000) return false;

  const expiresAt = getExpiryDate(STUDENT_SESSION_DAYS * 24);
  await prisma.session.update({ where: { id: session.id }, data: { expiresAt } });
  response.cookies.set(SESSION_COOKIE_NAME, token, getCookieOptions(expiresAt));
  return true;
}

export async function clearSessionCookie(response: NextResponse) {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    await prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
  }
  response.cookies.set(SESSION_COOKIE_NAME, "", { path: "/", maxAge: 0 });
  // Signing out ends any super-admin session in this browser too.
  clearAdminSessionCookie(response);
}

export async function getCurrentUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const tokenHash = hashToken(token);
  const now = new Date();
  const session = await prisma.session.findFirst({
    where: {
      tokenHash,
      expiresAt: { gt: now },
    },
    include: {
      user: {
        include: {
          enrollments: {
            include: {
              course: true,
            },
          },
          registrations: {
            include: {
              payment: true,
              course: true,
            },
            orderBy: {
              createdAt: "desc",
            },
          },
          subscriptions: {
            orderBy: {
              createdAt: "desc",
            },
          },
          studentProfile: true,
        },
      },
    },
  });

  if (!session) return null;
  return session.user;
}

"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { attachSessionCookieInAction, getSessionIdentity } from "@/lib/auth/session";
import { EMAIL_CHANGE_COOKIE, EMAIL_CHANGE_COOKIE_PATH } from "@/lib/auth/email-change-cookie";
import { confirmEmailChange } from "@/services/account-email.service";

/** Confirm the change from the link's cookie. Every session of the account
 * ends; if this browser was already signed in to that same account it gets a
 * fresh session on the new email, otherwise the person signs in again. */
export async function confirmEmailChangeAction() {
  const store = await cookies();
  const token = store.get(EMAIL_CHANGE_COOKIE)?.value;
  const before = await getSessionIdentity();
  const result = await confirmEmailChange(token);
  store.delete({ name: EMAIL_CHANGE_COOKIE, path: EMAIL_CHANGE_COOKIE_PATH });
  if (!result.ok) redirect(`${EMAIL_CHANGE_COOKIE_PATH}?error=${result.reason}`);
  if (before?.id === result.userId) {
    await attachSessionCookieInAction(result.userId);
    redirect("/account/profile?email=changed");
  }
  redirect("/login?email-changed=1");
}

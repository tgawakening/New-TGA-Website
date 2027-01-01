import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { paymentPagePath } from "@/lib/sirah/payment-link";
import { paymentLinkDestination } from "@/services/sirah-payment-link.service";

export const metadata: Metadata = { title: "Your payment page", robots: { index: false, follow: false } };

/** A student's stable payment link (sent by staff on WhatsApp). Signs them in
 * if needed, then opens the page where they pay now. */
export default async function PaymentLinkPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const user = await getCurrentUser();
  if (!user || user.status !== "ACTIVE") redirect(`/login?next=${encodeURIComponent(paymentPagePath(orderId))}`);
  const destination = await paymentLinkDestination(orderId, user.id);
  if (destination) redirect(destination);
  return (
    <main style={{ maxWidth: "40rem", margin: "5rem auto", padding: "0 1.5rem" }}>
      <h1>This payment link is for another account</h1>
      <p>You are signed in as {user.email}. Sign out, then open the link again and sign in with the account you registered for the course.</p>
      <p><a href="/dashboard">Go to your account</a></p>
    </main>
  );
}

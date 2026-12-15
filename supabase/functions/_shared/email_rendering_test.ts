import {
  generateClaimNotificationEmail,
  generateReceiptProcessingEmail,
  generateTeamCollaborationEmail,
} from "../send-email/templates.ts";
import { generatePaymentConfirmationEmail } from "../send-email/billing-templates.ts";

const marker = "A&B <sample>";
const actionUrl = "https://example.org/view";
const receipt = {
  actionUrl,
  recipientName: "Recipient",
  receiptId: "123",
  merchant: marker,
  teamName: "Team",
};

function checkRendering({ html, text }: { html: string; text: string }) {
  if (
    html.includes(marker) || html.includes("&amp;amp;") ||
    !html.includes("A&amp;B &lt;sample&gt;")
  ) {
    throw new Error("HTML must escape input exactly once");
  }
  if (!text.includes(marker) || text.includes("&amp;")) {
    throw new Error("Plain text must preserve the original input");
  }
}

for (const language of ["en", "ms"] as const) {
  Deno.test(`receipt details and status message in ${language}`, () => {
    checkRendering(generateReceiptProcessingEmail({
      ...receipt,
      language,
      status: "completed",
      total: 10,
    }));
  });
}

Deno.test("claim details", () => {
  checkRendering(generateClaimNotificationEmail({
    actionUrl,
    teamName: "Team",
    claimTitle: marker,
    claimantName: marker,
    rejectionReason: marker,
    claimAmount: 10,
    currency: "MYR",
    status: "rejected",
  }));
});

Deno.test("team activity and comment details", () => {
  checkRendering(generateTeamCollaborationEmail({
    ...receipt,
    action: "commented",
    actorName: marker,
    comment: marker,
    reason: marker,
    message: marker,
  }));
});

Deno.test("payment confirmation brand", () => {
  checkRendering(generatePaymentConfirmationEmail({
    recipientName: "Recipient",
    recipientEmail: "recipient@example.org",
    subscriptionTier: "pro",
    amount: 10,
    currency: "MYR",
    billingInterval: "monthly",
    billingPeriodStart: "2026-01-01",
    billingPeriodEnd: "2026-02-01",
    nextBillingDate: "2026-02-01",
    paymentMethodBrand: marker,
    paymentMethodLast4: "1234",
    manageSubscriptionUrl: actionUrl,
  }));
});

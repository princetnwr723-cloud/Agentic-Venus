"use client";
// Whop's embedded checkout, mounted inside AgenticVenus so the buyer never leaves
// the app. The checkout configuration (created server-side) already carries the
// signed metadata binding this purchase to the signed-in account; onComplete is
// only a UI signal — the plan itself switches on from the signed Whop webhook.
import { WhopElements, Checkout, CheckoutElement } from "@whop/elements-react";
import { loadWhop } from "@whop/elements";

export type WhopEmbedProps = {
  checkoutConfiguration: string;
  metadata: Record<string, string>;
  returnUrl: string;
  environment: "sandbox" | "production";
  buyerEmail?: string;
  onComplete: () => void;
  onLoadError: () => void;
};

export default function WhopCheckoutEmbed(p: WhopEmbedProps) {
  return (
    <WhopElements
      elements={loadWhop()}
      environment={p.environment}
      locale="en"
      onLoadError={() => p.onLoadError()}
    >
      <Checkout
        checkoutConfiguration={p.checkoutConfiguration}
        metadata={p.metadata}
        returnUrl={p.returnUrl}
        onComplete={() => p.onComplete()}
      >
        <CheckoutElement buyerEmail={p.buyerEmail ?? ""} />
      </Checkout>
    </WhopElements>
  );
}

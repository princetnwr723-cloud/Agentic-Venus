"use client";
// Whop's embedded checkout, mounted inside AgenticVenus so the buyer never leaves
// the app. The checkout configuration (created server-side) already carries the
// signed metadata binding this purchase to the signed-in account; onComplete is
// only a UI signal — the plan itself switches on from the signed Whop webhook.
//
// Theming: the SDK takes an `appearance` (theme light/dark + accent/gray
// palettes) on <WhopElements>, applied before the element's first paint. We pass
// the site's current theme so the embed (price, product name, promo-code link,
// terms) is readable and looks native on both the dark and light page. Without
// this the embed defaults to light text styling on our dark background.
import { WhopElements, Checkout, CheckoutElement } from "@whop/elements-react";
import { loadWhop } from "@whop/elements";
import { useTheme } from "@/lib/theme";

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
  const [theme] = useTheme();
  return (
    <WhopElements
      elements={loadWhop()}
      environment={p.environment}
      locale="en"
      appearance={{ theme: { appearance: theme, accentColor: "violet", grayColor: "slate" } }}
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

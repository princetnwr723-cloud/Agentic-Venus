// Loading screen: a plush buddy that blinks, bobs and swaps for the next one. No name, no text.
// Used by every route transition and by the dashboard while auth resolves (app/dashboard/page.tsx).
import BuddyLoader from "@/components/BuddyLoader";

export default function Loading() {
  return <BuddyLoader />;
}

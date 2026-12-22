// Loading screen: our plush square buddy that blinks, looks around and hops. No name, no text.
// Used by every route transition and by the dashboard while auth resolves (app/dashboard/page.tsx).
import BuddyLoader from "@/components/BuddyLoader";

export default function Loading() {
  return <BuddyLoader />;
}

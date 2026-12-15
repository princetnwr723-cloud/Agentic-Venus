import type { Metadata } from "next";
import ListingPage from "@/components/marketplace/ListingPage";

export const metadata: Metadata = { title: "Marketplace — AgenticVenus" };

export default function Page({ params }: { params: { id: string } }) {
  return <ListingPage id={decodeURIComponent(params.id)} />;
}

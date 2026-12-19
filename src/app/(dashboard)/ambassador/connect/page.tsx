import type { Metadata } from "next";
import { ConnectPage } from "@/components/connect/ConnectPage";

export const metadata: Metadata = { title: "Chats" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <ConnectPage />;
}

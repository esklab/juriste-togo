import type { Metadata } from "next";
import { AccountPanel } from "@/components/AccountPanel";

export const metadata: Metadata = {
  title: "Mon compte — Baolex",
  description: "Gérez votre profil, votre plan actif, vos quotas et vos données Baolex.",
};

export default function ComptePage() {
  return <AccountPanel />;
}

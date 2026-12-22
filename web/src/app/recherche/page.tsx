import type { Metadata } from "next";
import { DirectCorpusSearch } from "@/components/DirectCorpusSearch";

export const metadata: Metadata = {
  title: "Recherche dans les textes — Baolex",
  description:
    "Recherche directe par mot-clé et numéro d'article dans les Actes uniformes OHADA et le droit togolais, sans IA.",
};

export default function SearchPage() {
  return <DirectCorpusSearch />;
}

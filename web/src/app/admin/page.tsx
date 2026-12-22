import type { Metadata } from "next";
import { AdminCorpusStudio } from "@/components/AdminCorpusStudio";

export const metadata: Metadata = {
  title: "Administration du Corpus — Juriste Togo IA",
  description:
    "Espace réservé aux administrateurs pour importer, découper par article et indexer les textes juridiques togolais et communautaires.",
};

export default function AdminPage() {
  return <AdminCorpusStudio />;
}

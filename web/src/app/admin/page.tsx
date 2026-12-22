import type { Metadata } from "next";
import { AdminCorpusStudio } from "@/components/AdminCorpusStudio";

export const metadata: Metadata = {
  title: "Baolex Admin — Registre des sources & Corpus",
  description:
    "Administration Baolex réservée aux fondateurs : registre des sources obligatoire (F15), import contrôlé, mode link_only (F14) et modules activables (F17).",
};

export default function AdminPage() {
  return <AdminCorpusStudio />;
}

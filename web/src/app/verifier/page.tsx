import type { Metadata } from "next";
import { DocumentVerifier } from "@/components/DocumentVerifier";

export const metadata: Metadata = {
  title: "Vérifier un document — Baolex (F16)",
  description:
    "Vérification éphémère de contrats de travail, lettres de licenciement et statuts de société OHADA avec articles cités.",
};

export default function VerifierPage() {
  return <DocumentVerifier />;
}

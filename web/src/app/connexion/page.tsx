import type { Metadata } from "next";
import { AuthCard } from "@/components/AuthCard";

export const metadata: Metadata = {
  title: "Connexion & Inscription — Baolex",
  description:
    "Connectez-vous ou créez un compte gratuit Baolex pour sauvegarder vos recherches juridiques OHADA et Togo.",
};

export default function ConnexionPage() {
  return <AuthCard />;
}

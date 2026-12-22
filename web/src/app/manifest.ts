import type { MetadataRoute } from "next";

/**
 * Manifeste PWA Baolex (Section 6) : rend l'application installable sur téléphone Android/iOS.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Baolex — IA Juridique OHADA & Droit Togolais",
    short_name: "Baolex",
    description:
      "Assistant de recherche juridique sourcé exclusivement en droit OHADA et droit togolais.",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#065f46",
    lang: "fr",
    categories: ["business", "education", "productivity"],
  };
}

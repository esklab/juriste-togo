import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Baolex — IA Juridique OHADA & Droit Togolais",
  description:
    "Plateforme d'aide à la recherche juridique sourcée exclusivement en droit OHADA et droit togolais, avec registre des sources et citations exactes.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}

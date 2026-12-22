import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Assistant Juridique IA — Droit Togolais & Communautaire",
  description:
    "Assistant juridique RAG sourcé exclusivement en droit togolais, OHADA, UEMOA et CEDEAO.",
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

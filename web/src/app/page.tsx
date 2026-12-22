import { LegalChatApp } from "@/components/LegalChatApp";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const params = await searchParams;
  return <LegalChatApp initialQuery={params.q} />;
}

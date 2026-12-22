import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

const VALID_JURISDICTIONS = new Set(["TOGO", "OHADA", "UEMOA", "CEDEAO"]);
const VALID_DOMAINS = new Set(["affaires", "travail", "autre"]);
const VALID_MODULES = new Set(["legislation", "jurisprudence"]);

/**
 * GET /api/search?q=...&article=...&domain=...&jurisdiction=... (F6)
 * Recherche directe dans les textes officiels du corpus, 100 % indépendante de l'IA.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim() || null;
  const article = searchParams.get("article")?.trim() || null;
  const documentId = searchParams.get("documentId")?.trim() || null;
  const limit = Math.min(Math.max(Number(searchParams.get("limit") || 25), 1), 50);
  const offset = Math.max(Number(searchParams.get("offset") || 0), 0);

  const jurisdictions = (searchParams.get("jurisdiction") ?? "")
    .split(",")
    .map((v) => v.trim().toUpperCase())
    .filter((v) => VALID_JURISDICTIONS.has(v));

  const domains = (searchParams.get("domain") ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => VALID_DOMAINS.has(v));

  const modules = (searchParams.get("module") ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => VALID_MODULES.has(v));

  try {
    const supabase = getSupabaseServerClient();
    const { data, error } = await supabase.rpc("search_legal_passages", {
      query_text: q,
      filter_article_number: article,
      filter_jurisdictions: jurisdictions.length > 0 ? jurisdictions : null,
      filter_domains: domains.length > 0 ? domains : null,
      filter_modules: modules.length > 0 ? modules : null,
      filter_document_id: documentId,
      include_test_fixtures: false,
      result_limit: limit,
      result_offset: offset,
    });

    if (error) {
      return NextResponse.json(
        { error: `Erreur de recherche dans le corpus : ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      query: q,
      article,
      count: (data ?? []).length,
      passages: data ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Erreur interne lors de la recherche directe.",
      },
      { status: 500 }
    );
  }
}

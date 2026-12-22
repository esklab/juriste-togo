import { NextResponse } from "next/server";
import { getGeminiConfig } from "@/lib/gemini";
import { getSupabaseServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * Endpoint de diagnostic (GET /api/health) :
 * Vérifie la connexion à Supabase et le nombre d'articles indexés dans `public.legal_articles`.
 */
export async function GET() {
  const { chatModel, embeddingModel, embeddingDim } = getGeminiConfig();
  const hasGeminiKey = Boolean(
    process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY.startsWith("votre_")
  );

  try {
    const supabase = getSupabaseServerClient();
    const { count, error } = await supabase
      .from("legal_articles")
      .select("*", { count: "exact", head: true });

    if (error) {
      return NextResponse.json(
        {
          status: "degraded",
          supabaseConnected: false,
          hasGeminiKey,
          error: error.message,
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      status: hasGeminiKey ? "ok" : "missing_gemini_key",
      supabaseConnected: true,
      hasGeminiKey,
      indexedArticles: count ?? 0,
      models: { chatModel, embeddingModel, embeddingDim },
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        supabaseConnected: false,
        hasGeminiKey,
        error: err instanceof Error ? err.message : "Erreur de connexion Supabase",
      },
      { status: 503 }
    );
  }
}

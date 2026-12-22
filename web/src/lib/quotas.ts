import crypto from "crypto";
import type { AuthenticatedUser } from "./auth-user";
import { getSupabaseAdminClient, getSupabaseServerClient } from "./supabase";

export type QuotaActionType = "chat" | "doc_check";

export interface QuotaStatus {
  allowed: boolean;
  isVisitor: boolean;
  planCode: string;
  planName: string;
  usedToday: number;
  dailyLimit: number;
  remaining: number;
  docChecksUsedToday: number;
  docChecksDailyLimit: number;
  canExportPdf: boolean;
  reason?: string;
}

const VISITOR_DAILY_CHAT_LIMIT = 3;
const VISITOR_DAILY_DOC_LIMIT = 1;

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Calcule une empreinte SHA-256 anonymisée pour l'essai visiteur sans stocker d'IP en clair.
 */
export function computeVisitorHash(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || "local";
  const ua = request.headers.get("user-agent") ?? "unknown";
  const salt = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "baolex";
  return crypto
    .createHash("sha256")
    .update(`${ip}|${ua}|${salt}`)
    .digest("hex");
}

/**
 * Lit le plan actif en base (Section 15 : jamais codé en dur) et vérifie le quota du jour (F8).
 */
export async function checkUserQuota(
  request: Request,
  user: AuthenticatedUser | null,
  actionType: QuotaActionType = "chat"
): Promise<QuotaStatus> {
  const today = getTodayUtcDate();

  // 1. Cas visiteur non connecté (essai limité)
  if (!user) {
    let usedChat = 0;
    let usedDoc = 0;
    try {
      const adminDb = getSupabaseAdminClient();
      const visitorHash = computeVisitorHash(request);
      const { data } = await adminDb
        .from("visitor_daily_usage")
        .select("request_count, doc_check_count")
        .eq("visitor_hash", visitorHash)
        .eq("usage_date", today)
        .maybeSingle();

      usedChat = Number(data?.request_count ?? 0);
      usedDoc = Number(data?.doc_check_count ?? 0);
    } catch {
      // Si service_role n'est pas configuré localement, on autorise l'essai
    }

    const allowed =
      actionType === "chat"
        ? usedChat < VISITOR_DAILY_CHAT_LIMIT
        : usedDoc < VISITOR_DAILY_DOC_LIMIT;

    return {
      allowed,
      isVisitor: true,
      planCode: "visitor",
      planName: "Essai visiteur",
      usedToday: usedChat,
      dailyLimit: VISITOR_DAILY_CHAT_LIMIT,
      remaining: Math.max(0, VISITOR_DAILY_CHAT_LIMIT - usedChat),
      docChecksUsedToday: usedDoc,
      docChecksDailyLimit: VISITOR_DAILY_DOC_LIMIT,
      canExportPdf: false,
      reason: allowed
        ? undefined
        : "Vous avez atteint la limite de l'essai gratuit sans compte (3 questions/jour). Créez un compte gratuit pour obtenir 5 questions par jour et sauvegarder votre historique.",
    };
  }

  // 2. Utilisateur authentifié : lecture du plan actif en base (`subscriptions` + `plans`)
  let planCode = "free";
  let planName = "Gratuit";
  let dailyChatLimit = 5;
  let dailyDocLimit = 1;
  let canExportPdf = false;
  let usedChat = 0;
  let usedDoc = 0;

  try {
    const publicDb = getSupabaseServerClient();
    const adminDb = getSupabaseAdminClient();

    // Recherche d'un abonnement payant actif non expiré
    const { data: sub } = await adminDb
      .from("subscriptions")
      .select("plan_code, expires_at")
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (
      sub?.plan_code &&
      (!sub.expires_at || new Date(sub.expires_at).getTime() > Date.now())
    ) {
      planCode = sub.plan_code;
    }

    // Les administrateurs et juristes relecteurs bénéficient du plan pro pour tester/relire
    if (user.role === "admin" || user.role === "reviewer") {
      planCode = "pro";
    }

    const { data: plan } = await publicDb
      .from("plans")
      .select(
        "code, name, daily_question_limit, daily_doc_check_limit, can_export_pdf"
      )
      .eq("code", planCode)
      .maybeSingle();

    if (plan) {
      planName = plan.name;
      dailyChatLimit = Number(plan.daily_question_limit);
      dailyDocLimit = Number(plan.daily_doc_check_limit);
      canExportPdf = Boolean(plan.can_export_pdf);
    }

    const [{ count: chatCount }, { count: docCount }] = await Promise.all([
      adminDb
        .from("usage_logs")
        .select("*", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("usage_date", today)
        .eq("action_type", "chat"),
      adminDb
        .from("usage_logs")
        .select("*", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("usage_date", today)
        .eq("action_type", "doc_check"),
    ]);

    usedChat = chatCount ?? 0;
    usedDoc = docCount ?? 0;
  } catch {
    // Fallback tolérant si service_role absent en dev local
  }

  const allowed =
    actionType === "chat"
      ? usedChat < dailyChatLimit
      : usedDoc < dailyDocLimit;

  return {
    allowed,
    isVisitor: false,
    planCode,
    planName,
    usedToday: usedChat,
    dailyLimit: dailyChatLimit,
    remaining: Math.max(0, dailyChatLimit - usedChat),
    docChecksUsedToday: usedDoc,
    docChecksDailyLimit: dailyDocLimit,
    canExportPdf,
    reason: allowed
      ? undefined
      : actionType === "chat"
        ? `Quota quotidien atteint pour votre plan ${planName} (${dailyChatLimit} questions/jour). Passez à un plan supérieur pour continuer immédiatement.`
        : `Quota quotidien de vérification de documents atteint pour votre plan ${planName} (${dailyDocLimit}/jour).`,
  };
}

/**
 * Incrémente le compteur anonyme du visiteur après un appel réussi.
 */
export async function recordVisitorUsage(
  request: Request,
  actionType: QuotaActionType
): Promise<void> {
  try {
    const adminDb = getSupabaseAdminClient();
    const visitorHash = computeVisitorHash(request);
    const today = getTodayUtcDate();

    const { data: existing } = await adminDb
      .from("visitor_daily_usage")
      .select("request_count, doc_check_count")
      .eq("visitor_hash", visitorHash)
      .eq("usage_date", today)
      .maybeSingle();

    const nextReq =
      Number(existing?.request_count ?? 0) + (actionType === "chat" ? 1 : 0);
    const nextDoc =
      Number(existing?.doc_check_count ?? 0) +
      (actionType === "doc_check" ? 1 : 0);

    await adminDb.from("visitor_daily_usage").upsert(
      {
        visitor_hash: visitorHash,
        usage_date: today,
        request_count: nextReq,
        doc_check_count: nextDoc,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "visitor_hash,usage_date" }
    );
  } catch {
    // Silencieux si service_role non configuré en local
  }
}

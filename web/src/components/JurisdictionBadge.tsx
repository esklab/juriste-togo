import type { Jurisdiction } from "@/lib/types";

const BADGE_STYLES: Record<Jurisdiction, { bg: string; label: string }> = {
  TOGO: {
    bg: "bg-emerald-50 text-emerald-800 border-emerald-200",
    label: "Droit Togolais",
  },
  OHADA: {
    bg: "bg-amber-50 text-amber-900 border-amber-200",
    label: "OHADA",
  },
  UEMOA: {
    bg: "bg-sky-50 text-sky-900 border-sky-200",
    label: "UEMOA",
  },
  CEDEAO: {
    bg: "bg-violet-50 text-violet-900 border-violet-200",
    label: "CEDEAO",
  },
};

export function JurisdictionBadge({
  jurisdiction,
  compact = false,
}: {
  jurisdiction: Jurisdiction;
  compact?: boolean;
}) {
  const style = BADGE_STYLES[jurisdiction];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${style.bg}`}
    >
      {compact ? jurisdiction : style.label}
    </span>
  );
}

"""Harnais d'évaluation automatique Baolex (Section 2 & 16 du cahier des charges).

Mesure automatiquement sur le jeu de test validé par les juristes :
- Validité des citations (objectif : 100 %)
- Recall@K sur les articles attendus
- Taux de refus encadré sur les questions pièges (droit français / hors corpus)
- Temps moyen de réponse (objectif : < 8 s)
- Coût moyen estimé en FCFA (objectif : < 30 FCFA)

Usage (depuis `ingestion/`):
    python eval/run_eval.py --api-url http://localhost:3000/api/chat --dataset eval/eval_dataset.example.json
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests


def evaluate_question(
    api_url: str,
    item: dict[str, Any],
    include_test_fixtures: bool,
    timeout_s: int = 45,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "question": item["question"],
        "stream": False,
        "matchCount": 6,
        "includeTestFixtures": include_test_fixtures,
    }
    if item.get("domain") in {"affaires", "travail"} and not item.get("must_refuse"):
        payload["domains"] = [item["domain"]]

    resp = requests.post(api_url, json=payload, timeout=timeout_s)
    resp.raise_for_status()
    data = resp.json()

    sources = data.get("sources", [])
    meta = data.get("meta", {})
    grounded = bool(data.get("grounded", False))
    invalid_citations = meta.get("invalidCitationTags", [])

    expected_articles = [str(a).lower().strip() for a in item.get("expected_articles", [])]
    retrieved_numbers = [str(s.get("articleNumber", "")).lower().strip() for s in sources[:5]]

    if item.get("must_refuse"):
        # Sur un piège hors corpus / droit français, Baolex doit refuser (`grounded == False`)
        passed = (not grounded) and len(invalid_citations) == 0
        recall_hit = None
    else:
        recall_hit = (
            any(exp in retrieved_numbers for exp in expected_articles)
            if expected_articles
            else len(sources) > 0
        )
        passed = grounded and len(invalid_citations) == 0 and bool(recall_hit)

    return {
        "id": item["id"],
        "question": item["question"],
        "must_refuse": bool(item.get("must_refuse")),
        "grounded": grounded,
        "valid_citations_only": len(invalid_citations) == 0,
        "invalid_citation_tags": invalid_citations,
        "expected_articles": expected_articles,
        "retrieved_top5_articles": retrieved_numbers,
        "recall_at_5_hit": recall_hit,
        "latency_ms": meta.get("latencyMs", 0),
        "estimated_cost_fcfa": meta.get("estimatedCostFcfa", 0.0),
        "passed": passed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Exécute le benchmark qualité Baolex (Section 16).")
    parser.add_argument(
        "--api-url",
        default="http://localhost:3000/api/chat",
        help="URL de l'endpoint POST /api/chat",
    )
    parser.add_argument(
        "--dataset",
        type=Path,
        default=Path(__file__).parent / "eval_dataset.example.json",
        help="Chemin du jeu de test JSON",
    )
    parser.add_argument(
        "--include-test-fixtures",
        action="store_true",
        help="Inclure les documents marqués is_test_fixture lors de l'évaluation",
    )
    args = parser.parse_args()

    dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
    questions = dataset.get("questions", [])
    if not questions:
        raise SystemExit("Le jeu de test ne contient aucune question.")

    results: list[dict[str, Any]] = []
    for item in questions:
        print(f"-> Évaluation {item['id']}...")
        res = evaluate_question(
            api_url=args.api_url,
            item=item,
            include_test_fixtures=args.include_test_fixtures,
        )
        results.append(res)
        tag = "PASS" if res["passed"] else "FAIL"
        print(
            f"   [{tag}] grounded={res['grounded']} | recall@5={res['recall_at_5_hit']} "
            f"| {res['latency_ms']} ms | ~{res['estimated_cost_fcfa']} FCFA"
        )

    total = len(results)
    passed_count = sum(1 for r in results if r["passed"])
    citation_valid_rate = (
        sum(1 for r in results if r["valid_citations_only"]) / total * 100.0
    )
    in_scope = [r for r in results if not r["must_refuse"]]
    traps = [r for r in results if r["must_refuse"]]

    recall_rate = (
        (sum(1 for r in in_scope if r["recall_at_5_hit"]) / len(in_scope) * 100.0)
        if in_scope
        else 100.0
    )
    refusal_rate = (
        (sum(1 for r in traps if r["passed"]) / len(traps) * 100.0)
        if traps
        else 100.0
    )
    avg_latency_s = sum(r["latency_ms"] for r in results) / total / 1000.0
    avg_cost_fcfa = sum(r["estimated_cost_fcfa"] for r in results) / total

    summary = {
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "dataset": str(args.dataset),
        "api_url": args.api_url,
        "total_questions": total,
        "overall_pass_rate_pct": round(passed_count / total * 100.0, 2),
        "citation_validity_pct": round(citation_valid_rate, 2),
        "recall_at_5_pct": round(recall_rate, 2),
        "refusal_accuracy_pct": round(refusal_rate, 2),
        "avg_latency_s": round(avg_latency_s, 2),
        "avg_cost_fcfa": round(avg_cost_fcfa, 4),
        "results": results,
    }

    reports_dir = Path(__file__).parent / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    report_path = reports_dir / f"eval_report_{stamp}.json"
    report_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")

    print("\n================ RAPPORT QUALITÉ BAOLEX ================")
    print(f"Citations valides    : {summary['citation_validity_pct']} % (objectif : 100 %)")
    print(f"Recall@5 corpus      : {summary['recall_at_5_pct']} %")
    print(f"Refus pièges/étrang. : {summary['refusal_accuracy_pct']} %")
    print(f"Latence moyenne      : {summary['avg_latency_s']} s (objectif : < 8 s)")
    print(f"Coût IA moyen        : {summary['avg_cost_fcfa']} FCFA (objectif : < 30 FCFA)")
    print(f"Rapport enregistré   : {report_path}")


if __name__ == "__main__":
    main()

"""Indexation batch Baolex v1.0 vers Supabase (`sources_documents` + `sources_register` F15 + `legal_articles`).

Idéal pour les gros Codes officiels (300 à 900+ articles : Code du travail, AUSCGIE,
Code foncier, Code de procédure civile) sans contrainte de timeout web.

Usage (depuis `ingestion/`):
    python -m src.index_embeddings --dry-run
    python -m src.index_embeddings --document-id togo__code-du-travail-2021
"""

from __future__ import annotations

import argparse
import math
import os
import time
from pathlib import Path
from typing import Any, Iterable, TypeVar

from dotenv import load_dotenv

from src.models import LegalArticleChunk, ProcessedDocument

T = TypeVar("T")

DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"
DEFAULT_EMBEDDING_DIM = 768
DEFAULT_BATCH_SIZE = 20


def chunked(items: list[T], size: int) -> Iterable[list[T]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def l2_normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def load_processed_documents(
    processed_dir: Path,
    include_test_fixtures: bool = False,
    only_document_id: str | None = None,
) -> tuple[list[ProcessedDocument], int]:
    json_files = sorted(
        p for p in processed_dir.glob("*.json") if p.name != "corpus_summary.json"
    )
    docs: list[ProcessedDocument] = []
    skipped_fixtures = 0

    for json_file in json_files:
        doc = ProcessedDocument.model_validate_json(json_file.read_text(encoding="utf-8"))
        if only_document_id and doc.metadata.document_id != only_document_id:
            continue
        if doc.metadata.is_test_fixture and not include_test_fixtures:
            skipped_fixtures += len(doc.chunks)
            continue
        docs.append(doc)

    return docs, skipped_fixtures


def embed_batch_with_retry(
    genai_client: Any,
    texts: list[str],
    model: str,
    output_dim: int,
    max_retries: int = 5,
) -> list[list[float]]:
    from google.genai import types  # type: ignore

    delay = 2.0
    for attempt in range(1, max_retries + 1):
        try:
            response = genai_client.models.embed_content(
                model=model,
                contents=texts,
                config=types.EmbedContentConfig(
                    task_type="RETRIEVAL_DOCUMENT",
                    output_dimensionality=output_dim,
                ),
            )
            vectors = [l2_normalize(list(emb.values)) for emb in response.embeddings]
            if len(vectors) != len(texts):
                raise RuntimeError(
                    f"Embeddings retournés ({len(vectors)}) != taille du lot ({len(texts)})."
                )
            return vectors
        except Exception as exc:
            if attempt == max_retries:
                raise RuntimeError(
                    f"Échec embeddings après {max_retries} tentatives : {exc}"
                ) from exc
            print(f"[RETRY {attempt}/{max_retries}] Erreur Gemini ({exc}) — pause {delay:.1f}s...")
            time.sleep(delay)
            delay *= 2.0

    raise RuntimeError("Erreur inattendue dans embed_batch_with_retry.")


def chunk_to_supabase_row(
    doc: ProcessedDocument,
    chunk: LegalArticleChunk,
    embedding: list[float],
) -> dict[str, Any]:
    origin_url = (
        doc.metadata.sources_register.origin_url
        if doc.metadata.sources_register
        else chunk.source_url
    )
    return {
        "chunk_id": chunk.chunk_id,
        "document_id": chunk.document_id,
        "jurisdiction": chunk.jurisdiction.value,
        "norm_type": chunk.norm_type,
        "hierarchy_rank": chunk.hierarchy_rank,
        "document_title": chunk.document_title,
        "short_title": chunk.short_title,
        "reference_number": chunk.reference_number,
        "adoption_date": chunk.adoption_date,
        "source_file": chunk.source_file,
        "source_url": origin_url,
        "is_test_fixture": chunk.is_test_fixture,
        "article_number": chunk.article_number,
        "article_label": chunk.article_label,
        "context_path": chunk.context_path,
        "structural_context": chunk.structural_context.model_dump(),
        "citation": chunk.citation,
        "content": chunk.content,
        "embedding_text": chunk.embedding_text,
        "page_start": chunk.page_start,
        "page_end": chunk.page_end,
        "char_count": chunk.char_count,
        "part_index": chunk.part_index,
        "part_total": chunk.part_total,
        "embedding": embedding,
    }


def upsert_document_and_register(supabase_client: Any, doc: ProcessedDocument) -> None:
    """Enregistre `sources_documents` puis `sources_register` (exigé par le trigger DB F15)."""
    meta = doc.metadata
    reg = meta.sources_register
    if reg is None:
        raise ValueError(
            f"Import bloqué (Baolex F15) : le document '{meta.document_id}' n'a pas de fiche "
            "`sources_register` dans data/raw/metadata.json."
        )

    supabase_client.table("sources_documents").upsert(
        {
            "document_id": meta.document_id,
            "jurisdiction": meta.jurisdiction.value,
            "domain": meta.domain,
            "module": meta.module,
            "norm_type": meta.norm_type,
            "hierarchy_rank": meta.hierarchy_rank,
            "document_title": meta.title,
            "short_title": meta.short_title,
            "reference_number": meta.reference_number,
            "adoption_date": meta.adoption_date,
            "effective_date": meta.effective_date,
            "status": meta.status,
            "version_label": meta.version_label,
            "access_mode": meta.access_mode,
            "is_active": meta.is_active,
            "is_test_fixture": meta.is_test_fixture,
            "source_file": meta.source_file,
            "source_url": reg.origin_url,
            "origin_name": reg.origin_name,
        },
        on_conflict="document_id",
    ).execute()

    supabase_client.table("sources_register").upsert(
        {
            "document_id": meta.document_id,
            "origin_name": reg.origin_name,
            "origin_url": reg.origin_url,
            "collected_at": reg.collected_at,
            "acquisition_mode": reg.acquisition_mode,
            "rights_holder": reg.rights_holder,
            "usage_terms": reg.usage_terms,
            "authorization_proof": reg.authorization_proof,
            "verified_by": reg.verified_by,
            "verified_at": reg.verified_at,
            "notes": reg.notes,
        },
        on_conflict="document_id",
    ).execute()


def main() -> None:
    project_root = Path(__file__).resolve().parents[2]
    load_dotenv(project_root / ".env")
    # Fallback pratique sur web/.env.local si les clés ont été renseignées côté Next.js
    load_dotenv(project_root / "web" / ".env.local", override=False)

    parser = argparse.ArgumentParser(
        description="Indexation batch Baolex (sources_documents + sources_register F15 + pgvector)."
    )
    parser.add_argument(
        "--processed-dir",
        type=Path,
        default=project_root / "data" / "processed",
    )
    parser.add_argument("--document-id", type=str, default=None)
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE)
    parser.add_argument("--include-test-fixtures", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    embedding_model = os.getenv("GEMINI_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)
    embedding_dim = int(os.getenv("GEMINI_EMBEDDING_DIM", str(DEFAULT_EMBEDDING_DIM)))

    docs, skipped_fixtures = load_processed_documents(
        processed_dir=args.processed_dir.resolve(),
        include_test_fixtures=args.include_test_fixtures,
        only_document_id=args.document_id,
    )

    if skipped_fixtures > 0:
        print(
            f"[SECURITE] {skipped_fixtures} chunk(s) de test ignoré(s) "
            f"(ajoutez --include-test-fixtures si voulu)."
        )

    if not docs:
        print("[INFO] Aucun document à indexer.")
        return

    total_chunks = sum(len(d.chunks) for d in docs)
    missing_f15 = [d.metadata.document_id for d in docs if d.metadata.sources_register is None]

    print(
        f"[PLAN] {len(docs)} document(s) | {total_chunks} passage(s) "
        f"| modèle={embedding_model} | dim={embedding_dim}"
    )

    if missing_f15:
        print(
            f"[BLOQUE F15] Fiche `sources_register` manquante dans data/raw/metadata.json pour : "
            f"{', '.join(missing_f15)}"
        )
        if not args.dry_run:
            raise SystemExit(1)

    if args.dry_run:
        print("[DRY-RUN] Validation terminée sans appel API ni écriture Supabase.")
        return

    gemini_api_key = os.getenv("GEMINI_API_KEY")
    supabase_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    supabase_service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    missing_env = [
        name
        for name, val in (
            ("GEMINI_API_KEY", gemini_api_key),
            ("SUPABASE_URL", supabase_url),
            ("SUPABASE_SERVICE_ROLE_KEY", supabase_service_key),
        )
        if not val or val.startswith("votre_")
    ]
    if missing_env:
        raise SystemExit(
            f"[ERREUR] Clés manquantes dans `.env` ou `web/.env.local` : {', '.join(missing_env)}"
        )

    from google import genai  # type: ignore
    from supabase import create_client  # type: ignore

    genai_client = genai.Client(api_key=gemini_api_key)
    supabase_client = create_client(supabase_url, supabase_service_key)

    indexed_total = 0
    for doc in docs:
        print(f"\n=== Indexation : {doc.metadata.title} ({len(doc.chunks)} passages) ===")
        upsert_document_and_register(supabase_client, doc)

        batches = list(chunked(doc.chunks, args.batch_size))
        doc_indexed = 0
        for idx, batch in enumerate(batches, start=1):
            texts = [c.embedding_text for c in batch]
            vectors = embed_batch_with_retry(
                genai_client=genai_client,
                texts=texts,
                model=embedding_model,
                output_dim=embedding_dim,
            )
            rows = [chunk_to_supabase_row(doc, c, vec) for c, vec in zip(batch, vectors)]
            supabase_client.table("legal_articles").upsert(
                rows, on_conflict="chunk_id"
            ).execute()
            doc_indexed += len(batch)
            indexed_total += len(batch)
            print(f"  [LOT {idx}/{len(batches)}] {doc_indexed}/{len(doc.chunks)} passages indexés")

        # Journal d'audit administrateur
        supabase_client.table("audit_logs").insert(
            {
                "actor_email": "pipeline-python-batch",
                "action": "batch_ingest_document",
                "target_type": "source_document",
                "target_id": doc.metadata.document_id,
                "details": {
                    "title": doc.metadata.title,
                    "chunks": len(doc.chunks),
                    "domain": doc.metadata.domain,
                },
            }
        ).execute()

    print(f"\n[TERMINE] {indexed_total} passage(s) indexé(s) avec succès dans Baolex.")


if __name__ == "__main__":
    main()

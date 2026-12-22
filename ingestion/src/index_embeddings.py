"""Indexation des articles juridiques JSON vers Supabase (pgvector) via `google-genai`.

Usage (depuis le dossier `ingestion/`):
    # Simulation sans appel API ni écriture en base
    python -m src.index_embeddings --dry-run --include-test-fixtures

    # Indexation réelle (production : ignore automatiquement les jeux de test)
    python -m src.index_embeddings

    # Indexation incluant les fichiers d'exemple techniques (pour tester le pipeline de bout en bout)
    python -m src.index_embeddings --include-test-fixtures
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
    """Découpe une liste en lots de taille fixe."""
    for start in range(0, len(items), size):
        yield items[start : start + size]


def l2_normalize(vector: list[float]) -> list[float]:
    """Normalise un vecteur à norme L2 = 1 (recommandé par Google pour Matryoshka < 3072 dims)."""
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def load_processed_chunks(
    processed_dir: Path,
    include_test_fixtures: bool = False,
    only_document_id: str | None = None,
) -> tuple[list[LegalArticleChunk], int]:
    """Charge et valide tous les chunks JSON depuis data/processed/."""
    json_files = sorted(
        p for p in processed_dir.glob("*.json") if p.name != "corpus_summary.json"
    )
    chunks: list[LegalArticleChunk] = []
    skipped_fixtures = 0

    for json_file in json_files:
        doc = ProcessedDocument.model_validate_json(json_file.read_text(encoding="utf-8"))
        if only_document_id and doc.metadata.document_id != only_document_id:
            continue
        if doc.metadata.is_test_fixture and not include_test_fixtures:
            skipped_fixtures += len(doc.chunks)
            continue
        chunks.extend(doc.chunks)

    return chunks, skipped_fixtures


def embed_batch_with_retry(
    genai_client: Any,
    texts: list[str],
    model: str,
    output_dim: int,
    max_retries: int = 5,
) -> list[list[float]]:
    """Calcule les embeddings d'un lot de textes avec backoff exponentiel sur erreurs transitoires."""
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
                    f"Nombre d'embeddings retournés ({len(vectors)}) != taille du lot ({len(texts)})."
                )
            return vectors
        except Exception as exc:
            if attempt == max_retries:
                raise RuntimeError(
                    f"Échec de génération d'embeddings après {max_retries} tentatives : {exc}"
                ) from exc
            print(f"[RETRY {attempt}/{max_retries}] Erreur Gemini ({exc}) — pause {delay:.1f}s...")
            time.sleep(delay)
            delay *= 2.0

    raise RuntimeError("Erreur inattendue dans embed_batch_with_retry.")


def chunk_to_supabase_row(chunk: LegalArticleChunk, embedding: list[float]) -> dict[str, Any]:
    """Convertit un LegalArticleChunk validé en enregistrement compatible avec `public.legal_articles`."""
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
        "source_url": chunk.source_url,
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


def upsert_rows_to_supabase(supabase_client: Any, rows: list[dict[str, Any]]) -> None:
    """Insère ou met à jour un lot d'articles de manière idempotente (clé primaire `chunk_id`)."""
    supabase_client.table("legal_articles").upsert(
        rows,
        on_conflict="chunk_id",
    ).execute()


def main() -> None:
    project_root = Path(__file__).resolve().parents[2]
    load_dotenv(project_root / ".env")

    parser = argparse.ArgumentParser(
        description="Génère les embeddings Gemini (`google-genai`) et indexe les articles dans Supabase pgvector."
    )
    parser.add_argument(
        "--processed-dir",
        type=Path,
        default=project_root / "data" / "processed",
        help="Dossier contenant les JSON produits à l'Étape 2 (défaut: data/processed)",
    )
    parser.add_argument(
        "--document-id",
        type=str,
        default=None,
        help="Optionnel : ré-indexer un seul document précis (par son document_id)",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=f"Nombre d'articles vectorisés par appel API (défaut: {DEFAULT_BATCH_SIZE})",
    )
    parser.add_argument(
        "--include-test-fixtures",
        action="store_true",
        help="Autoriser l'indexation des fichiers marqués is_test_fixture=true (désactivé par défaut)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Valider les fichiers et afficher le plan d'indexation sans appeler Gemini ni Supabase",
    )
    args = parser.parse_args()

    embedding_model = os.getenv("GEMINI_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)
    embedding_dim = int(os.getenv("GEMINI_EMBEDDING_DIM", str(DEFAULT_EMBEDDING_DIM)))

    chunks, skipped_fixtures = load_processed_chunks(
        processed_dir=args.processed_dir.resolve(),
        include_test_fixtures=args.include_test_fixtures,
        only_document_id=args.document_id,
    )

    if skipped_fixtures > 0:
        print(
            f"[SECURITE] {skipped_fixtures} chunk(s) de test ignoré(s) "
            f"(utilisez --include-test-fixtures pour les indexer volontairement)."
        )

    if not chunks:
        print("[INFO] Aucun chunk à indexer. Exécutez d'abord `python -m src.extract_and_chunk`.")
        return

    total_chars = sum(len(c.embedding_text) for c in chunks)
    print(
        f"[PLAN] {len(chunks)} chunk(s) prêt(s) pour indexation "
        f"| modèle={embedding_model} | dim={embedding_dim} | lots={args.batch_size} "
        f"| volume≈{total_chars:,} caractères"
    )

    if args.dry_run:
        print("[DRY-RUN] Validation réussie. Aucun appel Gemini ni écriture Supabase effectué.")
        return

    gemini_api_key = os.getenv("GEMINI_API_KEY")
    supabase_url = os.getenv("SUPABASE_URL")
    supabase_service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

    missing = [
        name
        for name, val in (
            ("GEMINI_API_KEY", gemini_api_key),
            ("SUPABASE_URL", supabase_url),
            ("SUPABASE_SERVICE_ROLE_KEY", supabase_service_key),
        )
        if not val or val.startswith("votre_")
    ]
    if missing:
        raise SystemExit(
            f"[ERREUR] Variables d'environnement manquantes ou non renseignées dans `.env` : {', '.join(missing)}"
        )

    from google import genai  # type: ignore
    from supabase import create_client  # type: ignore

    genai_client = genai.Client(api_key=gemini_api_key)
    supabase_client = create_client(supabase_url, supabase_service_key)

    batches = list(chunked(chunks, args.batch_size))
    indexed_count = 0

    for idx, batch in enumerate(batches, start=1):
        texts = [c.embedding_text for c in batch]
        vectors = embed_batch_with_retry(
            genai_client=genai_client,
            texts=texts,
            model=embedding_model,
            output_dim=embedding_dim,
        )
        rows = [chunk_to_supabase_row(c, vec) for c, vec in zip(batch, vectors)]
        upsert_rows_to_supabase(supabase_client, rows)

        indexed_count += len(batch)
        print(f"[LOT {idx}/{len(batches)}] {indexed_count}/{len(chunks)} article(s) indexé(s) dans Supabase.")

    print(f"\n[TERMINE] {indexed_count} article(s) indexé(s) avec succès dans `public.legal_articles`.")


if __name__ == "__main__":
    main()

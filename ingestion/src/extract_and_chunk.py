"""Extraction PDF/TXT et découpage structuré par article de loi (JSON).

Usage (depuis le dossier `ingestion/`):
    python -m src.extract_and_chunk
    python -m src.extract_and_chunk --input ../data/raw/togo/exemple_code_travail_togo.txt
    python -m src.extract_and_chunk --max-chunk-chars 3500
"""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

from src.models import (
    DocumentMetadata,
    Jurisdiction,
    LegalArticleChunk,
    ProcessedDocument,
    SourcesRegisterRecord,
    StructuralContext,
)

# ---------------------------------------------------------------------------
# Expressions régulières calibrées pour la légistique francophone (Togo / OHADA / UEMOA / CEDEAO)
# ---------------------------------------------------------------------------

# Détection des niveaux hiérarchiques en début de ligne
HEADING_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("livre", re.compile(r"^(LIVRE\s+(?:PREMIER|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("partie", re.compile(r"^((?:PREMI[ÈE]RE|DEUXI[ÈE]ME|TROISI[ÈE]ME|QUATRI[ÈE]ME)?\s*PARTIE\b.*)$", re.IGNORECASE)),
    ("sous_titre", re.compile(r"^(SOUS[-\u2010]TITRE\s+(?:PREMIER|UNIQUE|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("titre", re.compile(r"^(TITRE\s+(?:PREMIER|PR[ÉE]LIMINAIRE|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("chapitre", re.compile(r"^(CHAPITRE\s+(?:PREMIER|UNIQUE|1ER|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("sous_section", re.compile(r"^(SOUS[-\u2010]SECTION\s+(?:PREMI[ÈE]RE|UNIQUE|1[ÈE]RE|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("section", re.compile(r"^(SECTION\s+(?:PREMI[ÈE]RE|UNIQUE|1[ÈE]RE|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
    ("paragraphe", re.compile(r"^(PARAGRAPHE\s+(?:PREMIER|UNIQUE|[IVXLCDM]+|\d+)\b.*)$", re.IGNORECASE)),
]

# Ordre de réinitialisation : lorsqu'un niveau supérieur change, les niveaux inférieurs sont vidés
HIERARCHY_ORDER = [
    "livre",
    "partie",
    "titre",
    "sous_titre",
    "chapitre",
    "section",
    "sous_section",
    "paragraphe",
]

# Détection d'un début d'article en début de ligne :
# Couvre : "Article premier", "Article 1er", "Article 12", "Article 12 bis",
#          "Article 12-1", "Article L. 122-1", "Art. 5 :", "Art.1.-", "ARTICLE 10.-"
ARTICLE_HEADER_RE = re.compile(
    r"^(?P<prefix>(?:Article|ARTICLE)\s+|Art\.\s*)"
    r"(?P<number>"
    r"premier|PREMIER|"
    r"(?:[LRD]\.?\s*)?\d+(?:er|ère|eme|ème)?(?:[-.]\d+)*(?:\s*(?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies))?"
    r")"
    r"(?:\s*(?P<sep>\.[-\u2010]|[:.—–-])\s*(?P<rest_sep>.*)|\s+(?P<rest>.*))?$"
)

# Lignes parasites fréquentes dans les PDF officiels (numéros de page, en-têtes répétitifs)
NOISE_LINE_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$"),
    re.compile(r"^\s*page\s+\d+(?:\s*/\s*\d+|\s+sur\s+\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^.*journal\s+officiel\s+de\s+la\s+r[ée]publique\s+togolaise\b.*$", re.IGNORECASE),
    re.compile(r"^\s*www\.droit[-\u2010]afrique\.com\b.*$", re.IGNORECASE),
    re.compile(r"^\s*code\s+foncier\s+et\s+domanial\s+\d+\s*$", re.IGNORECASE),
]

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".md"}

JURISDICTION_DEFAULTS: dict[str, tuple[Jurisdiction, str, int]] = {
    "togo": (Jurisdiction.TOGO, "Loi / Code national togolais", 2),
    "ohada": (Jurisdiction.OHADA, "Acte uniforme OHADA", 1),
    "uemoa": (Jurisdiction.UEMOA, "Règlement / Directive UEMOA", 1),
    "cedeao": (Jurisdiction.CEDEAO, "Acte additionnel / Protocole CEDEAO", 1),
}


@dataclass
class RawPage:
    """Représente une page extraite d'un fichier PDF ou un bloc de texte TXT."""

    page_number: Optional[int]
    text: str


@dataclass
class ExtractedArticle:
    """Structure intermédiaire avant découpage éventuel des très longs articles."""

    article_number: str
    article_label: str
    content: str
    context: StructuralContext
    page_start: Optional[int]
    page_end: Optional[int]


# ---------------------------------------------------------------------------
# Utilitaires de normalisation et d'extraction PDF/TXT
# ---------------------------------------------------------------------------


def slugify(value: str) -> str:
    """Convertit une chaîne en identifiant déterministe ASCII sûr pour les clés DB."""
    normalized = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", normalized).strip("-").lower()
    return slug or "document"


def normalize_article_number(raw_number: str) -> str:
    """Normalise l'écriture d'un numéro d'article (ex: 'PREMIER' -> '1er', '12  bis' -> '12 bis')."""
    cleaned = re.sub(r"\s+", " ", raw_number.strip())
    if cleaned.lower() == "premier":
        return "1er"
    return cleaned


def extract_pages_from_file(file_path: Path) -> list[RawPage]:
    """Extrait le texte d'un fichier .pdf, .txt ou .md en conservant la pagination PDF."""
    ext = file_path.suffix.lower()

    if ext in {".txt", ".md"}:
        text = file_path.read_text(encoding="utf-8-sig")
        return [RawPage(page_number=None, text=text)]

    if ext == ".pdf":
        # Priorité à PyMuPDF (fitz), plus fidèle sur les PDF juridiques multi-colonnes / accents
        try:
            import fitz  # type: ignore

            pages: list[RawPage] = []
            with fitz.open(file_path) as doc:
                for idx, page in enumerate(doc, start=1):
                    pages.append(RawPage(page_number=idx, text=page.get_text("text")))
            return pages
        except ImportError:
            pass

        # Fallback sur pypdf si PyMuPDF n'est pas installé
        try:
            from pypdf import PdfReader  # type: ignore

            reader = PdfReader(str(file_path))
            return [
                RawPage(page_number=idx, text=(page.extract_text() or ""))
                for idx, page in enumerate(reader.pages, start=1)
            ]
        except ImportError as exc:
            raise RuntimeError(
                "Aucune bibliothèque PDF installée. Exécutez `pip install -r ingestion/requirements.txt`."
            ) from exc

    raise ValueError(f"Format non supporté : {file_path.suffix}")


def clean_page_text(raw_text: str) -> str:
    """Nettoie les artefacts typographiques PDF sans altérer le texte juridique."""
    # Normalise les fins de ligne et les espaces insécables
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00a0", " ").replace("\u2009", " ").replace("\u202f", " ")
    text = text.replace("\u2010", "-").replace("\ufffd", "-")
    text = text.replace("\u00ad", "")  # soft hyphen invisible

    # Recolle les mots coupés en fin de ligne par un tiret de césure PDF (ex: "obli-\ngation")
    text = re.sub(r"([a-zàâäéèêëîïôöùûüç])-\n([a-zàâäéèêëîïôöùûüç])", r"\1\2", text)

    cleaned_lines: list[str] = []
    for line in text.split("\n"):
        stripped = re.sub(r"[ \t]+", " ", line).strip()
        if not stripped:
            cleaned_lines.append("")
            continue
        if any(pattern.match(stripped) for pattern in NOISE_LINE_PATTERNS):
            continue
        cleaned_lines.append(stripped)

    # Compacte plus de 2 lignes vides consécutives
    joined = "\n".join(cleaned_lines)
    joined = re.sub(r"\n{3,}", "\n\n", joined)
    return joined.strip()


# ---------------------------------------------------------------------------
# Parseur juridique par machine à états (Hiérarchie + Articles)
# ---------------------------------------------------------------------------


def is_likely_heading_subtitle(line: str) -> bool:
    """Détecte si la ligne suivante complète un titre (ex: 'TITRE II' puis 'DU CONTRAT DE TRAVAIL')."""
    if not line or len(line) > 140:
        return False
    if ARTICLE_HEADER_RE.match(line):
        return False
    if any(pat.match(line) for _, pat in HEADING_PATTERNS):
        return False
    # Un sous-titre de chapitre ne se termine généralement pas par un point final de phrase
    if line.endswith("."):
        return False
    return line.isupper() or line.startswith(
        ("De ", "Du ", "Des ", "D'", "L'", "La ", "Le ", "Les ", "Dispositions ", "Règles ", "Principes ")
    )


def is_valid_article_header(match: re.Match[str]) -> bool:
    """Évite les faux positifs sur les renvois en début de ligne (ex: 'Article 12 du présent Code...')."""
    sep = match.group("sep")
    rest = ((match.group("rest_sep") if sep else match.group("rest")) or "").strip()
    if not rest:
        return True
    if sep:
        return True
    # Sans ponctuation séparatrice, le texte d'un vrai article débute par une majuscule ou un guillemet
    return rest[0].isupper() or rest[0] in {"«", '"', "("}


def parse_articles(pages: list[RawPage]) -> list[ExtractedArticle]:
    """Découpe un document juridique en articles tout en maintenant le contexte hiérarchique."""
    # Aplatit toutes les lignes en gardant le numéro de page d'origine de chaque ligne
    indexed_lines: list[tuple[Optional[int], str]] = []
    for page in pages:
        cleaned = clean_page_text(page.text)
        if not cleaned:
            continue
        for line in cleaned.split("\n"):
            indexed_lines.append((page.page_number, line))

    context_state: dict[str, Optional[str]] = {level: None for level in HIERARCHY_ORDER}
    articles: list[ExtractedArticle] = []

    current_number: Optional[str] = None
    current_label: Optional[str] = None
    current_lines: list[str] = []
    current_context: Optional[StructuralContext] = None
    current_page_start: Optional[int] = None
    current_page_end: Optional[int] = None

    def flush_current_article() -> None:
        nonlocal current_number, current_label, current_lines, current_context
        nonlocal current_page_start, current_page_end

        if current_number is None or current_label is None or current_context is None:
            return

        body = re.sub(r"\n{3,}", "\n\n", "\n".join(current_lines)).strip()
        if body:
            articles.append(
                ExtractedArticle(
                    article_number=current_number,
                    article_label=current_label,
                    content=body,
                    context=current_context,
                    page_start=current_page_start,
                    page_end=current_page_end,
                )
            )

        current_number = None
        current_label = None
        current_lines = []
        current_context = None
        current_page_start = None
        current_page_end = None

    i = 0
    total_lines = len(indexed_lines)
    while i < total_lines:
        page_num, line = indexed_lines[i]

        if not line:
            if current_number is not None and current_lines and current_lines[-1] != "":
                current_lines.append("")
            i += 1
            continue

        # 1. Vérifie d'abord si la ligne est un titre structurel (LIVRE / TITRE / CHAPITRE / SECTION)
        matched_heading: Optional[tuple[str, str]] = None
        for level, pattern in HEADING_PATTERNS:
            m = pattern.match(line)
            if m:
                matched_heading = (level, m.group(1).strip())
                break

        if matched_heading is not None:
            # Un changement de chapitre/section clôt l'article en cours
            flush_current_article()
            level, heading_text = matched_heading

            # Rattache l'intitulé de la ligne suivante si le titre est sur 2 lignes
            # (ex: "CHAPITRE I" suivi éventuellement d'une ligne vide puis "DE LA FORMATION DU CONTRAT")
            if ":" not in heading_text and "—" not in heading_text and " - " not in heading_text:
                next_idx = i + 1
                if next_idx < total_lines and not indexed_lines[next_idx][1]:
                    next_idx += 1
                if next_idx < total_lines:
                    _, next_line = indexed_lines[next_idx]
                    if is_likely_heading_subtitle(next_line):
                        heading_text = f"{heading_text} : {next_line.strip()}"
                        i = next_idx

            context_state[level] = heading_text
            # Réinitialise tous les sous-niveaux inférieurs
            level_idx = HIERARCHY_ORDER.index(level)
            for lower_level in HIERARCHY_ORDER[level_idx + 1 :]:
                context_state[lower_level] = None

            i += 1
            continue

        # 2. Vérifie si la ligne démarre un nouvel article (en excluant les renvois de phrase)
        art_match = ARTICLE_HEADER_RE.match(line)
        if art_match and is_valid_article_header(art_match):
            number = normalize_article_number(art_match.group("number"))
            sep = art_match.group("sep")
            rest = ((art_match.group("rest_sep") if sep else art_match.group("rest")) or "").strip()

            flush_current_article()

            current_number = number
            current_label = f"Article {number}"
            current_context = StructuralContext(**context_state)
            current_page_start = page_num
            current_page_end = page_num
            current_lines = [rest] if rest else []

            i += 1
            continue

        # 3. Sinon, la ligne appartient au corps de l'article en cours
        if current_number is not None:
            current_lines.append(line)
            if page_num is not None:
                current_page_end = page_num

        i += 1

    flush_current_article()
    return articles


# ---------------------------------------------------------------------------
# Découpage sécurisé des articles exceptionnellement longs + Enrichissement RAG
# ---------------------------------------------------------------------------


def split_long_article(content: str, max_chars: int, overlap_chars: int = 200) -> list[str]:
    """Découpe un article très long sur les frontières de paragraphes (alinéas).

    La majorité des articles (< max_chars) restent strictement intacts en 1 seul chunk.
    """
    if len(content) <= max_chars:
        return [content]

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", content) if p.strip()]
    if len(paragraphs) == 1:
        paragraphs = [p.strip() for p in content.split("\n") if p.strip()]
    parts: list[str] = []
    buffer: list[str] = []
    buffer_len = 0

    for para in paragraphs:
        # Cas extrême : un seul paragraphe dépasse max_chars -> découpe sur la ponctuation de phrase
        if len(para) > max_chars:
            if buffer:
                parts.append("\n".join(buffer))
                buffer = []
                buffer_len = 0
            sentences = re.split(r"(?<=[.;!?])\s+", para)
            sent_buf: list[str] = []
            sent_len = 0
            for sent in sentences:
                if sent_buf and sent_len + len(sent) + 1 > max_chars:
                    parts.append(" ".join(sent_buf))
                    sent_buf = [sent]
                    sent_len = len(sent)
                else:
                    sent_buf.append(sent)
                    sent_len += len(sent) + 1
            if sent_buf:
                parts.append(" ".join(sent_buf))
            continue

        projected = buffer_len + len(para) + (1 if buffer else 0)
        if buffer and projected > max_chars:
            chunk_text = "\n".join(buffer)
            parts.append(chunk_text)

            # Petit chevauchement sémantique avec le dernier paragraphe si sa taille reste raisonnable
            if overlap_chars > 0 and len(buffer[-1]) <= overlap_chars:
                buffer = [buffer[-1], para]
                buffer_len = len(buffer[0]) + 1 + len(para)
            else:
                buffer = [para]
                buffer_len = len(para)
        else:
            buffer.append(para)
            buffer_len = projected

    if buffer:
        parts.append("\n".join(buffer))

    return parts


def build_citation(meta: DocumentMetadata, article_label: str, context_path: str, part_idx: int, part_total: int) -> str:
    """Construit la citation officielle normalisée pour l'IA et le panneau de sources."""
    base = f"[{meta.jurisdiction.value}] {meta.short_title}"
    if meta.reference_number and meta.reference_number.lower() not in meta.short_title.lower():
        base += f" ({meta.reference_number})"
    base += f" — {article_label}"
    if context_path:
        base += f" ({context_path})"
    if part_total > 1:
        base += f" [Partie {part_idx}/{part_total}]"
    return base


def build_embedding_text(
    meta: DocumentMetadata,
    article_label: str,
    context_path: str,
    content: str,
) -> str:
    """Enrichit le texte destiné à l'embedding (Contextual Retrieval).

    Injecter la juridiction, le nom du Code et le chapitre dans le texte vectorisé
    améliore nettement la précision de recherche sur des articles courts qui ne
    répètent pas le nom du Code (ex: 'Le délai est de quinze jours.').
    """
    header_lines = [
        f"Juridiction : {meta.jurisdiction.value}",
        f"Texte : {meta.title}",
        f"Type de norme : {meta.norm_type}",
    ]
    if meta.reference_number:
        header_lines.append(f"Référence : {meta.reference_number}")
    if context_path:
        header_lines.append(f"Rubrique : {context_path}")
    header_lines.append(f"Disposition : {article_label}")
    return "\n".join(header_lines) + "\n\n" + content


# ---------------------------------------------------------------------------
# Résolution des métadonnées et orchestration du pipeline
# ---------------------------------------------------------------------------


def load_metadata_manifest(raw_dir: Path) -> dict[str, dict[str, Any]]:
    """Charge data/raw/metadata.json s'il existe (mapping chemin relatif -> métadonnées)."""
    manifest_path = raw_dir / "metadata.json"
    if not manifest_path.exists():
        return {}
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"{manifest_path} doit contenir un objet JSON (chemin_relatif -> métadonnées).")
    return data


def infer_document_metadata(
    file_path: Path,
    raw_dir: Path,
    manifest: dict[str, dict[str, Any]],
) -> DocumentMetadata:
    """Résout les métadonnées d'un document depuis metadata.json ou par inférence sur son chemin."""
    rel_path = file_path.relative_to(raw_dir).as_posix()
    override = manifest.get(rel_path, {})

    folder_key = file_path.relative_to(raw_dir).parts[0].lower() if len(file_path.relative_to(raw_dir).parts) > 1 else "togo"
    default_jurisdiction, default_norm_type, default_rank = JURISDICTION_DEFAULTS.get(
        folder_key, (Jurisdiction.TOGO, "Texte juridique", 2)
    )

    stem_readable = re.sub(r"[_-]+", " ", file_path.stem).strip().title()
    jurisdiction = Jurisdiction(override.get("jurisdiction", default_jurisdiction.value))
    title = override.get("title", stem_readable)
    short_title = override.get("short_title", title)
    is_test = bool(override.get("is_test_fixture", file_path.stem.lower().startswith("exemple_")))

    doc_id = override.get("document_id", f"{jurisdiction.value.lower()}__{slugify(file_path.stem)}")
    raw_register = override.get("sources_register")
    sources_register = (
        SourcesRegisterRecord.model_validate(raw_register)
        if isinstance(raw_register, dict)
        else None
    )

    default_domain = "affaires" if jurisdiction == Jurisdiction.OHADA else "autre"

    return DocumentMetadata(
        document_id=doc_id,
        title=title,
        short_title=short_title,
        jurisdiction=jurisdiction,
        domain=override.get("domain", default_domain),
        module=override.get("module", "legislation"),
        norm_type=override.get("norm_type", default_norm_type),
        hierarchy_rank=int(override.get("hierarchy_rank", default_rank)),
        adoption_date=override.get("adoption_date"),
        effective_date=override.get("effective_date"),
        status=override.get("status", "en_vigueur"),
        version_label=override.get("version_label", "v1"),
        access_mode=override.get("access_mode", "full_text"),
        is_active=bool(override.get("is_active", True)),
        reference_number=override.get("reference_number"),
        source_file=rel_path,
        source_url=override.get("source_url"),
        is_test_fixture=is_test,
        sources_register=sources_register,
    )


def process_single_file(
    file_path: Path,
    raw_dir: Path,
    manifest: dict[str, dict[str, Any]],
    max_chunk_chars: int = 3500,
) -> ProcessedDocument:
    """Extrait, nettoie, découpe et valide un texte juridique complet."""
    meta = infer_document_metadata(file_path, raw_dir, manifest)
    pages = extract_pages_from_file(file_path)
    extracted_articles = parse_articles(pages)

    warnings: list[str] = []
    if not extracted_articles:
        warnings.append(
            "Aucun article détecté. Vérifiez s'il s'agit d'un PDF scanné (image nécessitant un OCR) "
            "ou si le format des titres d'articles diffère des motifs standards."
        )

    chunks: list[LegalArticleChunk] = []
    seen_ids: dict[str, int] = {}

    for article in extracted_articles:
        context_path = article.context.breadcrumb()
        parts = split_long_article(article.content, max_chars=max_chunk_chars)
        part_total = len(parts)

        for part_idx, part_text in enumerate(parts, start=1):
            base_id = f"{meta.document_id}__art-{slugify(article.article_number)}"
            if part_total > 1:
                base_id += f"__p{part_idx}"

            # Sécurité contre les doublons de numéros d'articles dans un même PDF
            count = seen_ids.get(base_id, 0) + 1
            seen_ids[base_id] = count
            chunk_id = base_id if count == 1 else f"{base_id}__dup{count}"

            citation = build_citation(meta, article.article_label, context_path, part_idx, part_total)
            embedding_text = build_embedding_text(meta, article.article_label, context_path, part_text)

            chunk = LegalArticleChunk(
                chunk_id=chunk_id,
                document_id=meta.document_id,
                jurisdiction=meta.jurisdiction,
                norm_type=meta.norm_type,
                hierarchy_rank=meta.hierarchy_rank,
                document_title=meta.title,
                short_title=meta.short_title,
                reference_number=meta.reference_number,
                adoption_date=meta.adoption_date,
                source_file=meta.source_file,
                source_url=meta.source_url,
                is_test_fixture=meta.is_test_fixture,
                article_number=article.article_number,
                article_label=article.article_label,
                context_path=context_path,
                structural_context=article.context,
                citation=citation,
                content=part_text,
                embedding_text=embedding_text,
                page_start=article.page_start,
                page_end=article.page_end,
                char_count=len(part_text),
                part_index=part_idx,
                part_total=part_total,
            )
            chunks.append(chunk)

    return ProcessedDocument(
        metadata=meta,
        total_articles=len(extracted_articles),
        total_chunks=len(chunks),
        warnings=warnings,
        chunks=chunks,
    )


def discover_raw_files(raw_dir: Path) -> list[Path]:
    """Liste récursivement tous les fichiers juridiques pris en charge dans data/raw/."""
    return sorted(
        p
        for p in raw_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS and not p.name.startswith(".")
    )


def main() -> None:
    project_root = Path(__file__).resolve().parents[2]
    default_raw_dir = project_root / "data" / "raw"
    default_out_dir = project_root / "data" / "processed"

    parser = argparse.ArgumentParser(
        description="Extrait et découpe les lois togolaises et communautaires par article en JSON structuré."
    )
    parser.add_argument(
        "--raw-dir",
        type=Path,
        default=default_raw_dir,
        help="Dossier racine des textes bruts (par défaut: data/raw)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=default_out_dir,
        help="Dossier de sortie JSON (par défaut: data/processed)",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="Traiter un seul fichier précis au lieu de tout data/raw/",
    )
    parser.add_argument(
        "--max-chunk-chars",
        type=int,
        default=3500,
        help="Taille maximale d'un chunk en caractères avant découpage par alinéas (défaut: 3500)",
    )
    args = parser.parse_args()

    raw_dir: Path = args.raw_dir.resolve()
    out_dir: Path = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    manifest = load_metadata_manifest(raw_dir)
    files = [args.input.resolve()] if args.input else discover_raw_files(raw_dir)

    if not files:
        print(f"[INFO] Aucun fichier (.pdf, .txt, .md) trouvé dans {raw_dir}")
        return

    summary_docs: list[dict[str, Any]] = []
    total_articles = 0
    total_chunks = 0

    for file_path in files:
        processed = process_single_file(
            file_path=file_path,
            raw_dir=raw_dir,
            manifest=manifest,
            max_chunk_chars=args.max_chunk_chars,
        )
        out_file = out_dir / f"{processed.metadata.document_id}.json"
        out_file.write_text(
            processed.model_dump_json(indent=2),
            encoding="utf-8",
        )

        total_articles += processed.total_articles
        total_chunks += processed.total_chunks
        summary_docs.append(
            {
                "document_id": processed.metadata.document_id,
                "jurisdiction": processed.metadata.jurisdiction.value,
                "title": processed.metadata.title,
                "source_file": processed.metadata.source_file,
                "output_file": out_file.name,
                "total_articles": processed.total_articles,
                "total_chunks": processed.total_chunks,
                "is_test_fixture": processed.metadata.is_test_fixture,
                "warnings": processed.warnings,
            }
        )

        status = "OK" if not processed.warnings else "ATTENTION"
        print(
            f"[{status}] {processed.metadata.source_file} -> {out_file.name} "
            f"({processed.total_articles} articles, {processed.total_chunks} chunks)"
        )
        for warning in processed.warnings:
            print(f"       -> {warning}")

    summary_path = out_dir / "corpus_summary.json"
    summary_payload = {
        "total_documents": len(summary_docs),
        "total_articles": total_articles,
        "total_chunks": total_chunks,
        "documents": summary_docs,
    }
    summary_path.write_text(json.dumps(summary_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\n[TERMINE] {len(summary_docs)} document(s), {total_articles} article(s), {total_chunks} chunk(s).")
    print(f"Rapport écrit dans : {summary_path}")


if __name__ == "__main__":
    main()

"""Modèles de données stricts (Pydantic) pour le corpus juridique Baolex v1.0."""

from __future__ import annotations

from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class Jurisdiction(str, Enum):
    """Ordres juridiques applicables au Togo."""

    TOGO = "TOGO"
    OHADA = "OHADA"
    UEMOA = "UEMOA"
    CEDEAO = "CEDEAO"


class SourcesRegisterRecord(BaseModel):
    """Fiche obligatoire du registre des sources (Baolex F15)."""

    origin_name: str = Field(..., min_length=2)
    origin_url: str = Field(..., pattern=r"^https?://")
    collected_at: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    acquisition_mode: Literal[
        "manuel", "accord_ecrit", "licence", "domaine_public_officiel"
    ] = "domaine_public_officiel"
    rights_holder: str = Field(..., min_length=2)
    usage_terms: str = Field(..., min_length=5)
    authorization_proof: str = Field(..., min_length=3)
    verified_by: str = Field(..., min_length=2)
    verified_at: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    notes: Optional[str] = None


class DocumentMetadata(BaseModel):
    """Métadonnées officielles d'un texte juridique source (compatible `sources_documents`)."""

    document_id: str = Field(..., description="Identifiant unique slugifié du document")
    title: str = Field(..., description="Intitulé officiel complet du Code, de la loi ou de l'Acte uniforme")
    short_title: str = Field(..., description="Nom court utilisé dans les citations compactes")
    jurisdiction: Jurisdiction = Field(..., description="Ordre juridique (TOGO, OHADA, UEMOA, CEDEAO)")
    domain: Literal["affaires", "travail", "autre"] = Field(
        default="autre", description="Domaine MVP Baolex"
    )
    module: Literal["legislation", "jurisprudence"] = Field(
        default="legislation", description="Module séparé (F17)"
    )
    norm_type: str = Field(
        default="Loi / Code",
        description="Type de norme (Constitution, Acte uniforme, Règlement, Code, Loi, Convention...)",
    )
    hierarchy_rank: int = Field(default=2, ge=1, le=5)
    adoption_date: Optional[str] = None
    effective_date: Optional[str] = None
    status: Literal["en_vigueur", "modifie", "abroge", "en_attente_verification"] = (
        "en_vigueur"
    )
    version_label: str = "v1"
    access_mode: Literal["full_text", "link_only"] = "full_text"
    is_active: bool = True
    reference_number: Optional[str] = None
    source_file: str = Field(..., description="Chemin relatif du fichier brut dans data/raw/")
    source_url: Optional[str] = None
    is_test_fixture: bool = False
    sources_register: Optional[SourcesRegisterRecord] = None


class StructuralContext(BaseModel):
    """Position hiérarchique exacte d'un article à l'intérieur d'un Code ou d'une loi."""

    livre: Optional[str] = None
    partie: Optional[str] = None
    titre: Optional[str] = None
    sous_titre: Optional[str] = None
    chapitre: Optional[str] = None
    section: Optional[str] = None
    sous_section: Optional[str] = None
    paragraphe: Optional[str] = None

    def breadcrumb(self) -> str:
        """Construit le fil d'Ariane juridique lisible."""
        parts = [
            p
            for p in (
                self.livre,
                self.partie,
                self.titre,
                self.sous_titre,
                self.chapitre,
                self.section,
                self.sous_section,
                self.paragraphe,
            )
            if p
        ]
        return " > ".join(parts)


class LegalArticleChunk(BaseModel):
    """Unité atomique d'indexation RAG correspondant à un article de loi (ou une sous-partie)."""

    chunk_id: str
    document_id: str
    jurisdiction: Jurisdiction
    norm_type: str
    hierarchy_rank: int
    document_title: str
    short_title: str
    reference_number: Optional[str] = None
    adoption_date: Optional[str] = None
    source_file: str
    source_url: Optional[str] = None
    is_test_fixture: bool = False

    article_number: str
    article_label: str
    context_path: str = ""
    structural_context: StructuralContext = Field(default_factory=StructuralContext)

    citation: str
    content: str = Field(..., min_length=1)
    embedding_text: str = Field(..., min_length=1)

    page_start: Optional[int] = None
    page_end: Optional[int] = None
    char_count: int = Field(..., ge=1)
    part_index: int = Field(default=1, ge=1)
    part_total: int = Field(default=1, ge=1)

    @field_validator("content", "embedding_text", "citation")
    @classmethod
    def must_not_be_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Le champ textuel ne peut pas être vide.")
        return cleaned


class ProcessedDocument(BaseModel):
    """Fichier JSON de sortie produit dans data/processed/ pour un texte juridique."""

    metadata: DocumentMetadata
    total_articles: int
    total_chunks: int
    warnings: list[str] = Field(default_factory=list)
    chunks: list[LegalArticleChunk]

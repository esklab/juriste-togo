"""Modèles de données stricts (Pydantic) pour le corpus juridique structuré.

En RAG juridique, un chunk ne doit jamais être un simple morceau de texte brut :
il doit porter sa juridiction, sa hiérarchie normative, son chemin structurel
(Livre > Titre > Chapitre > Section) et sa citation officielle exacte.
"""

from __future__ import annotations

from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field, field_validator


class Jurisdiction(str, Enum):
    """Ordres juridiques applicables au Togo."""

    TOGO = "TOGO"
    OHADA = "OHADA"
    UEMOA = "UEMOA"
    CEDEAO = "CEDEAO"


class DocumentMetadata(BaseModel):
    """Métadonnées officielles d'un texte juridique source."""

    document_id: str = Field(..., description="Identifiant unique slugifié du document")
    title: str = Field(..., description="Intitulé officiel complet du Code, de la loi ou de l'Acte uniforme")
    short_title: str = Field(..., description="Nom court utilisé dans les citations compactes")
    jurisdiction: Jurisdiction = Field(..., description="Ordre juridique (TOGO, OHADA, UEMOA, CEDEAO)")
    norm_type: str = Field(
        default="Loi / Code",
        description="Type de norme (Constitution, Acte uniforme, Règlement, Code, Loi, Décret...)",
    )
    hierarchy_rank: int = Field(
        default=2,
        ge=1,
        le=5,
        description=(
            "Rang indicatif dans la hiérarchie des normes applicable au Togo : "
            "1=Constitution/Traités & Actes uniformes OHADA/Règlements UEMOA, "
            "2=Lois organiques/Codes/Lois ordinaires, 3=Décrets/Ordonnances, 4=Arrêtés/Circulaires"
        ),
    )
    adoption_date: Optional[str] = Field(
        default=None,
        description="Date d'adoption ou de promulgation au format YYYY-MM-DD si connue",
    )
    reference_number: Optional[str] = Field(
        default=None,
        description="Numéro officiel (ex: Loi n° 2021-012, Acte uniforme révisé du 15 décembre 2010)",
    )
    source_file: str = Field(..., description="Chemin relatif du fichier brut dans data/raw/")
    source_url: Optional[str] = Field(
        default=None,
        description="URL officielle de référence (Journal Officiel, OHADA, UEMOA...)",
    )
    is_test_fixture: bool = Field(
        default=False,
        description="True uniquement pour les fichiers d'exemple techniques (à ne pas indexer en production)",
    )


class StructuralContext(BaseModel):
    """Position hiérarchique exacte d'un article à l'intérieur d'un Code ou d'une loi."""

    livre: Optional[str] = None
    partie: Optional[str] = None
    titre: Optional[str] = None
    chapitre: Optional[str] = None
    section: Optional[str] = None
    sous_section: Optional[str] = None

    def breadcrumb(self) -> str:
        """Construit le fil d'Ariane juridique lisible (ex: Titre II > Chapitre I > Section 2)."""
        parts = [
            p
            for p in (
                self.livre,
                self.partie,
                self.titre,
                self.chapitre,
                self.section,
                self.sous_section,
            )
            if p
        ]
        return " > ".join(parts)


class LegalArticleChunk(BaseModel):
    """Unité atomique d'indexation RAG correspondant à un article de loi (ou une sous-partie)."""

    chunk_id: str = Field(..., description="Identifiant déterministe et unique du chunk")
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

    # Identification exacte de l'article
    article_number: str = Field(..., description="Numéro normalisé (ex: '1er', '42', '12 bis', 'L. 121-1')")
    article_label: str = Field(..., description="Libellé complet (ex: 'Article 42')")
    context_path: str = Field(default="", description="Fil d'Ariane Livre > Titre > Chapitre > Section")
    structural_context: StructuralContext = Field(default_factory=StructuralContext)

    # Citation officielle prête à l'affichage UI et à l'injection prompt
    citation: str = Field(..., description="Référence exacte affichée à l'utilisateur")

    # Contenu textuel
    content: str = Field(..., min_length=1, description="Texte verbatim nettoyé de l'article")
    embedding_text: str = Field(
        ...,
        min_length=1,
        description="Texte enrichi avec métadonnées contextuelles, utilisé pour calculer l'embedding",
    )

    # Traçabilité et pagination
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

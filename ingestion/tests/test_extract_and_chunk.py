"""Tests unitaires du parseur juridique (découpage par article et hiérarchie)."""

import unittest
from pathlib import Path

from src.extract_and_chunk import (
    RawPage,
    clean_page_text,
    parse_articles,
    process_single_file,
    split_long_article,
)


class TestLegalChunker(unittest.TestCase):
    def test_clean_hyphenation_and_page_noise(self) -> None:
        raw = "Journal Officiel de la République Togolaise\nL'obli-\ngation légale.\nPage 12 / 80\n- 12 -"
        cleaned = clean_page_text(raw)
        self.assertEqual(cleaned, "L'obligation légale.")

    def test_hierarchy_and_cross_reference_safety(self) -> None:
        sample = """
TITRE PREMIER
DISPOSITIONS GÉNÉRALES

CHAPITRE I : DU CHAMP D'APPLICATION

Article premier : Première règle applicable.
Article 2 du présent code ne doit pas couper cet article car il s'agit d'un renvoi.

Article 2 : Deuxième règle.

TITRE II : DU CONTRAT

Article 3 bis.- Règle spécifique.
"""
        articles = parse_articles([RawPage(page_number=1, text=sample)])
        self.assertEqual(len(articles), 3)

        self.assertEqual(articles[0].article_number, "1er")
        self.assertIn("Article 2 du présent code", articles[0].content)
        self.assertEqual(
            articles[0].context.breadcrumb(),
            "TITRE PREMIER : DISPOSITIONS GÉNÉRALES > CHAPITRE I : DU CHAMP D'APPLICATION",
        )

        self.assertEqual(articles[1].article_number, "2")
        self.assertEqual(articles[2].article_number, "3 bis")
        # Le changement de TITRE II doit avoir réinitialisé CHAPITRE I
        self.assertEqual(articles[2].context.breadcrumb(), "TITRE II : DU CONTRAT")

    def test_split_long_article_preserves_short_articles(self) -> None:
        short = "Un article normal tient en un seul bloc."
        self.assertEqual(split_long_article(short, max_chars=200), [short])

        long_text = "\n\n".join([f"Alinéa {i} : " + ("texte juridique " * 20) for i in range(1, 6)])
        parts = split_long_article(long_text, max_chars=500, overlap_chars=0)
        self.assertGreater(len(parts), 1)
        for part in parts:
            self.assertLessEqual(len(part), 500)

    def test_togolese_pdf_variants_compact_art_and_hierarchy(self) -> None:
        sample = """
18 juin 2021   JOURNAL OFFICIEL DE LA RÉPUBLIQUE TOGOLAISE   4
www.droit-afrique.com
Code foncier et domanial 12

TITRE I : DES DISPOSITIONS GÉNÉRALES
SOUS-TITRE I : DU RÉGIME FONCIER
CHAPITRE 1er : DE LA PROPRIÉTÉ
SECTION 1ère : DES PRINCIPES
PARAGRAPHE 1 : DE L'IMMATRICULATION

Art.1.- Le présent code détermine les règles applicables au domaine foncier.
Art.2.-Deuxième règle sans espace après le tiret.
"""
        articles = parse_articles([RawPage(page_number=4, text=sample)])
        self.assertEqual(len(articles), 2)
        self.assertEqual(articles[0].article_number, "1")
        self.assertEqual(
            articles[0].context.breadcrumb(),
            "TITRE I : DES DISPOSITIONS GÉNÉRALES > SOUS-TITRE I : DU RÉGIME FONCIER > "
            "CHAPITRE 1er : DE LA PROPRIÉTÉ > SECTION 1ère : DES PRINCIPES > "
            "PARAGRAPHE 1 : DE L'IMMATRICULATION",
        )
        self.assertEqual(articles[1].article_number, "2")
        self.assertEqual(articles[1].content, "Deuxième règle sans espace après le tiret.")

    def test_sample_fixtures_end_to_end(self) -> None:
        project_root = Path(__file__).resolve().parents[2]
        raw_dir = project_root / "data" / "raw"
        sample_file = raw_dir / "togo" / "exemple_code_travail_togo.txt"

        doc = process_single_file(sample_file, raw_dir=raw_dir, manifest={})
        self.assertEqual(doc.metadata.jurisdiction.value, "TOGO")
        self.assertEqual(doc.total_articles, 5)
        self.assertEqual([c.article_number for c in doc.chunks], ["1er", "2", "3", "3 bis", "4"])
        self.assertTrue(all(c.citation.startswith("[TOGO]") for c in doc.chunks))


if __name__ == "__main__":
    unittest.main()

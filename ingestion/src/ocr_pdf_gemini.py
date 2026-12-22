"""Transcription OCR fidèle des PDF juridiques scannés (images) via PyMuPDF + Gemini Vision.

Utile pour les documents officiels scannés sans couche texte (ex. Convention collective
interprofessionnelle du Togo déposée au Tribunal du travail de Lomé).
Produit un fichier `.txt` propre prêt pour relecture humaine (Section 9 Baolex)
avant découpage par `extract_and_chunk.py`.

Usage (depuis `ingestion/`):
    python -m src.ocr_pdf_gemini --input ../data/raw/togo/convention_collective.pdf --output ../data/raw/togo/convention_collective.txt
"""

from __future__ import annotations

import argparse
import os
import time
from pathlib import Path

from dotenv import load_dotenv

OCR_INSTRUCTION = """Transcris FIDÈLEMENT et MOT POUR MOT le texte juridique français visible sur cette image de page officielle.
Règles impératives :
- Conserve exactement les intitulés (TITRE, CHAPITRE, SECTION, Article premier, Article 2, etc.) en début de ligne.
- Conserve tous les chiffres, pourcentages, durées, barèmes et tableaux (formate les tableaux en lignes lisibles).
- Supprime les signatures manuscrites, paraphes, tampons circulaires de greffe et numéros de page isolés.
- N'invente, ne résume et ne corrige aucun texte : transcris uniquement ce qui est lisible sur la page.
- Si la page est quasiment blanche ou verso transparent, réponds exactement : [PAGE_VIDE]."""


def main() -> None:
    project_root = Path(__file__).resolve().parents[2]
    load_dotenv(project_root / ".env")
    load_dotenv(project_root / "web" / ".env.local", override=False)

    parser = argparse.ArgumentParser(description="OCR juridique haute précision via Gemini Vision.")
    parser.add_argument("--input", type=Path, required=True, help="Chemin du PDF scanné")
    parser.add_argument("--output", type=Path, required=True, help="Chemin du fichier .txt transcrit")
    parser.add_argument("--start-page", type=int, default=1, help="Première page (1-indexée)")
    parser.add_argument("--end-page", type=int, default=0, help="Dernière page (0 = jusqu'à la fin)")
    parser.add_argument("--dpi", type=int, default=180, help="Résolution de rendu (défaut: 180)")
    args = parser.parse_args()

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key or api_key.startswith("votre_"):
        raise SystemExit("[ERREUR] Renseignez GEMINI_API_KEY dans `.env` ou `web/.env.local`.")

    import fitz  # type: ignore
    from google import genai  # type: ignore
    from google.genai import types  # type: ignore

    model = os.getenv("GEMINI_CHAT_MODEL", "gemini-2.5-flash")
    client = genai.Client(api_key=api_key)

    pages_out: list[str] = []
    with fitz.open(args.input) as doc:
        total = len(doc)
        last = total if args.end_page <= 0 else min(args.end_page, total)
        print(f"[OCR] {args.input.name} : pages {args.start_page} à {last} / {total} (modèle={model})")

        for page_num in range(args.start_page, last + 1):
            page = doc[page_num - 1]
            pix = page.get_pixmap(dpi=args.dpi)
            png_bytes = pix.tobytes("png")

            for attempt in range(1, 5):
                try:
                    response = client.models.generate_content(
                        model=model,
                        contents=[
                            OCR_INSTRUCTION,
                            types.Part.from_bytes(data=png_bytes, mime_type="image/png"),
                        ],
                        config=types.GenerateContentConfig(temperature=0.0),
                    )
                    text = (response.text or "").strip()
                    if text and text != "[PAGE_VIDE]":
                        pages_out.append(text)
                    print(f"  [OK] Page {page_num}/{last} ({len(text)} caractères)")
                    break
                except Exception as exc:
                    if attempt == 4:
                        raise
                    wait = 2.0 * attempt
                    print(f"  [RETRY] Page {page_num} ({exc}) — pause {wait}s...")
                    time.sleep(wait)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("\n\n".join(pages_out) + "\n", encoding="utf-8")
    print(f"\n[TERMINE] Transcription écrite dans : {args.output}")


if __name__ == "__main__":
    main()

# Assistant Juridique IA — Droit Togolais & Communautaire (RAG)

Application web d'assistant juridique IA spécialisée **exclusivement** en droit togolais et en droit communautaire applicable au Togo (**OHADA**, **UEMOA**, **CEDEAO**), construite sur une architecture **RAG (Retrieval-Augmented Generation)** strictement sourcée et anti-hallucination.

## Architecture du dépôt

```text
juriste-togo-rag/
├── data/
│   ├── raw/            # Sources officielles brutes (PDF / TXT) classées par ordre juridique
│   │   ├── togo/       # Constitution, Codes et lois nationales togolaises
│   │   ├── ohada/      # Actes uniformes OHADA
│   │   ├── uemoa/      # Règlements et directives UEMOA
│   │   └── cedeao/     # Actes additionnels et protocoles CEDEAO
│   └── processed/      # Articles découpés en JSON structuré avec métadonnées
├── ingestion/
│   ├── sql/            # Migrations SQL Supabase (`pgvector`, recherche hybride RRF, RPC admin)
│   ├── src/            # Scripts Python (extraction, découpage par article, embeddings `google-genai`)
│   ├── tests/          # Tests unitaires du parseur juridique
│   └── requirements.txt
└── web/                # Application Next.js (App Router + TypeScript)
    └── src/
        ├── app/
        │   ├── page.tsx                  # Interface publique de chat + panneau de citations
        │   ├── admin/page.tsx            # Studio Admin sécurisé (import, aperçu, indexation, abrogation)
        │   └── api/
        │       ├── chat/route.ts         # Pipeline RAG hybride + prompt anti-hallucination
        │       ├── health/route.ts       # Diagnostic Supabase + compteur d'articles
        │       └── admin/                # Routes protégées (`app_metadata.role === "admin"`)
        ├── components/                   # Composants UI (Chat, SourcesPanel, AdminCorpusStudio)
        └── lib/                          # Clients Gemini/Supabase, chunker TS, auth admin, prompts
```

## Démarrage rapide

### 1. Clés d'environnement
Complétez `.env` (à la racine pour le pipeline Python) et `web/.env.local` (pour Next.js) avec :
- `GEMINI_API_KEY` (Google AI Studio)
- `SUPABASE_SERVICE_ROLE_KEY` (clé secrète serveur Supabase — nécessaire pour Python et l'espace `/admin`, **jamais** exposée au navigateur)

### 2. Créer un compte Administrateur pour `/admin`
1. Dans **Supabase Dashboard > Authentication > Users**, créez un utilisateur (email + mot de passe).
2. Attribuez-lui le rôle `admin` dans `raw_app_meta_data` via le **SQL Editor** :
```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
where email = 'votre-email-admin@domaine.tg';
```
*(L'autorisation lit exclusivement `app_metadata.role` — jamais `user_metadata`.)*

### 3. Lancer l'application Next.js (Node.js 20+ LTS)
```powershell
cd web
npm install
npm run dev
```
- **Chat juridique sourcé** : `http://localhost:3000`
- **Studio Admin du corpus** : `http://localhost:3000/admin`

### 4. Pipeline Python batch (optionnel pour gros volumes PDF, Python 3.11+)
```powershell
cd ingestion
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m src.extract_and_chunk
python -m src.index_embeddings
```

## Plan de construction

- [x] **Étape 1** : Audit et mise en place de l'arborescence (`data/`, `ingestion/`, `web/`).
- [x] **Étape 2** : Script Python d'extraction et de découpage des lois par article en JSON structuré.
- [x] **Étape 3** : Schéma SQL Supabase (`pgvector`) déployé et script d'indexation `google-genai`.
- [x] **Étape 4** : API Next.js de recherche hybride + génération sourcée anti-hallucination.
- [x] **Étape 5** : Interface de chat avec panneau latéral de citations + espace Admin sécurisé (`/admin`).

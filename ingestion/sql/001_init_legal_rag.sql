-- ============================================================================
-- Migration 001 : Schéma vectoriel Supabase (pgvector) + Recherche Hybride (RRF)
-- Projet : Assistant Juridique IA — Droit Togolais & Communautaire (OHADA, UEMOA, CEDEAO)
-- Conforme aux bonnes pratiques Supabase Security & Postgres Advisors.
-- ============================================================================

-- 1. Activer l'extension pgvector dans le schéma dédié `extensions` (évite l'alerte extension_in_public)
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- 2. Table principale des articles de loi indexés (1 ligne = 1 chunk validé)
create table if not exists public.legal_articles (
    chunk_id            text primary key,
    document_id         text not null,
    jurisdiction        text not null check (jurisdiction in ('TOGO', 'OHADA', 'UEMOA', 'CEDEAO')),
    norm_type           text not null,
    hierarchy_rank      smallint not null default 2 check (hierarchy_rank between 1 and 5),
    document_title      text not null,
    short_title         text not null,
    reference_number    text,
    adoption_date       date,
    source_file         text not null,
    source_url          text,
    is_test_fixture     boolean not null default false,

    -- Identification juridique exacte
    article_number      text not null,
    article_label       text not null,
    context_path        text not null default '',
    structural_context  jsonb not null default '{}'::jsonb,
    citation            text not null,

    -- Contenu verbatim & texte enrichi utilisé pour l'embedding
    content             text not null,
    embedding_text      text not null,

    -- Pagination et découpage éventuel des très longs articles
    page_start          integer,
    page_end            integer,
    char_count          integer not null check (char_count > 0),
    part_index          smallint not null default 1 check (part_index >= 1),
    part_total          smallint not null default 1 check (part_total >= 1),

    -- Vecteur Gemini (gemini-embedding-001 avec output_dimensionality = 768)
    -- 768 dimensions respecte la limite HNSW de pgvector (<= 2000) tout en conservant
    -- une très haute précision grâce à l'entraînement Matryoshka de Gemini.
    embedding           extensions.vector(768) not null,

    -- Colonne générée automatiquement pour la recherche plein texte en français (mots-clés / numéros d'articles)
    fts                 tsvector generated always as (
        setweight(to_tsvector('french', coalesce(citation, '')), 'A') ||
        setweight(to_tsvector('french', coalesce(article_label, '')), 'A') ||
        setweight(to_tsvector('french', coalesce(context_path, '')), 'B') ||
        setweight(to_tsvector('french', coalesce(content, '')), 'C')
    ) stored,

    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

-- 3. Trigger de mise à jour automatique de updated_at (search_path verrouillé)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists trg_legal_articles_updated_at on public.legal_articles;
create trigger trg_legal_articles_updated_at
before update on public.legal_articles
for each row
execute function public.set_updated_at();

-- 4. Index de performance (Vectoriel HNSW + Full-Text GIN + Filtres métadonnées)
create index if not exists idx_legal_articles_embedding_hnsw
    on public.legal_articles
    using hnsw (embedding extensions.vector_cosine_ops)
    with (m = 16, ef_construction = 64);

create index if not exists idx_legal_articles_fts_gin
    on public.legal_articles
    using gin (fts);

create index if not exists idx_legal_articles_jurisdiction
    on public.legal_articles (jurisdiction);

create index if not exists idx_legal_articles_document_id
    on public.legal_articles (document_id);

create index if not exists idx_legal_articles_test_fixture
    on public.legal_articles (is_test_fixture);

-- 5. Sécurité Row Level Security (RLS) + privilèges minimaux explicites
-- Lecture seule pour anon/authenticated (textes de loi publics), écriture réservée à service_role
alter table public.legal_articles enable row level security;

revoke insert, update, delete, truncate on public.legal_articles from anon, authenticated;
grant select on public.legal_articles to anon, authenticated;

drop policy if exists "Lecture publique des articles de loi" on public.legal_articles;
create policy "Lecture publique des articles de loi"
    on public.legal_articles
    for select
    to anon, authenticated
    using (true);

-- 6. Fonction RPC 1 : Recherche sémantique pure (similarité cosinus)
create or replace function public.match_legal_articles(
    query_embedding         extensions.vector(768),
    match_threshold         float default 0.45,
    match_count             int default 8,
    filter_jurisdictions    text[] default null,
    include_test_fixtures   boolean default false
)
returns table (
    chunk_id            text,
    document_id         text,
    jurisdiction        text,
    norm_type           text,
    hierarchy_rank      smallint,
    document_title      text,
    short_title         text,
    reference_number    text,
    adoption_date       date,
    source_url          text,
    article_number      text,
    article_label       text,
    context_path        text,
    citation            text,
    content             text,
    page_start          integer,
    page_end            integer,
    similarity          float
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
    select
        la.chunk_id,
        la.document_id,
        la.jurisdiction,
        la.norm_type,
        la.hierarchy_rank,
        la.document_title,
        la.short_title,
        la.reference_number,
        la.adoption_date,
        la.source_url,
        la.article_number,
        la.article_label,
        la.context_path,
        la.citation,
        la.content,
        la.page_start,
        la.page_end,
        (1 - (la.embedding <=> query_embedding))::float as similarity
    from public.legal_articles la
    where
        (include_test_fixtures or la.is_test_fixture = false)
        and (filter_jurisdictions is null or la.jurisdiction = any(filter_jurisdictions))
        and (1 - (la.embedding <=> query_embedding)) >= match_threshold
    order by la.embedding <=> query_embedding asc
    limit match_count;
$$;

-- 7. Fonction RPC 2 (Recommandée) : Recherche Hybride (Vectoriel + Plein texte français via RRF)
-- Combine le sens juridique global (pgvector) et les correspondances exactes (numéros d'articles, sigles RCCM/OHADA)
create or replace function public.hybrid_search_legal_articles(
    query_text              text,
    query_embedding         extensions.vector(768),
    match_count             int default 8,
    min_similarity          float default 0.35,
    filter_jurisdictions    text[] default null,
    include_test_fixtures   boolean default false,
    full_text_weight        float default 1.0,
    semantic_weight         float default 1.5,
    rrf_k                   int default 60
)
returns table (
    chunk_id            text,
    document_id         text,
    jurisdiction        text,
    norm_type           text,
    hierarchy_rank      smallint,
    document_title      text,
    short_title         text,
    reference_number    text,
    adoption_date       date,
    source_url          text,
    article_number      text,
    article_label       text,
    context_path        text,
    citation            text,
    content             text,
    page_start          integer,
    page_end            integer,
    similarity          float,
    fts_rank            float,
    rrf_score           float
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
    with semantic as (
        select
            la.chunk_id,
            row_number() over (order by la.embedding <=> query_embedding asc) as rank_ix
        from public.legal_articles la
        where
            (include_test_fixtures or la.is_test_fixture = false)
            and (filter_jurisdictions is null or la.jurisdiction = any(filter_jurisdictions))
            and (1 - (la.embedding <=> query_embedding)) >= min_similarity
        order by la.embedding <=> query_embedding asc
        limit greatest(match_count * 3, 20)
    ),
    full_text as (
        select
            la.chunk_id,
            ts_rank_cd(la.fts, websearch_to_tsquery('french', query_text))::float as fts_rank,
            row_number() over (
                order by ts_rank_cd(la.fts, websearch_to_tsquery('french', query_text)) desc
            ) as rank_ix
        from public.legal_articles la
        where
            (include_test_fixtures or la.is_test_fixture = false)
            and (filter_jurisdictions is null or la.jurisdiction = any(filter_jurisdictions))
            and la.fts @@ websearch_to_tsquery('french', query_text)
        order by fts_rank desc
        limit greatest(match_count * 3, 20)
    ),
    combined as (
        select
            coalesce(s.chunk_id, f.chunk_id) as chunk_id,
            coalesce(f.fts_rank, 0.0)::float as fts_rank,
            (
                coalesce(semantic_weight / (rrf_k + s.rank_ix), 0.0) +
                coalesce(full_text_weight / (rrf_k + f.rank_ix), 0.0)
            )::float as rrf_score
        from semantic s
        full outer join full_text f on s.chunk_id = f.chunk_id
    )
    select
        la.chunk_id,
        la.document_id,
        la.jurisdiction,
        la.norm_type,
        la.hierarchy_rank,
        la.document_title,
        la.short_title,
        la.reference_number,
        la.adoption_date,
        la.source_url,
        la.article_number,
        la.article_label,
        la.context_path,
        la.citation,
        la.content,
        la.page_start,
        la.page_end,
        (1 - (la.embedding <=> query_embedding))::float as similarity,
        c.fts_rank,
        c.rrf_score
    from combined c
    join public.legal_articles la on la.chunk_id = c.chunk_id
    order by c.rrf_score desc, similarity desc, la.hierarchy_rank asc
    limit match_count;
$$;

grant execute on function public.match_legal_articles(extensions.vector, float, int, text[], boolean) to anon, authenticated;
grant execute on function public.hybrid_search_legal_articles(text, extensions.vector, int, float, text[], boolean, float, float, int) to anon, authenticated;

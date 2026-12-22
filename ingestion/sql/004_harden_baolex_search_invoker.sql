-- ============================================================================
-- Migration 004 : Durcissement SECURITY INVOKER sur hybrid_search_legal_articles
-- Ajoute `origin_name` public sur `sources_documents` pour que la recherche
-- n'ait jamais besoin de SECURITY DEFINER ni d'accéder à `sources_register`.
-- En mode `link_only` (F14), aucun texte intégral non autorisé n'est stocké
-- dans `legal_articles.content` (uniquement la référence / notice courte <= 300 car.).
-- ============================================================================

alter table public.sources_documents
    add column if not exists origin_name text not null default '';

drop policy if exists "Lecture publique des passages actifs full_text" on public.legal_articles;
create policy "Lecture publique des passages de documents actifs"
    on public.legal_articles
    for select
    to anon, authenticated
    using (
        exists (
            select 1
            from public.sources_documents sd
            where sd.document_id = legal_articles.document_id
              and sd.is_active = true
        )
    );

create or replace function public.hybrid_search_legal_articles(
    query_text              text,
    query_embedding         extensions.vector(768),
    match_count             int default 8,
    min_similarity          float default 0.35,
    filter_jurisdictions    text[] default null,
    include_test_fixtures   boolean default false,
    full_text_weight        float default 1.0,
    semantic_weight         float default 1.5,
    rrf_k                   int default 60,
    filter_domains          text[] default null,
    filter_modules          text[] default null
)
returns table (
    chunk_id            text,
    document_id         text,
    jurisdiction        text,
    domain              text,
    module              text,
    norm_type           text,
    hierarchy_rank      smallint,
    document_title      text,
    short_title         text,
    reference_number    text,
    adoption_date       date,
    effective_date      date,
    status              text,
    version_label       text,
    access_mode         text,
    origin_name         text,
    origin_url          text,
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
    with eligible as (
        select
            la.*,
            sd.domain as doc_domain,
            sd.module as doc_module,
            sd.effective_date as doc_effective_date,
            sd.status as doc_status,
            sd.version_label as doc_version_label,
            sd.access_mode as doc_access_mode,
            sd.origin_name as doc_origin_name,
            sd.source_url as doc_origin_url
        from public.legal_articles la
        join public.sources_documents sd on sd.document_id = la.document_id
        where
            sd.is_active = true
            and (include_test_fixtures or sd.is_test_fixture = false)
            and (filter_jurisdictions is null or sd.jurisdiction = any(filter_jurisdictions))
            and (filter_domains is null or sd.domain = any(filter_domains))
            and (filter_modules is null or sd.module = any(filter_modules))
    ),
    semantic as (
        select
            e.chunk_id,
            row_number() over (order by e.embedding <=> query_embedding asc) as rank_ix
        from eligible e
        where (1 - (e.embedding <=> query_embedding)) >= min_similarity
        order by e.embedding <=> query_embedding asc
        limit greatest(match_count * 3, 20)
    ),
    full_text as (
        select
            e.chunk_id,
            ts_rank_cd(e.fts, websearch_to_tsquery('french', query_text))::float as fts_rank,
            row_number() over (
                order by ts_rank_cd(e.fts, websearch_to_tsquery('french', query_text)) desc
            ) as rank_ix
        from eligible e
        where e.fts @@ websearch_to_tsquery('french', query_text)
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
        e.chunk_id,
        e.document_id,
        e.jurisdiction,
        e.doc_domain as domain,
        e.doc_module as module,
        e.norm_type,
        e.hierarchy_rank,
        e.document_title,
        e.short_title,
        e.reference_number,
        e.adoption_date,
        e.doc_effective_date as effective_date,
        e.doc_status as status,
        e.doc_version_label as version_label,
        e.doc_access_mode as access_mode,
        e.doc_origin_name as origin_name,
        e.doc_origin_url as origin_url,
        coalesce(e.source_url, e.doc_origin_url) as source_url,
        e.article_number,
        e.article_label,
        e.context_path,
        e.citation,
        case
            when e.doc_access_mode = 'link_only' then
                left(e.content, 300)
            else
                e.content
        end as content,
        e.page_start,
        e.page_end,
        (1 - (e.embedding <=> query_embedding))::float as similarity,
        c.fts_rank,
        c.rrf_score
    from combined c
    join eligible e on e.chunk_id = c.chunk_id
    order by c.rrf_score desc, similarity desc, e.hierarchy_rank asc
    limit match_count;
$$;

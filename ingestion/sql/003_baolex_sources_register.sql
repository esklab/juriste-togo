-- ============================================================================
-- Migration 003 : Fondation Baolex v1.0 — Registre des sources (F15),
-- Mode d'accès full_text/link_only (F14), Module jurisprudence activable (F17),
-- Statut juridique (en_vigueur/modifie/abroge) et Journal d'audit (Section 14).
-- ============================================================================

-- 1. Table maître des documents sources (textes officiels & jurisprudence)
create table if not exists public.sources_documents (
    document_id         text primary key,
    jurisdiction        text not null check (jurisdiction in ('TOGO', 'OHADA', 'UEMOA', 'CEDEAO')),
    domain              text not null default 'affaires' check (domain in ('affaires', 'travail', 'autre')),
    module              text not null default 'legislation' check (module in ('legislation', 'jurisprudence')),
    norm_type           text not null,
    hierarchy_rank      smallint not null default 2 check (hierarchy_rank between 1 and 5),
    document_title      text not null,
    short_title         text not null,
    reference_number    text,
    adoption_date       date,
    effective_date      date,
    status              text not null default 'en_vigueur'
                        check (status in ('en_vigueur', 'modifie', 'abroge', 'en_attente_verification')),
    version_label       text not null default 'v1',
    access_mode         text not null default 'full_text'
                        check (access_mode in ('full_text', 'link_only')),
    is_active           boolean not null default true,
    is_test_fixture     boolean not null default false,
    source_file         text not null,
    source_url          text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

drop trigger if exists trg_sources_documents_updated_at on public.sources_documents;
create trigger trg_sources_documents_updated_at
before update on public.sources_documents
for each row
execute function public.set_updated_at();

create index if not exists idx_sources_documents_active_module
    on public.sources_documents (is_active, module, domain, jurisdiction);

create index if not exists idx_sources_documents_status
    on public.sources_documents (status);

-- 2. Table F15 : Registre des sources obligatoire (droits & traçabilité de collecte)
create table if not exists public.sources_register (
    document_id         text primary key references public.sources_documents(document_id) on delete cascade,
    origin_name         text not null check (length(trim(origin_name)) >= 2),
    origin_url          text not null check (origin_url ~* '^https?://'),
    collected_at        date not null,
    acquisition_mode    text not null check (
                            acquisition_mode in (
                                'manuel',
                                'accord_ecrit',
                                'licence',
                                'domaine_public_officiel'
                            )
                        ),
    rights_holder       text not null check (length(trim(rights_holder)) >= 2),
    usage_terms         text not null check (length(trim(usage_terms)) >= 5),
    authorization_proof text not null check (length(trim(authorization_proof)) >= 3),
    verified_by         text not null check (length(trim(verified_by)) >= 2),
    verified_at         date not null,
    notes               text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

drop trigger if exists trg_sources_register_updated_at on public.sources_register;
create trigger trg_sources_register_updated_at
before update on public.sources_register
for each row
execute function public.set_updated_at();

-- 3. Table d'audit administrateur (Section 11 & 14)
create table if not exists public.audit_logs (
    id                  bigint generated always as identity primary key,
    actor_id            uuid,
    actor_email         text not null,
    action              text not null,
    target_type         text not null,
    target_id           text not null,
    details             jsonb not null default '{}'::jsonb,
    created_at          timestamptz not null default now()
);

create index if not exists idx_audit_logs_created_at
    on public.audit_logs (created_at desc);

-- 4. Lier `legal_articles` (passages) à `sources_documents` et imposer F15 en base
do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conname = 'fk_legal_articles_source_document'
          and conrelid = 'public.legal_articles'::regclass
    ) then
        alter table public.legal_articles
            add constraint fk_legal_articles_source_document
            foreign key (document_id)
            references public.sources_documents(document_id)
            on delete cascade;
    end if;
end;
$$;

create or replace function public.enforce_sources_register_before_passage()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
    if not exists (
        select 1 from public.sources_register sr
        where sr.document_id = new.document_id
    ) then
        raise exception 'Import bloqué (F15) : aucune fiche complète dans sources_register pour document_id=%', new.document_id;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_enforce_sources_register on public.legal_articles;
create trigger trg_enforce_sources_register
before insert or update on public.legal_articles
for each row
execute function public.enforce_sources_register_before_passage();

-- 5. RLS & privilèges stricts sur les nouvelles tables
alter table public.sources_documents enable row level security;
alter table public.sources_register enable row level security;
alter table public.audit_logs enable row level security;

-- `sources_documents` : lecture publique uniquement des documents actifs
revoke all on public.sources_documents from anon, authenticated;
grant select on public.sources_documents to anon, authenticated;

drop policy if exists "Lecture publique des documents actifs" on public.sources_documents;
create policy "Lecture publique des documents actifs"
    on public.sources_documents
    for select
    to anon, authenticated
    using (is_active = true);

-- `sources_register` & `audit_logs` : strictement réservés au backend serveur (service_role)
revoke all on public.sources_register from anon, authenticated;
revoke all on public.audit_logs from anon, authenticated;

-- Durcir la lecture de `legal_articles` : ne jamais exposer de passage d'un document désactivé
-- ou en mode `link_only` en lecture directe REST (les résultats link_only passent par la RPC tronquée)
drop policy if exists "Lecture publique des articles de loi" on public.legal_articles;
create policy "Lecture publique des passages actifs full_text"
    on public.legal_articles
    for select
    to anon, authenticated
    using (
        exists (
            select 1
            from public.sources_documents sd
            where sd.document_id = legal_articles.document_id
              and sd.is_active = true
              and sd.access_mode = 'full_text'
        )
    );

-- 6. Remplacer `hybrid_search_legal_articles` pour supporter F14 (`link_only`),
-- F17 (`is_active`, `module`), `domain`, `status` et `effective_date`.
-- Utilisation de SECURITY DEFINER contrôlé uniquement pour lire le lien d'origine
-- et les métadonnées link_only SANS jamais exposer de texte non autorisé ni `authorization_proof`.
drop function if exists public.hybrid_search_legal_articles(text, extensions.vector, int, float, text[], boolean, float, float, int);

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
security definer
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
            sr.origin_name as reg_origin_name,
            sr.origin_url as reg_origin_url
        from public.legal_articles la
        join public.sources_documents sd on sd.document_id = la.document_id
        join public.sources_register sr on sr.document_id = la.document_id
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
        e.reg_origin_name as origin_name,
        e.reg_origin_url as origin_url,
        coalesce(e.source_url, e.reg_origin_url) as source_url,
        e.article_number,
        e.article_label,
        e.context_path,
        e.citation,
        -- F14 : en mode link_only, on ne renvoie jamais de texte intégral non autorisé
        case
            when e.doc_access_mode = 'link_only' then
                left(e.content, 240)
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

revoke all on function public.hybrid_search_legal_articles(
    text, extensions.vector, int, float, text[], boolean, float, float, int, text[], text[]
) from public;
grant execute on function public.hybrid_search_legal_articles(
    text, extensions.vector, int, float, text[], boolean, float, float, int, text[], text[]
) to anon, authenticated, service_role;

-- 7. Mettre à jour `list_indexed_documents()` pour le tableau de bord Admin Baolex
drop function if exists public.list_indexed_documents();

create or replace function public.list_indexed_documents()
returns table (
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
    is_active           boolean,
    is_test_fixture     boolean,
    source_file         text,
    source_url          text,
    origin_name         text,
    origin_url          text,
    acquisition_mode    text,
    rights_holder       text,
    verified_by         text,
    verified_at         date,
    article_count       bigint,
    total_chars         bigint,
    last_updated_at     timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
    select
        sd.document_id,
        sd.jurisdiction,
        sd.domain,
        sd.module,
        sd.norm_type,
        sd.hierarchy_rank,
        sd.document_title,
        sd.short_title,
        sd.reference_number,
        sd.adoption_date,
        sd.effective_date,
        sd.status,
        sd.version_label,
        sd.access_mode,
        sd.is_active,
        sd.is_test_fixture,
        sd.source_file,
        sd.source_url,
        sr.origin_name,
        sr.origin_url,
        sr.acquisition_mode,
        sr.rights_holder,
        sr.verified_by,
        sr.verified_at,
        count(la.chunk_id)::bigint              as article_count,
        coalesce(sum(la.char_count), 0)::bigint as total_chars,
        greatest(sd.updated_at, coalesce(max(la.updated_at), sd.updated_at)) as last_updated_at
    from public.sources_documents sd
    left join public.sources_register sr on sr.document_id = sd.document_id
    left join public.legal_articles la on la.document_id = sd.document_id
    group by sd.document_id, sr.document_id
    order by last_updated_at desc;
$$;

revoke all on function public.list_indexed_documents() from public, anon, authenticated;
grant execute on function public.list_indexed_documents() to service_role;

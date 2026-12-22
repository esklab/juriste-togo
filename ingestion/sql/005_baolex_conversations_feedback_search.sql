-- ============================================================================
-- Migration 005 : Baolex Lot 2 — Historique (F5), Retours qualité (F7),
-- Suivi du coût IA (Section 2 & 11) et Recherche directe dans les textes (F6).
-- ============================================================================

-- 1. Table `conversations` (F5)
create table if not exists public.conversations (
    id          uuid primary key default gen_random_uuid(),
    user_id     uuid not null references auth.users(id) on delete cascade,
    title       text not null default 'Nouvelle recherche',
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

drop trigger if exists trg_conversations_updated_at on public.conversations;
create trigger trg_conversations_updated_at
before update on public.conversations
for each row
execute function public.set_updated_at();

create index if not exists idx_conversations_user_updated
    on public.conversations (user_id, updated_at desc);

-- 2. Table `messages` (F5 + coût IA & latence)
create table if not exists public.messages (
    id                  uuid primary key default gen_random_uuid(),
    conversation_id     uuid not null references public.conversations(id) on delete cascade,
    user_id             uuid not null references auth.users(id) on delete cascade,
    role                text not null check (role in ('user', 'assistant')),
    content             text not null,
    grounded            boolean,
    model_used          text,
    prompt_tokens       integer not null default 0,
    output_tokens       integer not null default 0,
    estimated_cost_fcfa numeric(10, 4) not null default 0,
    latency_ms          integer,
    created_at          timestamptz not null default now()
);

create index if not exists idx_messages_conversation_created
    on public.messages (conversation_id, created_at asc);

create index if not exists idx_messages_user_created
    on public.messages (user_id, created_at desc);

-- 3. Table `citations` (liaison message <-> passages retrouvés)
create table if not exists public.citations (
    id          bigint generated always as identity primary key,
    message_id  uuid not null references public.messages(id) on delete cascade,
    user_id     uuid not null references auth.users(id) on delete cascade,
    chunk_id    text not null references public.legal_articles(chunk_id) on delete cascade,
    source_tag  text not null,
    was_cited   boolean not null default false,
    similarity  float not null default 0,
    created_at  timestamptz not null default now()
);

create index if not exists idx_citations_message_id on public.citations (message_id);
create index if not exists idx_citations_chunk_id on public.citations (chunk_id);
create index if not exists idx_citations_user_id on public.citations (user_id);

-- 4. Table `feedback` (F7 : utile / incorrect + file de relecture juristes)
create table if not exists public.feedback (
    id                  uuid primary key default gen_random_uuid(),
    message_id          uuid references public.messages(id) on delete set null,
    user_id             uuid references auth.users(id) on delete set null,
    question_text       text not null,
    answer_text         text not null,
    sources_snapshot    jsonb not null default '[]'::jsonb,
    rating              text not null check (rating in ('useful', 'incorrect')),
    comment             text,
    reviewed_by         uuid references auth.users(id) on delete set null,
    proposed_correction text,
    review_status       text not null default 'pending'
                        check (review_status in ('pending', 'reviewed', 'resolved')),
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

drop trigger if exists trg_feedback_updated_at on public.feedback;
create trigger trg_feedback_updated_at
before update on public.feedback
for each row
execute function public.set_updated_at();

create index if not exists idx_feedback_status_created
    on public.feedback (review_status, created_at desc);

create index if not exists idx_feedback_user_created
    on public.feedback (user_id, created_at desc);

-- 5. Table `usage_logs` (suivi requêtes + coût IA par utilisateur / jour)
create table if not exists public.usage_logs (
    id                  bigint generated always as identity primary key,
    user_id             uuid references auth.users(id) on delete set null,
    usage_date          date not null default current_date,
    model_used          text not null,
    prompt_tokens       integer not null default 0,
    output_tokens       integer not null default 0,
    estimated_cost_fcfa numeric(10, 4) not null default 0,
    latency_ms          integer,
    grounded            boolean not null default false,
    created_at          timestamptz not null default now()
);

create index if not exists idx_usage_logs_user_date
    on public.usage_logs (user_id, usage_date desc);

create index if not exists idx_usage_logs_date
    on public.usage_logs (usage_date desc);

-- 6. RLS strict par utilisateur (Section 14 : cloisonnement par ligne)
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.citations enable row level security;
alter table public.feedback enable row level security;
alter table public.usage_logs enable row level security;

-- `conversations`
revoke all on public.conversations from anon;
grant select, insert, update, delete on public.conversations to authenticated;

drop policy if exists "Utilisateur lit ses conversations" on public.conversations;
create policy "Utilisateur lit ses conversations"
    on public.conversations for select to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Utilisateur cree ses conversations" on public.conversations;
create policy "Utilisateur cree ses conversations"
    on public.conversations for insert to authenticated
    with check ((select auth.uid()) = user_id);

drop policy if exists "Utilisateur modifie ses conversations" on public.conversations;
create policy "Utilisateur modifie ses conversations"
    on public.conversations for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

drop policy if exists "Utilisateur supprime ses conversations" on public.conversations;
create policy "Utilisateur supprime ses conversations"
    on public.conversations for delete to authenticated
    using ((select auth.uid()) = user_id);

-- `messages`
revoke all on public.messages from anon;
grant select, insert on public.messages to authenticated;

drop policy if exists "Utilisateur lit ses messages" on public.messages;
create policy "Utilisateur lit ses messages"
    on public.messages for select to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Utilisateur insere ses messages" on public.messages;
create policy "Utilisateur insere ses messages"
    on public.messages for insert to authenticated
    with check ((select auth.uid()) = user_id);

-- `citations`
revoke all on public.citations from anon;
grant select, insert on public.citations to authenticated;

drop policy if exists "Utilisateur lit ses citations" on public.citations;
create policy "Utilisateur lit ses citations"
    on public.citations for select to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Utilisateur insere ses citations" on public.citations;
create policy "Utilisateur insere ses citations"
    on public.citations for insert to authenticated
    with check ((select auth.uid()) = user_id);

-- `feedback` : un utilisateur connecté lit ses propres retours ; les écritures passent par /api/feedback
revoke all on public.feedback from anon;
grant select on public.feedback to authenticated;

drop policy if exists "Utilisateur lit ses propres retours" on public.feedback;
create policy "Utilisateur lit ses propres retours"
    on public.feedback for select to authenticated
    using ((select auth.uid()) = user_id);

-- `usage_logs` : lecture de son propre historique de consommation uniquement
revoke all on public.usage_logs from anon;
grant select on public.usage_logs to authenticated;

drop policy if exists "Utilisateur lit sa consommation" on public.usage_logs;
create policy "Utilisateur lit sa consommation"
    on public.usage_logs for select to authenticated
    using ((select auth.uid()) = user_id);

-- 7. RPC F6 : Recherche directe dans les textes (sans IA, par mot-clé et/ou numéro d'article)
create or replace function public.search_legal_passages(
    query_text              text default null,
    filter_article_number   text default null,
    filter_jurisdictions    text[] default null,
    filter_domains          text[] default null,
    filter_modules          text[] default null,
    filter_document_id      text default null,
    include_test_fixtures   boolean default false,
    result_limit            int default 25,
    result_offset           int default 0
)
returns table (
    chunk_id            text,
    document_id         text,
    jurisdiction        text,
    domain              text,
    module              text,
    norm_type           text,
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
    article_number      text,
    article_label       text,
    context_path        text,
    citation            text,
    content             text,
    page_start          integer,
    page_end            integer,
    rank_score          float
)
language sql
stable
security invoker
set search_path = public
as $$
    select
        la.chunk_id,
        la.document_id,
        la.jurisdiction,
        sd.domain,
        sd.module,
        la.norm_type,
        la.document_title,
        la.short_title,
        la.reference_number,
        la.adoption_date,
        sd.effective_date,
        sd.status,
        sd.version_label,
        sd.access_mode,
        sd.origin_name,
        coalesce(la.source_url, sd.source_url) as origin_url,
        la.article_number,
        la.article_label,
        la.context_path,
        la.citation,
        case
            when sd.access_mode = 'link_only' then left(la.content, 300)
            else la.content
        end as content,
        la.page_start,
        la.page_end,
        case
            when nullif(trim(coalesce(query_text, '')), '') is not null
                 and la.fts @@ websearch_to_tsquery('french', trim(query_text))
            then ts_rank_cd(la.fts, websearch_to_tsquery('french', trim(query_text)))::float
            else 0.0::float
        end as rank_score
    from public.legal_articles la
    join public.sources_documents sd on sd.document_id = la.document_id
    where
        sd.is_active = true
        and (include_test_fixtures or sd.is_test_fixture = false)
        and (filter_jurisdictions is null or sd.jurisdiction = any(filter_jurisdictions))
        and (filter_domains is null or sd.domain = any(filter_domains))
        and (filter_modules is null or sd.module = any(filter_modules))
        and (filter_document_id is null or la.document_id = filter_document_id)
        and (
            nullif(trim(coalesce(filter_article_number, '')), '') is null
            or lower(la.article_number) like '%' || lower(trim(filter_article_number)) || '%'
            or lower(la.article_label) like '%' || lower(trim(filter_article_number)) || '%'
        )
        and (
            nullif(trim(coalesce(query_text, '')), '') is null
            or la.fts @@ websearch_to_tsquery('french', trim(query_text))
            or la.content ilike '%' || trim(query_text) || '%'
            or la.citation ilike '%' || trim(query_text) || '%'
        )
    order by rank_score desc, sd.hierarchy_rank asc, la.document_id asc, la.chunk_id asc
    limit greatest(1, least(result_limit, 50))
    offset greatest(0, result_offset);
$$;

revoke all on function public.search_legal_passages(
    text, text, text[], text[], text[], text, boolean, int, int
) from public;
grant execute on function public.search_legal_passages(
    text, text, text[], text[], text[], text, boolean, int, int
) to anon, authenticated, service_role;

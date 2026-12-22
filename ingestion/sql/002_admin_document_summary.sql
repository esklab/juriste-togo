-- ============================================================================
-- Migration 002 : Fonction RPC d'inventaire du corpus réservée à l'espace Admin
-- Permet au tableau de bord /admin de lister efficacement les textes indexés
-- sans charger tous les vecteurs ni tout le texte des articles.
-- ============================================================================

create or replace function public.list_indexed_documents()
returns table (
    document_id         text,
    jurisdiction        text,
    norm_type           text,
    hierarchy_rank      smallint,
    document_title      text,
    short_title         text,
    reference_number    text,
    adoption_date       date,
    source_file         text,
    source_url          text,
    is_test_fixture     boolean,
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
        la.document_id,
        max(la.jurisdiction)        as jurisdiction,
        max(la.norm_type)           as norm_type,
        min(la.hierarchy_rank)      as hierarchy_rank,
        max(la.document_title)      as document_title,
        max(la.short_title)         as short_title,
        max(la.reference_number)    as reference_number,
        max(la.adoption_date)       as adoption_date,
        max(la.source_file)         as source_file,
        max(la.source_url)          as source_url,
        bool_or(la.is_test_fixture) as is_test_fixture,
        count(*)::bigint            as article_count,
        sum(la.char_count)::bigint  as total_chars,
        max(la.updated_at)          as last_updated_at
    from public.legal_articles la
    group by la.document_id
    order by max(la.updated_at) desc;
$$;

-- Accès strictement restreint au backend serveur (service_role) après vérification admin
revoke all on function public.list_indexed_documents() from public, anon, authenticated;
grant execute on function public.list_indexed_documents() to service_role;

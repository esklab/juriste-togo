-- ============================================================================
-- Migration 006 : Baolex Lot 3 — Profils utilisateurs (F1), Plans & Quotas en base (F8),
-- Abonnements (F9/Section 15) et suivi anonyme de l'essai visiteur.
-- ============================================================================

-- 1. Table `profiles` (complément de `auth.users`)
create table if not exists public.profiles (
    id          uuid primary key references auth.users(id) on delete cascade,
    email       text not null,
    full_name   text,
    country     text not null default 'Togo',
    profession  text,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
before update on public.profiles
for each row
execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.profiles (id, email, full_name)
    values (
        new.id,
        coalesce(new.email, ''),
        coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created_baolex on auth.users;
create trigger on_auth_user_created_baolex
after insert on auth.users
for each row
execute function public.handle_new_auth_user();

-- 2. Table `plans` (Section 15 : plans et quotas stockés en base, jamais codés en dur)
create table if not exists public.plans (
    code                    text primary key,
    name                    text not null,
    description             text not null,
    price_fcfa              integer not null check (price_fcfa >= 0),
    currency                text not null default 'XOF',
    billing_period          text not null default 'monthly'
                            check (billing_period in ('free', 'monthly', 'yearly')),
    daily_question_limit    integer not null check (daily_question_limit > 0),
    daily_doc_check_limit   integer not null check (daily_doc_check_limit >= 0),
    can_export_pdf          boolean not null default false,
    features                jsonb not null default '[]'::jsonb,
    sort_order              smallint not null default 1,
    is_active               boolean not null default true,
    created_at              timestamptz not null default now(),
    updated_at              timestamptz not null default now()
);

drop trigger if exists trg_plans_updated_at on public.plans;
create trigger trg_plans_updated_at
before update on public.plans
for each row
execute function public.set_updated_at();

insert into public.plans (
    code, name, description, price_fcfa, currency, billing_period,
    daily_question_limit, daily_doc_check_limit, can_export_pdf, features, sort_order, is_active
)
values
    (
        'free',
        'Gratuit',
        'Pour découvrir Baolex et effectuer vos premières recherches sourcées.',
        0,
        'XOF',
        'free',
        5,
        1,
        false,
        '["5 questions juridiques par jour", "Citations exactes OHADA & Togo", "Recherche directe dans les textes", "1 vérification de document par jour", "Historique des conversations"]'::jsonb,
        1,
        true
    ),
    (
        'student',
        'Étudiant & Chercheur',
        'Idéal pour les étudiants en droit, chercheurs et élèves-avocats.',
        3000,
        'XOF',
        'monthly',
        30,
        5,
        true,
        '["30 questions juridiques par jour", "5 vérifications de documents par jour", "Export PDF propre avec citations", "Historique complet et recherche avancée", "Accès prioritaire aux nouveaux textes"]'::jsonb,
        2,
        true
    ),
    (
        'pro',
        'Professionnel & Cabinet',
        'Conçu pour les avocats, juristes d''entreprise, RH et dirigeants.',
        12000,
        'XOF',
        'monthly',
        200,
        30,
        true,
        '["200 questions juridiques par jour", "30 vérifications de contrats/statuts par jour", "Export PDF sourcé illimité", "Accès complet OHADA, Togo et jurisprudence active", "Support prioritaire"]'::jsonb,
        3,
        true
    )
on conflict (code) do update set
    name = excluded.name,
    description = excluded.description,
    price_fcfa = excluded.price_fcfa,
    daily_question_limit = excluded.daily_question_limit,
    daily_doc_check_limit = excluded.daily_doc_check_limit,
    can_export_pdf = excluded.can_export_pdf,
    features = excluded.features,
    sort_order = excluded.sort_order,
    is_active = excluded.is_active;

-- 3. Table `subscriptions` (F8 & F9)
create table if not exists public.subscriptions (
    id                  uuid primary key default gen_random_uuid(),
    user_id             uuid not null references auth.users(id) on delete cascade,
    plan_code           text not null references public.plans(code),
    status              text not null default 'active'
                        check (status in ('active', 'past_due', 'canceled', 'expired', 'pending')),
    starts_at           timestamptz not null default now(),
    expires_at          timestamptz,
    payment_provider    text,
    provider_reference  text,
    created_at          timestamptz not null default now(),
    updated_at          timestamptz not null default now()
);

drop trigger if exists trg_subscriptions_updated_at on public.subscriptions;
create trigger trg_subscriptions_updated_at
before update on public.subscriptions
for each row
execute function public.set_updated_at();

create index if not exists idx_subscriptions_user_status
    on public.subscriptions (user_id, status, expires_at desc);

-- 4. Suivi anonyme (hash SHA-256) pour l'essai limité visiteur (Section 3)
create table if not exists public.visitor_daily_usage (
    visitor_hash    text not null,
    usage_date      date not null default current_date,
    request_count   integer not null default 1 check (request_count >= 0),
    doc_check_count integer not null default 0 check (doc_check_count >= 0),
    updated_at      timestamptz not null default now(),
    primary key (visitor_hash, usage_date)
);

-- 5. Suivi quotidien distinct pour F16 (vérification de documents) dans `usage_logs`
alter table public.usage_logs
    add column if not exists action_type text not null default 'chat'
    check (action_type in ('chat', 'doc_check'));

-- 6. RLS & Privilèges stricts
alter table public.profiles enable row level security;
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.visitor_daily_usage enable row level security;

-- `profiles`
revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;

drop policy if exists "Utilisateur lit son profil" on public.profiles;
create policy "Utilisateur lit son profil"
    on public.profiles for select to authenticated
    using ((select auth.uid()) = id);

drop policy if exists "Utilisateur cree son profil" on public.profiles;
create policy "Utilisateur cree son profil"
    on public.profiles for insert to authenticated
    with check ((select auth.uid()) = id);

drop policy if exists "Utilisateur modifie son profil" on public.profiles;
create policy "Utilisateur modifie son profil"
    on public.profiles for update to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

-- `plans` (lecture publique des plans actifs)
revoke all on public.plans from anon, authenticated;
grant select on public.plans to anon, authenticated;

drop policy if exists "Lecture publique des plans actifs" on public.plans;
create policy "Lecture publique des plans actifs"
    on public.plans for select to anon, authenticated
    using (is_active = true);

-- `subscriptions` (lecture seule pour l'utilisateur ; écriture uniquement serveur / webhook signé)
revoke all on public.subscriptions from anon;
grant select on public.subscriptions to authenticated;

drop policy if exists "Utilisateur lit ses abonnements" on public.subscriptions;
create policy "Utilisateur lit ses abonnements"
    on public.subscriptions for select to authenticated
    using ((select auth.uid()) = user_id);

-- `visitor_daily_usage` : strictement réservé au backend serveur (service_role)
revoke all on public.visitor_daily_usage from anon, authenticated;

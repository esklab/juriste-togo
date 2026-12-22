-- ============================================================================
-- Migration 007 : Révoquer EXECUTE public sur la fonction trigger interne
-- (supprime les alertes Security Advisor 0028/0029 sur handle_new_auth_user).
-- ============================================================================
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════════
--  SEGURANÇA — PASSO 8: USUÁRIO EXTERNO NAS ORDENS DE SERVIÇO (Diário de obra › Programação)
--  Supabase → SQL Editor → New query → colar tudo → Run   (pode rodar de novo sem problema)
--
--  O passo 2 só deixa usuário INTERNO gravar na tabela "planejamento". Aqui, SÓ nas ordens de serviço
--  (os_servico) e nas fotos delas (os_foto), de uma obra que a pessoa vê, o usuário externo também grava:
--    • inclui e altera ordem quem o Administrador marcou em "Programa";
--    • altera (executa e finaliza) a ordem quem a recebeu, e grava as fotos dela.
--  Nada mais é aberto. Para desfazer: os "drop policy" deste arquivo.
-- ═══════════════════════════════════════════════════════════════════════════════

create or replace function public.vx_os_programa() returns boolean
language sql stable security definer set search_path = public as $$
  select public.vx_adm() or exists (
    select 1 from public.planejamento c
    cross join lateral (
      select case jsonb_typeof(c.row_data->'programa')
               when 'array' then c.row_data->'programa'
               when 'string' then case when left(btrim(c.row_data->>'programa'), 1) = '[' then (c.row_data->>'programa')::jsonb else '[]'::jsonb end
               else '[]'::jsonb end as p) x
    where c.row_data->>'tipo' = 'cfg_os' and coalesce(c.row_data->>'_lixeira_em', '') = ''
      and exists (select 1 from jsonb_array_elements(x.p) e where e->>'id' = public.vx_uid()))
$$;

create or replace function public.vx_os_minha(uid text, obra text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.planejamento o
    where o.row_data->>'tipo' = 'os_servico' and o.row_data->>'os_uid' = uid and o.row_data->>'titulo_obra' = obra
      and o.row_data->>'para_id' = public.vx_uid() and public.vx_uid() <> '' and coalesce(o.row_data->>'_lixeira_em', '') = '')
$$;
revoke all on function public.vx_os_programa() from public, anon;
revoke all on function public.vx_os_minha(text, text) from public, anon;
grant execute on function public.vx_os_programa() to authenticated;
grant execute on function public.vx_os_minha(text, text) to authenticated;

drop policy if exists vx_os_incluir on public.planejamento;
create policy vx_os_incluir on public.planejamento for insert to authenticated
  with check (public.vx_ve(row_data) and (
    (row_data->>'tipo' = 'os_servico' and public.vx_os_programa())
    or (row_data->>'tipo' = 'os_foto' and public.vx_os_minha(row_data->>'os_uid', row_data->>'titulo_obra'))));

drop policy if exists vx_os_alterar on public.planejamento;
create policy vx_os_alterar on public.planejamento for update to authenticated
  using (public.vx_ve(row_data) and (
    (row_data->>'tipo' = 'os_servico' and (public.vx_os_programa() or row_data->>'para_id' = public.vx_uid()))
    or (row_data->>'tipo' = 'os_foto' and public.vx_os_minha(row_data->>'os_uid', row_data->>'titulo_obra'))))
  with check (public.vx_ve(row_data) and (
    (row_data->>'tipo' = 'os_servico' and (public.vx_os_programa() or row_data->>'para_id' = public.vx_uid()))
    or (row_data->>'tipo' = 'os_foto' and public.vx_os_minha(row_data->>'os_uid', row_data->>'titulo_obra'))));

-- conferência: deve listar vx_os_alterar e vx_os_incluir
select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'planejamento' and policyname like 'vx_os_%' order by 1;

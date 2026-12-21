-- ============================================================================
-- 0028 · La auditoría por ofrenda también lee la inscripción citada
--
-- La 0027 ya está aplicada y no se toca. Esta migración corrige un caso que
-- quedaba fuera al filtrar por ofrenda: `participant.rename` guarda el nombre
-- anterior y la inscripción en `before_json`, pero no la plaza. Si después se
-- quita a esa persona, la fila de `participant` desaparece y el cambio de
-- nombre se quedaba sin ofrenda. Ahora también se mira `inscription` dentro
-- del antes y el después, y se quita una unión repetida de participante.
-- ============================================================================

create or replace function public.audit_entry_in_venue(
  p_entity text,
  p_entity_id text,
  p_before jsonb,
  p_after jsonb,
  p_slug text
) returns boolean
language sql stable security definer set search_path = public as $$
  with ids as (
    select distinct valor #>> '{}' as id
      from jsonb_path_query(coalesce(p_before, 'null'::jsonb), '$.**.seat') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_after, 'null'::jsonb), '$.**.seat') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_before, 'null'::jsonb), '$.**.seats[*]') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_after, 'null'::jsonb), '$.**.seats[*]') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_before, 'null'::jsonb), '$.**.inscription') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_after, 'null'::jsonb), '$.**.inscription') as valor
  ),
  lugares as (
    select v.slug
      from ids
      join public.seat s on s.id::text = ids.id
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
    union
    select v.slug
      from ids
      join public.inscription i on i.id::text = ids.id
      join public.venue v on v.id = i.venue_id
    union
    select v.slug
      from public.participant pa
      join public.venue v on v.id = pa.venue_id
     where pa.id::text = p_entity_id
    union
    select v.slug
      from public.inscription i
      join public.venue v on v.id = i.venue_id
     where i.id::text = p_entity_id
    union
    select v.slug
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
     where s.id::text = p_entity_id
    union
    select v.slug
      from public.seat_row r
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
     where r.id::text = p_entity_id
    union
    select v.slug
      from public.zone z
      join public.venue v on v.id = z.venue_id
     where z.id::text = p_entity_id
    union
    select v.slug
      from public.change_request c
      join public.inscription i on i.id = c.inscription_id
      join public.venue v on v.id = i.venue_id
     where c.id::text = p_entity_id
  )
  select exists (select 1 from lugares where lugares.slug = p_slug);
$$;

revoke all on function public.audit_entry_in_venue(text, text, jsonb, jsonb, text)
  from public, anon, authenticated;

notify pgrst, 'reload schema';

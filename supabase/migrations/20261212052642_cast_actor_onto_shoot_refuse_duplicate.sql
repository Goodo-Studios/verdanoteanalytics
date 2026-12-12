-- Cast an actor onto a shoot in one step (PRD US-031).
--
-- cast_actor_onto_shoot (migration 20261101000002) finds or creates the
-- actor's casting on the shoot's client and confirms it onto the shoot. Until
-- now a second call for an actor already confirmed on that same shoot quietly
-- wrote the same row again, so a double click or a second producer looked like
-- a fresh booking. It now refuses that case with unique_violation (23505) and
-- a message staff can act on. Everything else is unchanged: same signature,
-- same staff check, same find-or-create at 'booked', same three columns
-- written on confirm (they must match confirm_actor_for_shoot).
--
-- Moving an actor from another shoot of the same client onto this one is still
-- allowed: a casting holds one shoot, and the calendar shows the double-booking
-- warning before a producer does it.
--
-- CREATE OR REPLACE keeps the existing grants (execute for authenticated only,
-- from 20261101000002 and 20261101000020). No table, column or constraint
-- changes.
--
-- No explicit transaction: the Verdanote migration runner handles that.

CREATE OR REPLACE FUNCTION public.cast_actor_onto_shoot(p_actor_id uuid, p_shoot_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_shoot shoots%rowtype;
  v_assignment_id uuid;
  v_current_shoot uuid;
  v_row actor_assignments%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only an active, non-viewer staff member can cast an actor onto a shoot.'
      using errcode = 'insufficient_privilege';
  end if;

  if p_actor_id is null then
    raise exception 'p_actor_id is required'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_shoot_id is null then
    raise exception 'p_shoot_id is required'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into v_shoot from shoots where id = p_shoot_id;
  if not found then
    raise exception 'Shoot not found.'
      using errcode = 'no_data_found';
  end if;

  if not exists (select 1 from actors where id = p_actor_id) then
    raise exception 'Actor not found.'
      using errcode = 'no_data_found';
  end if;

  -- FIND, locked so a concurrent cast of the same actor cannot interleave.
  select id, shoot_id into v_assignment_id, v_current_shoot
  from actor_assignments
  where actor_id = p_actor_id
    and client_slug = v_shoot.client_slug
  for update;

  if v_assignment_id is not null and v_current_shoot = p_shoot_id then
    raise exception 'This actor is already confirmed on this shoot.'
      using errcode = 'unique_violation';
  end if;

  -- OR CREATE, at 'booked'.
  if v_assignment_id is null then
    insert into actor_assignments (actor_id, client_slug, stage)
    values (p_actor_id, v_shoot.client_slug, 'booked')
    returning id into v_assignment_id;
  end if;

  -- CONFIRM: the same three columns, from the same source, that
  -- confirm_actor_for_shoot writes. stage is left alone on an existing casting.
  update actor_assignments
  set shoot_id             = p_shoot_id,
      scheduled_shoot_date = v_shoot.shoot_date,
      shoot_location       = v_shoot.location,
      updated_at           = now()
  where id = v_assignment_id
  returning * into v_row;

  return to_jsonb(v_row);
end;
$function$;

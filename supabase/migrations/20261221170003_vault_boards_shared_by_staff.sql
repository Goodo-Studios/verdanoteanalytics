-- Vault boards are the team's, like the items on them (owner decision, 2026-12-13).
--
-- Staff already read and manage every Vault item (inspiration_items and its transcripts,
-- frameworks and tags). Boards were still private: boards_select/update/delete matched only
-- user_id = the signed-in user, and board_items followed through vault_owns_board(). So a board
-- one person made showed up for nobody else, and every other login saw an empty Boards tab.
--
-- Now any builder or employee can read, rename, delete and fill any board. Who created a board is
-- kept in boards.user_id (and still checked on insert). Clients and logins with no role still see
-- nothing: the helper and policies all require the builder or employee role.
--
-- vault_owns_board() keeps its name because board_items policies and the grants test refer to it;
-- it now answers "may this login use this board".

CREATE OR REPLACE FUNCTION public.vault_owns_board(_board_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.boards where id = _board_id)
     and (
       (select public.has_role((select auth.uid()), 'builder'::public.app_role))
       or (select public.has_role((select auth.uid()), 'employee'::public.app_role))
     )
$function$;

ALTER POLICY boards_select ON public.boards
  USING (
    (select public.has_role((select auth.uid()), 'builder'::public.app_role))
    or (select public.has_role((select auth.uid()), 'employee'::public.app_role))
  );

ALTER POLICY boards_update ON public.boards
  USING (
    (select public.has_role((select auth.uid()), 'builder'::public.app_role))
    or (select public.has_role((select auth.uid()), 'employee'::public.app_role))
  );

ALTER POLICY boards_delete ON public.boards
  USING (
    (select public.has_role((select auth.uid()), 'builder'::public.app_role))
    or (select public.has_role((select auth.uid()), 'employee'::public.app_role))
  );

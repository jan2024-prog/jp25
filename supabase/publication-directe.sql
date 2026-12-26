-- Les vœux (avec ou sans photo) s'affichent sans approbation.
-- Pour revenir en arrière : cochez « Valider les vœux » dans l'administration.

create or replace function public.preparer_voeu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if (select count(*) from public.voeux
      where created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Trop de messages en même temps. Réessayez dans une minute.';
  end if;

  new.id         := gen_random_uuid();
  new.created_at := now();
  new.approuve   := not coalesce(
    (select moderation_active from public.config_event where id = 1), true);
  return new;
end;
$$;

drop policy if exists "voeux envoi public" on public.voeux;
create policy "voeux envoi public" on public.voeux
  for insert to anon, authenticated
  with check (
    public.is_admin()
    or approuve = not coalesce(
      (select c.moderation_active from public.config_event c where c.id = 1), true)
  );

update public.config_event set moderation_active = false where id = 1;

-- Publie aussi les vœux qui attendaient.
update public.voeux set approuve = true where approuve = false;

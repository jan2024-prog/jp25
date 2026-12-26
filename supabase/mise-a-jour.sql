-- Mise à jour unique : affichage direct des vœux, réactions et commentaires.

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

-- ----------------------------------------------------------------------------
-- 10. RÉACTIONS ET COMMENTAIRES SUR LES VŒUX
-- ----------------------------------------------------------------------------
-- « visiteur » est un identifiant aléatoire propre à l'appareil. Il n'est pas
-- lisible par le public : personne ne peut retirer la réaction d'un autre.
create table if not exists public.reactions (
  voeu_id    uuid not null references public.voeux (id) on delete cascade,
  emoji      text not null check (emoji in ('coeur', 'fete', 'bravo', 'merci')),
  visiteur   uuid not null,
  created_at timestamptz not null default now(),
  primary key (voeu_id, visiteur, emoji)
);

create table if not exists public.commentaires (
  id         uuid primary key default gen_random_uuid(),
  voeu_id    uuid not null references public.voeux (id) on delete cascade,
  nom        text not null check (char_length(btrim(nom)) between 1 and 60),
  texte      text not null check (char_length(btrim(texte)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists idx_commentaires_voeu on public.commentaires (voeu_id, created_at);

revoke all on public.reactions, public.commentaires from anon, authenticated;
grant select (voeu_id, emoji) on public.reactions to anon, authenticated;
grant select, insert on public.commentaires to anon, authenticated;
grant delete on public.commentaires to authenticated;
alter table public.reactions    enable row level security;
alter table public.commentaires enable row level security;

drop policy if exists "reactions lecture" on public.reactions;
create policy "reactions lecture" on public.reactions
  for select to anon, authenticated
  using (exists (select 1 from public.voeux v where v.id = voeu_id and v.approuve));

drop policy if exists "commentaires lecture" on public.commentaires;
create policy "commentaires lecture" on public.commentaires
  for select to anon, authenticated
  using (exists (select 1 from public.voeux v where v.id = voeu_id and v.approuve));

drop policy if exists "commentaires envoi public" on public.commentaires;
create policy "commentaires envoi public" on public.commentaires
  for insert to anon, authenticated
  with check (exists (select 1 from public.voeux v where v.id = voeu_id and v.approuve));

drop policy if exists "commentaires gestion admin" on public.commentaires;
create policy "commentaires gestion admin" on public.commentaires
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.preparer_commentaire()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.commentaires
      where created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Trop de commentaires en même temps. Réessayez dans une minute.';
  end if;
  new.id         := gen_random_uuid();
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists trg_preparer_commentaire on public.commentaires;
create trigger trg_preparer_commentaire
  before insert on public.commentaires
  for each row execute function public.preparer_commentaire();

-- Ajoute la réaction, ou la retire si ce visiteur l'avait déjà mise.
create or replace function public.reagir(p_voeu uuid, p_emoji text, p_visiteur uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.voeux where id = p_voeu and approuve) then
    raise exception 'Vœu introuvable.';
  end if;

  delete from public.reactions
  where voeu_id = p_voeu and emoji = p_emoji and visiteur = p_visiteur;
  if found then
    return false;
  end if;

  if (select count(*) from public.reactions
      where created_at > now() - interval '1 minute') >= 120 then
    raise exception 'Trop de réactions en même temps. Réessayez dans une minute.';
  end if;

  insert into public.reactions (voeu_id, emoji, visiteur)
  values (p_voeu, p_emoji, p_visiteur);
  return true;
end;
$$;
grant execute on function public.reagir(uuid, text, uuid) to anon, authenticated;

-- Rend les nouvelles tables visibles immédiatement par l'API.
notify pgrst, 'reload schema';

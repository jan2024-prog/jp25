-- ============================================================================
--  JP25 — Schéma Supabase (tables, index, sécurité RLS, bucket Storage)
--  À exécuter dans : Supabase > SQL Editor > New query > Run
--  Le script est « rejouable » : on peut le relancer sans perdre les données.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ADMINISTRATEURS
--    Pourquoi une table dédiée ? Le rôle « authenticated » de Supabase désigne
--    TOUT utilisateur connecté, y compris quelqu'un qui créerait un compte avec
--    votre clé publique. On réserve donc l'écriture aux seuls comptes listés ici.
-- ----------------------------------------------------------------------------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Fonction utilisée par les politiques : « l'utilisateur courant est-il admin ? »
-- security definer = elle lit la table admins même si l'appelant n'y a pas accès.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

-- ----------------------------------------------------------------------------
-- 2. TABLES DE CONTENU
-- ----------------------------------------------------------------------------

-- Configuration de l'événement : une seule ligne (id = 1).
create table if not exists public.config_event (
  id                smallint primary key default 1 check (id = 1),
  date_evenement    timestamptz,
  lieu              text,
  dress_code        text,
  lien_maps         text check (lien_maps is null or lien_maps ~* '^https://'),
  statut_direct     text not null default 'OFFLINE'
                    check (statut_direct in ('OFFLINE', 'LIVE', 'REPLAY')),
  url_direct        text check (url_direct is null or url_direct ~* '^https://'),
  message_attente   text default 'Le direct n''a pas encore commencé. Revenez le jour J !',
  moderation_active boolean not null default true,
  updated_at        timestamptz not null default now()
);

insert into public.config_event (id) values (1) on conflict (id) do nothing;

create table if not exists public.programme (
  id          uuid primary key default gen_random_uuid(),
  heure       time not null,
  titre       text not null check (char_length(titre) between 1 and 120),
  description text check (char_length(description) <= 1000),
  ordre       integer not null default 0,
  publie      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.parcours (
  id         uuid primary key default gen_random_uuid(),
  periode    text not null check (char_length(periode) between 1 and 60),
  titre      text not null check (char_length(titre) between 1 and 120),
  recit      text check (char_length(recit) <= 3000),
  type_etape text not null default 'Parcours personnel' check (char_length(type_etape) <= 60),
  ordre      integer not null default 0,
  publie     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id         uuid primary key default gen_random_uuid(),
  chemin     text not null unique,           -- chemin du fichier dans le bucket « medias »
  role       text not null default 'galerie' check (role in ('avatar', 'galerie', 'accueil', 'amis', 'fond')),
  legende    text check (char_length(legende) <= 200),
  publie     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.voeux (
  id         uuid primary key default gen_random_uuid(),
  nom        text not null check (char_length(btrim(nom)) between 1 and 60),
  relation   text check (char_length(relation) <= 60),
  message    text not null check (char_length(btrim(message)) between 2 and 600),
  approuve   boolean not null default false,
  created_at timestamptz not null default now()
);

-- Met à jour la liste des rôles si la table existait déjà.
alter table public.photos drop constraint if exists photos_role_check;
alter table public.photos add constraint photos_role_check
  check (role in ('avatar', 'galerie', 'accueil', 'amis', 'fond'));

-- Textes personnalisables du site.
alter table public.config_event add column if not exists texte_accueil text;
alter table public.config_event add column if not exists texte_amis text;

-- ----------------------------------------------------------------------------
-- 3. INDEX (accélèrent les tris et filtres utilisés par le site)
-- ----------------------------------------------------------------------------
create index if not exists idx_voeux_approuves  on public.voeux (created_at desc) where approuve;
create index if not exists idx_voeux_date       on public.voeux (created_at desc);
create index if not exists idx_programme_ordre  on public.programme (ordre, heure);
create index if not exists idx_parcours_ordre   on public.parcours (ordre);
create index if not exists idx_photos_role_date on public.photos (role, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. PROTECTION DU LIVRE D'OR
--    Pour un visiteur, c'est la base (et non le navigateur) qui décide de
--    « approuve » et « created_at » : impossible de tricher avec la console.
-- ----------------------------------------------------------------------------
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

  -- Limite anti-spam globale : 20 messages par minute au maximum.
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

drop trigger if exists trg_preparer_voeu on public.voeux;
create trigger trg_preparer_voeu
  before insert on public.voeux
  for each row execute function public.preparer_voeu();

-- ----------------------------------------------------------------------------
-- 5. PRIVILÈGES DE L'API
--    Les GRANT autorisent l'accès à la table ; les politiques RLS (section 6)
--    filtrent ensuite les lignes. Il faut les deux.
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

revoke all on public.admins, public.config_event, public.programme,
              public.parcours, public.photos, public.voeux
  from anon, authenticated;

grant select on public.config_event, public.programme, public.parcours,
                public.photos, public.voeux to anon, authenticated;
grant insert on public.voeux to anon, authenticated;
grant insert, update, delete on public.config_event, public.programme,
                                public.parcours, public.photos to authenticated;
grant update, delete on public.voeux to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY
-- ----------------------------------------------------------------------------
alter table public.admins       enable row level security;  -- aucune politique = inaccessible via l'API
alter table public.config_event enable row level security;
alter table public.programme    enable row level security;
alter table public.parcours     enable row level security;
alter table public.photos       enable row level security;
alter table public.voeux        enable row level security;

-- Configuration : lecture publique, écriture admin.
drop policy if exists "config lecture publique" on public.config_event;
create policy "config lecture publique" on public.config_event
  for select to anon, authenticated using (true);

drop policy if exists "config gestion admin" on public.config_event;
create policy "config gestion admin" on public.config_event
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Programme
drop policy if exists "programme lecture publique" on public.programme;
create policy "programme lecture publique" on public.programme
  for select to anon, authenticated using (publie);

drop policy if exists "programme gestion admin" on public.programme;
create policy "programme gestion admin" on public.programme
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Parcours
drop policy if exists "parcours lecture publique" on public.parcours;
create policy "parcours lecture publique" on public.parcours
  for select to anon, authenticated using (publie);

drop policy if exists "parcours gestion admin" on public.parcours;
create policy "parcours gestion admin" on public.parcours
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Photos
drop policy if exists "photos lecture publique" on public.photos;
create policy "photos lecture publique" on public.photos
  for select to anon, authenticated using (publie);

drop policy if exists "photos gestion admin" on public.photos;
create policy "photos gestion admin" on public.photos
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Vœux : le public lit les messages approuvés et peut en envoyer un.
drop policy if exists "voeux lecture approuves" on public.voeux;
create policy "voeux lecture approuves" on public.voeux
  for select to anon, authenticated using (approuve);

drop policy if exists "voeux envoi public" on public.voeux;
create policy "voeux envoi public" on public.voeux
  for insert to anon, authenticated
  with check (
    public.is_admin()
    -- Sans modération : publication directe. Avec modération : en attente.
    or approuve = not coalesce(
      (select c.moderation_active from public.config_event c where c.id = 1), true)
  );

drop policy if exists "voeux gestion admin" on public.voeux;
create policy "voeux gestion admin" on public.voeux
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. STORAGE : bucket public « medias »
--    « Public » = les images sont lisibles par leur URL. L'envoi, la
--    modification et la suppression restent réservés à l'administrateur.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medias', 'medias', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "medias lecture admin" on storage.objects;
create policy "medias lecture admin" on storage.objects
  for select to authenticated using (bucket_id = 'medias' and public.is_admin());

drop policy if exists "medias envoi admin" on storage.objects;
create policy "medias envoi admin" on storage.objects
  for insert to authenticated with check (bucket_id = 'medias' and public.is_admin());

drop policy if exists "medias modification admin" on storage.objects;
create policy "medias modification admin" on storage.objects
  for update to authenticated
  using (bucket_id = 'medias' and public.is_admin())
  with check (bucket_id = 'medias' and public.is_admin());

drop policy if exists "medias suppression admin" on storage.objects;
create policy "medias suppression admin" on storage.objects
  for delete to authenticated using (bucket_id = 'medias' and public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. MES AMBITIONS
-- ----------------------------------------------------------------------------
create table if not exists public.ambitions (
  id          uuid primary key default gen_random_uuid(),
  titre       text not null check (char_length(titre) between 1 and 120),
  description text check (char_length(description) <= 1500),
  ordre       integer not null default 0,
  publie      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists idx_ambitions_ordre on public.ambitions (ordre);

revoke all on public.ambitions from anon, authenticated;
grant select on public.ambitions to anon, authenticated;
grant insert, update, delete on public.ambitions to authenticated;
alter table public.ambitions enable row level security;

drop policy if exists "ambitions lecture publique" on public.ambitions;
create policy "ambitions lecture publique" on public.ambitions
  for select to anon, authenticated using (publie);

drop policy if exists "ambitions gestion admin" on public.ambitions;
create policy "ambitions gestion admin" on public.ambitions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 9. PHOTO JOINTE À UN VŒU
--    Bucket PRIVÉ : une photo n'est visible que si son vœu est publié.
-- ----------------------------------------------------------------------------
alter table public.voeux add column if not exists photo_chemin text;
alter table public.voeux drop constraint if exists voeux_photo_format;
alter table public.voeux add constraint voeux_photo_format
  check (photo_chemin is null or photo_chemin ~ '^public/[0-9a-z-]+\.jpg$');
create unique index if not exists idx_voeux_photo on public.voeux (photo_chemin);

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

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voeux', 'voeux', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Limite anti-abus : 20 envois de photos par minute pour tout le site.
create or replace function public.envoi_photo_voeu_permis()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select count(*) < 20 from storage.objects
  where bucket_id = 'voeux' and created_at > now() - interval '1 minute';
$$;
grant execute on function public.envoi_photo_voeu_permis() to anon, authenticated;

drop policy if exists "photo voeu envoi" on storage.objects;
create policy "photo voeu envoi" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'voeux'
    and name ~ '^public/[0-9a-z-]+\.jpg$'
    and public.envoi_photo_voeu_permis()
  );

drop policy if exists "photo voeu lecture" on storage.objects;
create policy "photo voeu lecture" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'voeux'
    and (public.is_admin() or exists (
      select 1 from public.voeux v
      where v.photo_chemin = storage.objects.name and v.approuve))
  );

drop policy if exists "photo voeu suppression" on storage.objects;
create policy "photo voeu suppression" on storage.objects
  for delete to authenticated using (bucket_id = 'voeux' and public.is_admin());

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

-- Photo facultative sur chaque étape du parcours.
alter table public.parcours add column if not exists photo_chemin text;

-- ----------------------------------------------------------------------------
-- 11. ÉVÉNEMENTS
-- ----------------------------------------------------------------------------
create table if not exists public.evenements (
  id         uuid primary key default gen_random_uuid(),
  titre      text not null check (char_length(titre) between 1 and 120),
  invites    text check (char_length(invites) <= 200),
  jour       date not null,
  heure      time,
  lieu       text check (char_length(lieu) <= 200),
  dress_code text check (char_length(dress_code) <= 300),
  lien_maps  text check (lien_maps is null or lien_maps ~* '^https://'),
  ordre      integer not null default 0,
  publie     boolean not null default true,
  created_at timestamptz not null default now()
);

revoke all on public.evenements from anon, authenticated;
grant select on public.evenements to anon, authenticated;
grant insert, update, delete on public.evenements to authenticated;
alter table public.evenements enable row level security;

drop policy if exists "evenements lecture publique" on public.evenements;
create policy "evenements lecture publique" on public.evenements
  for select to anon, authenticated using (publie);

drop policy if exists "evenements gestion admin" on public.evenements;
create policy "evenements gestion admin" on public.evenements
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Date et lieu de chaque activité du programme.
alter table public.programme add column if not exists jour date;
alter table public.programme add column if not exists lieu text check (char_length(lieu) <= 200);

-- ----------------------------------------------------------------------------
-- 12. VŒUX VOCAUX (rangés avec les photos, dans le bucket privé « voeux »)
-- ----------------------------------------------------------------------------
alter table public.voeux add column if not exists audio_chemin text;
alter table public.voeux drop constraint if exists voeux_audio_format;
alter table public.voeux add constraint voeux_audio_format
  check (audio_chemin is null or audio_chemin ~ '^public/[0-9a-z-]+\.(webm|m4a|ogg)$');
create unique index if not exists idx_voeux_audio on public.voeux (audio_chemin);

update storage.buckets
set file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'audio/webm', 'audio/mp4', 'audio/ogg']
where id = 'voeux';

drop policy if exists "photo voeu envoi" on storage.objects;
create policy "photo voeu envoi" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'voeux'
    and name ~ '^public/[0-9a-z-]+\.(jpg|webm|m4a|ogg)$'
    and public.envoi_photo_voeu_permis()
  );

drop policy if exists "photo voeu lecture" on storage.objects;
create policy "photo voeu lecture" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'voeux'
    and (public.is_admin() or exists (
      select 1 from public.voeux v
      where (v.photo_chemin = storage.objects.name or v.audio_chemin = storage.objects.name)
        and v.approuve))
  );

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 13. CHAT EN DIRECT
-- ----------------------------------------------------------------------------
create table if not exists public.messages_direct (
  id         uuid primary key default gen_random_uuid(),
  nom        text not null check (char_length(btrim(nom)) between 1 and 60),
  texte      text not null check (char_length(btrim(texte)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists idx_messages_direct_date on public.messages_direct (created_at desc);

-- La base fixe la date et limite les envois (anti-spam : 60 messages par minute).
create or replace function public.preparer_message_direct()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.messages_direct
      where created_at > now() - interval '1 minute') >= 60 then
    raise exception 'Trop de messages en même temps. Réessayez dans une minute.';
  end if;
  new.id         := gen_random_uuid();
  new.created_at := now();
  return new;
end;
$$;
drop trigger if exists trg_preparer_message_direct on public.messages_direct;
create trigger trg_preparer_message_direct
  before insert on public.messages_direct
  for each row execute function public.preparer_message_direct();

revoke all on public.messages_direct from anon, authenticated;
grant select, insert on public.messages_direct to anon, authenticated;
grant delete on public.messages_direct to authenticated;
alter table public.messages_direct enable row level security;

drop policy if exists "chat lecture" on public.messages_direct;
create policy "chat lecture" on public.messages_direct
  for select to anon, authenticated using (true);
drop policy if exists "chat envoi" on public.messages_direct;
create policy "chat envoi" on public.messages_direct
  for insert to anon, authenticated with check (true);
drop policy if exists "chat suppression admin" on public.messages_direct;
create policy "chat suppression admin" on public.messages_direct
  for delete to authenticated using (public.is_admin());

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 14. VOCAUX DANS LE CHAT
-- ----------------------------------------------------------------------------
alter table public.messages_direct add column if not exists audio_chemin text;
alter table public.messages_direct drop constraint if exists messages_direct_audio_format;
alter table public.messages_direct add constraint messages_direct_audio_format
  check (audio_chemin is null or audio_chemin ~ '^public/[0-9a-z-]+\.(webm|m4a|ogg)$');

-- Un vocal est écoutable s'il est rattaché à un vœu publié ou à un message du chat.
drop policy if exists "photo voeu lecture" on storage.objects;
create policy "photo voeu lecture" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'voeux'
    and (public.is_admin()
      or exists (
        select 1 from public.voeux v
        where (v.photo_chemin = storage.objects.name or v.audio_chemin = storage.objects.name)
          and v.approuve)
      or exists (
        select 1 from public.messages_direct m
        where m.audio_chemin = storage.objects.name))
  );

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 15. RÉPONDRE À UN MESSAGE DU CHAT
-- ----------------------------------------------------------------------------
alter table public.messages_direct
  add column if not exists reponse_a uuid references public.messages_direct (id) on delete set null;
notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- DERNIÈRE ÉTAPE (manuelle) : vous déclarer administrateur
--    1) Créez votre compte dans Authentication > Users > Add user.
--    2) Remplacez l'e-mail ci-dessous, retirez les « -- » et exécutez.
-- ----------------------------------------------------------------------------
-- insert into public.admins (user_id)
-- select id from auth.users where email = 'votre-email@exemple.com'
-- on conflict (user_id) do nothing;

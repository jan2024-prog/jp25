# JP25

Site événementiel des 25 ans de Janvier Mutenyo et du lancement de sa carrière Web et Mobile.
HTML, CSS et JavaScript sans framework, hébergeable sur GitHub Pages. Les contenus viennent de Supabase.

## Structure

```
jp25/
├── index.html          Page unique + vue d'administration (#admin)
├── style.css           Design responsive, mobile d'abord
├── app.js              Logique : contenus, vœux, direct, administration
├── images/             Vos photos allégées, affichées par défaut
├── supabase/
│   └── schema.sql      Tables, index, sécurité RLS, bucket « medias »
└── README.md
```

## 1. Créer le projet Supabase

1. Créez un compte sur [supabase.com](https://supabase.com), puis **New project**.
2. Choisissez un nom (`jp25`), un mot de passe de base de données (gardez-le pour vous) et une région proche de vos invités.
3. Attendez la fin de la préparation.

## 2. Exécuter le script SQL

1. Ouvrez **SQL Editor > New query**.
2. Copiez tout le contenu de `supabase/schema.sql`, collez-le et cliquez **Run**.

Le script crée les tables, les index, les règles de sécurité et le bucket `medias`. Vous pouvez le relancer sans perdre de données.

### Le bucket Storage

Le script le crée automatiquement. Vérifiez dans **Storage** qu'il existe un bucket `medias` marqué **Public**.
Pour le créer à la main : **Storage > New bucket**, nom `medias`, **Public bucket** activé, limite 5 Mo, types `image/jpeg, image/png, image/webp, image/gif`.

« Public » signifie que toute personne qui a l'adresse d'une image peut la voir. N'y mettez rien de privé.

### Les règles RLS en résumé

| Table | Visiteur | Administrateur |
|---|---|---|
| `config_event` | lire | tout |
| `programme`, `parcours`, `photos` | lire ce qui est publié | tout |
| `voeux` | lire les vœux approuvés, envoyer un vœu | tout |
| `admins` | aucun accès | gérée depuis le SQL Editor |

Pour un visiteur, la base de données décide elle-même si un vœu est approuvé. Un visiteur ne peut donc pas s'auto-publier.

## 3. Créer le compte administrateur

1. **Authentication > Users > Add user > Create new user**.
2. Saisissez votre e-mail et un mot de passe long et unique, et cochez **Auto Confirm User**.
3. Dans **Authentication > Sign In / Providers**, désactivez **Allow new users to sign up**.

Le mot de passe n'est écrit nulle part dans le code.

## 4. Donner le rôle administrateur à ce compte

Dans le **SQL Editor**, exécutez en remplaçant l'e-mail :

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'votre-email@exemple.com'
on conflict (user_id) do nothing;
```

Le résultat doit indiquer qu'une ligne a été ajoutée. Sans cette étape, la connexion affiche « Ce compte n'est pas administrateur ».

## 5. Configurer les clés

Dans Supabase, ouvrez **Project Settings > API Keys** (ou le bouton **Connect**) et copiez :

- l'URL du projet (`https://xxxx.supabase.co`) ;
- la clé **publishable** (ou l'ancienne clé **anon**).

Collez-les en haut de `app.js` :

```js
const CONFIG = {
  SUPABASE_URL: 'https://xxxx.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_...',
  BUCKET: 'medias',
  DATE_REPLI: '2027-01-01T00:00:00+01:00', // 1er janvier 2027
  ACTUALISATION_MS: 45000
};
```

Ces deux valeurs sont publiques par conception. **Ne mettez jamais** la clé `secret` ou `service_role` dans le site.

## 6. Tester en local

Avec Laragon démarré, ouvrez `http://localhost/projet/jp25/` (ou l'adresse virtuelle de votre dossier).
Sans Laragon, depuis le dossier du projet :

```powershell
python -m http.server 8000
```

Puis ouvrez `http://localhost:8000`.

## 7. Remplir le site

Ouvrez `.../#admin`, connectez-vous, puis :

1. **Événements** : une fiche par fête (date, heure, lieu, tenue, lien Maps). **Direct et textes** : la vidéo et les textes de présentation.
2. **Photos** : envoyez votre portrait avec le rôle **Avatar**, vos photos de présentation avec le rôle **Page d'accueil**, puis **Mes amis** et la **Galerie**. Vous pouvez envoyer plusieurs images à la fois et modifier ensuite la rubrique et le texte de chacune. Dès qu'une rubrique contient une photo envoyée depuis l'admin, elle remplace les photos du dossier `images` pour cette rubrique.
Pour le parcours, vous pouvez aussi **importer un fichier Word (.docx)**. Chaque étape commence par une ligne avec l'année (« 2020 : Titre » ou « 2022 - 2024 : Titre »), suivie du récit. Un aperçu s'affiche avant l'enregistrement, et l'import ajoute les étapes sans effacer les anciennes.

3. **Parcours** et **Programme** : ajoutez les étapes et les activités, ordonnez-les avec Monter et Descendre.
**Ambitions** : ajoutez-les dans l'onglet du même nom. **Arrière-plan** : envoyez une photo avec le rôle **Arrière-plan de l'accueil**.

**Photos des vœux** : les invités peuvent joindre une photo. Elle est rangée dans un bucket privé et s'affiche avec le vœu. La case « Valider les vœux » (Direct et textes) permet de les approuver avant publication.

**Réactions et commentaires** : les visiteurs réagissent et commentent chaque vœu ; vous pouvez supprimer un commentaire dans l'onglet **Vœux**. Sur un projet déjà installé, exécutez une fois `supabase/mise-a-jour.sql`.

4. **Vœux** : approuvez, masquez ou supprimez les messages.

### Le jour J

Dans **Direct et textes**, collez l'adresse de la vidéo et passez le statut sur **En direct**. Les visiteurs déjà sur la page le voient en moins d'une minute. Après la fête, passez sur **Rediffusion**.

- YouTube : la vidéo est intégrée à la page.
- Facebook : intégrée si la vidéo est publique ; le bouton reste disponible.
- Google Meet, Zoom : un bouton ouvre la réunion. Le lien est alors visible de tous les visiteurs.

## 8. Déployer sur GitHub Pages

1. Sur GitHub, créez un dépôt **public** nommé `jp25`, sans README.
2. Dans le dossier du projet, envoyez les fichiers. Exécutez les commandes une par une :

```powershell
git init
```

```powershell
git add .gitignore index.html style.css app.js README.md supabase images
```

```powershell
git commit -m "Premier déploiement JP25"
```

```powershell
git branch -M main
```

```powershell
git remote add origin https://github.com/VOTRE-PSEUDO/jp25.git
```

```powershell
git push -u origin main
```

3. Sur GitHub : **Settings > Pages > Build and deployment**, source **Deploy from a branch**, branche `main`, dossier `/ (root)`, puis **Save**.
4. Après une à deux minutes, le site est en ligne sur `https://VOTRE-PSEUDO.github.io/jp25/`.

## 9. Aperçu WhatsApp (facultatif)

Ajoutez une image `apercu.jpg` (1200 × 630, moins de 300 Ko) à la racine, puis dans `index.html` décommentez la balise `og:image` avec l'adresse complète de votre site.

## Liste de vérification avant de partager

- [ ] La date, le lieu et le dress code sont corrects sur téléphone.
- [ ] Un vœu d'essai arrive dans l'administration et n'est pas visible avant approbation.
- [ ] Les inscriptions publiques sont désactivées (étape 3).
- [ ] Le bouton WhatsApp contient la bonne adresse.

## Dépannage

| Symptôme | Cause probable |
|---|---|
| « Supabase n'est pas encore configuré » | Les clés de `app.js` sont encore les exemples. |
| « Vérification impossible » à la connexion | `schema.sql` n'a pas été exécuté entièrement. |
| « Ce compte n'est pas administrateur » | Étape 4 non faite, ou e-mail différent. |
| Rubriques en erreur après une semaine sans visite | Un projet Supabase gratuit peut être mis en pause : relancez-le depuis le tableau de bord. Vérifiez avant le jour J. |
| Modifications invisibles après déploiement | Le cache du navigateur : attendez quelques minutes puis actualisez. |

## Limites à connaître

- La protection anti-spam est simple (champ piège, délai, 20 messages par minute pour tout le site). Gardez la modération activée.
- L'image d'une photo supprimée peut rester en cache quelque temps.

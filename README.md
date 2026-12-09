# Portail de campagnes SONARGES

Version locale du portail Richmedia pour SONARGES, issue du code du [portail TBS](https://github.com/sdmimouni-prog/tbs-education-backoffice-ads) au commit `e134bb9ed07666113afec2d969607d8da5ce19a7`. La structure, les graphiques, les filtres et les fonctions de gestion sont conservés. Le logo SONARGES fourni est utilisé sans modification.

## Démarrer

Prérequis : Node.js 22+, npm et Python 3.

```sh
npm ci
npm run dev
```

- Accueil : http://localhost:8780/
- Dashboard : http://localhost:8780/dashboard.html
- Backoffice : http://localhost:8780/gestion-campagnes.html
- Autre port : `npm run dev -- --port 8782`

Le serveur local écoute uniquement sur cet ordinateur. La connexion est désactivée dans cet aperçu ; l'accueil propose un accès direct au dashboard et à la saisie. Les données sont conservées dans `.data/campaigns.sqlite3`, hors Git. Au premier lancement, le dashboard présente des **chiffres fictifs de démonstration**. La première campagne enregistrée remplace la démonstration. Les sauvegardes locales ne sont pas automatiquement transférées vers Supabase.

## Fonctionnalités

- Vue d'ensemble, filtres par période, plateforme et campagne, tableaux détaillés, export CSV.
- Saisie, modification, archivage et restauration des campagnes.
- Canaux de saisie : Meta, Facebook, Instagram, Google Ads, YouTube, TikTok, Display et LinkedIn.
- Budget prévu et dépenses réelles en **MAD**, impressions, clics, vues, TrueViews, interactions et leads. CTR calculé automatiquement.
- Champs inconnus conservés vides ; zéro signifie une mesure réellement nulle.
- Sauvegardes durables, historique en base et contrôle des versions pour prévenir l'écrasement d'une modification simultanée.
- Dashboard actualisé après une saisie, notamment entre deux onglets.
- En Supabase : authentification e-mail/mot de passe, rôle administrateur Richmedia et rôle lecteur SONARGES. Le lien de gestion est affiché aux administrateurs uniquement ; la base vérifie les permissions.

Les graphiques quotidiens et les audiences ne sont pas inventés à partir des totaux saisis. Ils affichent un état d'attente si les détails sont absents. Les rubriques Influence, SMS, WhatsApp et Emailing sont conservées comme dans la référence ; elles n'ont pas de formulaire de saisie dans cette version. Les API publicitaires ne sont pas connectées.

## Supabase

Le portail local est connecté au projet dédié **sonarges-backoffice-ads** (`dxihmrddbxgnodhpyupd`). Le 9 décembre 2026, les quatre migrations ci-dessous ont été appliquées dans une transaction via le SQL Editor. Les cinq tables `portal_*` sont présentes avec RLS activé. Les inscriptions publiques et connexions anonymes sont désactivées. Les accès API aux campagnes, aux memberships et à la fonction de liste sont refusés sans session utilisateur.

La configuration publique est enregistrée dans `.env.local`, exclu de Git. Pour lancer cet aperçu connecté :

```sh
npm run dev:supabase
```

L'accès au backoffice redirige vers la connexion Supabase. Le premier compte Auth a été créé et confirmé par son titulaire, puis rattaché à SONARGES avec le rôle administrateur. La lecture, la création, la modification, l'historique, le refus d'une modification périmée et l'archivage ont été vérifiés dans Supabase avec ce rôle, dans une transaction annulée à la fin. Aucune campagne de test ne subsiste ; aucune démonstration n'a été importée. Le mot de passe du compte est saisi uniquement par son titulaire.

### Recréer la configuration sur une nouvelle base

Les étapes suivantes servent uniquement à une **base dédiée neuve**. Ne pas réexécuter les migrations sur la base SONARGES déjà installée, ni sur TBS. L'installation actuelle a été réalisée via le SQL Editor, sans journal de migrations CLI.

1. Créer un projet Supabase dédié.
2. Appliquer les migrations dans cet ordre :

   - `supabase/migrations/202610040001_portal.sql`
   - `supabase/migrations/202610060001_sonarges_reporting.sql`
   - `supabase/migrations/202610070001_linkedin_channel.sql`
   - `supabase/migrations/202610070002_detailed_reports.sql`

3. Désactiver les inscriptions publiques dans Authentication. Créer les comptes autorisés et attribuer leur rôle avec `supabase/provision-membership.sql.example`, en remplaçant les UUID d'exemple par les UUID Auth vérifiés.
4. Configurer les URL Auth pour le futur domaine de production. L'interface utilise une connexion par mot de passe ; la récupération du mot de passe se fait pour l'instant auprès de l'administrateur.
5. Copier `.env.example` en `.env.local`, puis renseigner uniquement l'URL et la **clé publique Publishable ou anon** du nouveau projet. Conserver `PORTAL_CLIENT_ID=sonarges`.
6. Tester avec `npm run dev:supabase`. Le serveur construit un aperçu local connecté à Supabase. Les comptes Supabase sont alors requis. Une base vide affiche zéro campagne, sans démonstration.

Ne jamais placer de clé `secret`/`service_role` ni de mot de passe PostgreSQL dans le frontend. Le build refuse les clés privilégiées. Les accès reposent sur les memberships, les politiques RLS et les fonctions SQL contrôlant le rôle. Les migrations ne créent ni utilisateur Auth ni campagne.

## GitHub et déploiement

Dépôt GitHub : [sdmimouni-prog/sonarges-bo](https://github.com/sdmimouni-prog/sonarges-bo), branche `main`. Le projet est indépendant de TBS. Le portail est déployé en production sur [sonarges-bo-opal.vercel.app](https://sonarges-bo-opal.vercel.app/) et utilise le même projet Supabase que l’aperçu connecté. Le dashboard et le backoffice exigent une connexion. Les trois variables publiques du build sont configurées dans Vercel pour Production et Preview ; `.env.local` reste exclu de Git.

`vercel.json` configure le déploiement Vercel : commande `npm run build`, sortie `dist`. Configurer `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` et `PORTAL_CLIENT_ID=sonarges` dans l'environnement du build. Le build de production exige Supabase. `build:local` est réservé à la vérification locale et interdit sur Vercel.

## Vérifications

```sh
npm test
npm run test:server
npm run test:sql
npm run build:local
```

Le test SQL utilise un PostgreSQL temporaire isolé, sans lire de configuration Supabase. Il vérifie les migrations, l'isolation des clients, le refus des écritures lecteur, l'archivage et l'intégrité des rapports. Il est ignoré si `initdb`, `pg_ctl` et `psql` ne sont pas disponibles dans le PATH.

Le contrôle visuel et les essais dans le navigateur sont décrits dans `design-qa.md`. Les captures et données d'essai sont exclues de Git.

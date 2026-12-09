# Contrôle visuel et fonctionnel — SONARGES

Date : 9 décembre 2026.

final result: passed

## Références et captures

Source : portail TBS en ligne, puis même code local au commit `e134bb9` pour comparer des états de démonstration identiques sans utiliser les campagnes réelles de TBS.

- Source desktop : `.data/qa/source-demo-desktop.png`.
- Implémentation desktop : `.data/qa/sonarges-demo-desktop.png`.
- Comparaison complète côte à côte : `.data/qa/comparison-desktop.png`.
- Régions de détail (navigation, titres, cartes et tableau) : `.data/qa/comparison-detail.png`.
- Source et implémentation mobile : `.data/qa/source-demo-mobile.png`, `.data/qa/sonarges-mobile.png`.
- Comparaison mobile complète : `.data/qa/comparison-mobile.png`.
- Backoffice desktop et mobile : `.data/qa/comparison-admin-desktop.png`, `.data/qa/comparison-admin-mobile.png`.
- Accueil local mobile : `.data/qa/sonarges-home-mobile.png`.

Les captures sont conservées localement et exclues de Git. Toutes les comparaisons ont été ouvertes et examinées, y compris les détails lisibles à taille native du desktop.

## Dimensions et états

- Desktop : viewport CSS 1280 × 720, captures pleine page dashboard de 1280 × 2178 et backoffice de 1280 × 1557 pour les deux versions. DPR observé 2 ; les captures fournies par le navigateur sont normalisées à un pixel image par pixel CSS. Aucune mise à l'échelle supplémentaire dans la composition de comparaison.
- Mobile : viewport CSS 390 × 844, DPR 1 ; dashboard 390 × 4086 et backoffice 390 × 2107 pour les deux versions. La largeur du document est de 390 pixels : aucun débordement de page. Les tableaux conservent leur défilement horizontal interne.
- Dashboard : démonstration d'octobre 2026, toutes les plateformes, toutes les campagnes.
- Backoffice : formulaire de nouvelle campagne, liste vide.
- Le contexte de connexion cloud du site de référence diffère volontairement de l'accueil local sans authentification. La version Supabase conserve la connexion e-mail/mot de passe.

## Résultats visuels

Aucune différence P0/P1/P2 restante dans les écrans comparés.

- Typographie : Arial/Helvetica conservée ; mêmes tailles, graisses, interlignages et retours à la ligne, hors textes SONARGES volontairement remplacés.
- Espacements : mêmes marges, grilles, cartes, champs, rayons et hauteurs ; mêmes points de rupture mobile. Le backoffice reste utilisable à 390 pixels.
- Couleurs : palette Richmedia conservée pour correspondre au portail de référence. Fond blanc ajouté aux emplacements du logo SONARGES.
- Images : logo joint recopié sans transformation ; logo Richmedia et icônes du code source conservés. Le visuel publicitaire TBS est remplacé par une carte d'identité SONARGES, car aucun visuel de campagne SONARGES n'a été fourni.
- Contenu : noms SONARGES, montants MAD, données de démonstration explicitement signalées. Pas de campagnes réelles TBS importées. Le lien de gestion supplémentaire est une adaptation fonctionnelle prévue pour les administrateurs.

Historique : première comparaison complète acceptée ; aucune correction visuelle P0/P1/P2 nécessaire après comparaison. Les ajustements du logo et de l'accès local avaient été réalisés avant cette passe.

## Parcours testés dans le navigateur

- Filtre de période : le passage à décembre modifie les indicateurs.
- Filtre de plateforme : Meta affiche uniquement les résultats correspondants.
- Détail d'une plateforme : modale ouverte et fermée correctement.
- Navigation dashboard/backoffice et ouverture du menu mobile.
- Création dans une base QA séparée : 100 000 impressions, 2 500 clics, budget de 10 000 MAD et dépenses de 3 500,50 MAD ; CTR affiché à 2,50 %.
- Modification à 3 000 clics : dashboard à 3 000 clics, CTR à 3,00 %, autres mesures conservées.
- Export : modale puis téléchargement du CSV ; contenu inspecté, montants MAD et valeurs inconnues « — » conservées.
- Archivage : retrait de la liste active ; affichage de la campagne dans les archives.
- Restauration : campagne de nouveau active ; persistance après rechargement de la page.
- Formulaire mobile : champs actifs, actions visibles, pas de débordement du document.
- Accueil local : accès directs dashboard/saisie sans fausse demande de mot de passe.
- Console : aucune erreur ou alerte JavaScript relevée sur le parcours de saisie ; contrôle final également réalisé sur le dashboard.

## Vérifications techniques

- 38 tests JavaScript passés : calculs, filtres, absences de données, Auth, memberships, refus des accès et contrats Supabase et configuration du build.
- 7 tests du serveur local passés : validation, persistance et protection des requêtes.
- 1 test d'intégration SQL passé sur PostgreSQL temporaire : toutes les migrations, règles RLS, isolation entre clients, rôle lecteur et archivage.
- Build local réussi.

## Limites et suite

Le projet Supabase SONARGES n'existe pas encore. Le parcours Auth et les écritures sur ce futur projet devront être validés après sa création ; les tests actuels vérifient le contrat SDK et le SQL localement. Lors de ce contrôle initial, aucun push GitHub ni déploiement n'avait encore été réalisé. Le dépôt cible est désormais documenté dans le README.

Le dessin de la référence est conservé, y compris les petits textes secondaires. Aucun travail de refonte n'a été ajouté. Les données QA restent séparées de la base de l'aperçu utilisateur.

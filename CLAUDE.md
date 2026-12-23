# Mes feuilles Allin — notes pour reprendre le travail

Appli perso de l'utilisateur (technicien SAV Allin, Groupe Hisma) : feuilles d'heures, note de frais, fiches OT (fiches d'intervention).
Compte en ligne (Supabase) avec copie sur le téléphone, IA (lecture des tickets et des fiches, « Mettre au propre ») via un relais.
Une appli sœur, plus simple et hors ligne, existe pour les collègues et le chef : `Thirakor/Mes-heures-Allin`.
Les deux partagent la même partie « heures » : **une correction faite dans l'une est en général à reporter dans l'autre.**

## Façon de travailler
- L'utilisateur n'est pas développeur : réponses en français, simples, en le tutoyant ; textes de l'appli en français, tutoiement.
- Messages de commit en français, qui expliquent le changement pour un non-développeur.
- Travailler sur une branche, pousser, puis **demander avant de fusionner dans `main`** (`main` = site en ligne, GitHub Pages : https://thirakor.github.io/Mes-feuilles-Allin/).
- À chaque changement de fichier de l'appli : augmenter `CACHE` dans `sw.js` (`feuilles-vNN`).
- Lancer les tests avant de pousser ; en ajouter un pour chaque nouveauté.

## Fichiers
- `index.html` : l'appli (reprise d'un artefact Claude : elle appelle `window.claude.use("db" | "user" | "sample" | "downloads")`).
- `supabase-shim.js` : branche ces appels sur Supabase (connexion e-mail + mot de passe, table `docs` filtrée par `user_id`, relais IA, PDF). Contient aussi la vérification des sauvegardes importées.
- `supabase/functions/claude/index.ts` : relais IA (fonction Supabase « claude »). Garde la clé Anthropic ; n'accepte que `OWNER_EMAIL`, adresse confirmée.
  **Il n'est pas déployé par GitHub** : après une modification, le redéployer dans Supabase.
- `sw.js` : hors ligne (copie gardée au bout de 3 s si le réseau traîne ; Supabase jamais mis en cache).
- `lib/` : Supabase 2.119.0, jsPDF 4.2.1 (versions fixes).
- `tests/` + `.github/workflows/tests.yml` : tests automatiques avec un faux Supabase (`faux-compte.js`, `faux-supabase*.js`) et un faux relais IA : rien ne part vers Supabase ni Anthropic.
- `.github/workflows/securite.yml` + `.github/securite/` : robot de sécurité à chaque envoi (clés oubliées dans tout l'historique, failles connues des bibliothèques de `lib/` listées dans `bibliotheques.txt`, bouclier CSP de la page, analyse CodeQL). Il ne corrige rien : croix rouge + explication en français dans « Summary ». **Quand une bibliothèque change de version, mettre à jour `bibliotheques.txt`.**

## Données (une ligne par élément dans la table `docs`, copie dans `localStorage`)
- Comme Mes heures : `profil`, `j_AAAA-MM-JJ` (tasks avec `hs`, `midi`, `absence`, `absDuree`, `absDe`, `absA`, ancien `lieu` / `hs`), `f_…` (frais).
- En plus : `ot_<n°>` (fiches OT, avec le trajet). Les saisies faites hors ligne attendent dans `vallin-attente-v1` et partent au retour du réseau.

## Choix faits (et pourquoi)
- Sécurité : la page ne peut contacter que son site et le Supabase du projet (`connect-src`). Inscriptions fermées dans Supabase, donc pas de bouton « Créer mon compte ».
- Heures sup dans chaque intervention ; bouton « Absence » (motif + Journée / Matin / Après-midi / Heures, « Récup » en heures) ; plus de « Lieu du jour ».
  Sur la feuille, l'absence est écrite dans la grille (même trait que les interventions) : journée 8h15 → 17h15 (16h20 le vendredi), matin 8h15 → pause midi, après-midi pause midi → fin de journée.
- Feuille PDF identique à la feuille papier (une case par quart d'heure, 07h15 → 19h45).
- Design « Verre anthracite » (fin déc. 2026, propre à cette appli ; Mes heures garde l'ancien « clair & aéré ») :
  l'« Anthracite » tout plat du début du mois faisait vieillot / Android aux collègues ; mise en page gardée, habillage façon iPhone.
  Choisi par l'utilisateur parmi trois propositions (Clair, Anthracite, Nuit). Il n'aime pas le bleu foncé.
  Bande gris anthracite en haut (léger reflet rouge) = le document à rendre (semaine, mois, fiche OT) avec « Aperçu » et « Partager » ;
  feuille claire aux coins ronds posée dessus = la saisie ; pastilles de verre pour ce qui est choisi ; rouge Allin réservé aux actions.
  Barre des rubriques (`.nav`, avec pastilles frais / OT à rédiger) flottante en verre, bouton d'ajout (`.dock`) juste au-dessus, sous le pouce.
  Dans `index.html`, tout l'habillage est dans le bloc « habillage verre anthracite » à la fin du style ; la mise en page est avant.
  Police du téléphone (San Francisco sur iPhone) ; Atkinson Hyperlegible Next, embarquée, reste pour les cases n° d'OT, série et immatriculation (0/O, 1/l, 8/B).
- Journée à l'échelle (`railHtml`, `miniDay`) : hauteur du bloc = durée, une couleur par OT gardée toute la semaine (`weekColors`), atelier en gris,
  la pause midi coupe le bloc en deux (« Suite »), un trou se touche pour être rempli. Miniature de chaque jour dans la bande (7 h → 19 h).
- Mouvements : voir « Animations ». Formulaires (`.form`, frais compris) en feuille qui monte du bas (toucher le fond, Échap ou tirer vers le bas = Annuler).
- Pas de bandeau d'installation ni de fiche d'installation ici (appli perso, données aussi dans le compte).

## Animations (23 déc. 2026)
- `animations.css` (durées et courbes, en haut) et `animations.js` : tout ce qui bouge, et rien d'autre. Sans eux, l'appli marche pareil (un test le vérifie).
  Mouvements gratuits de **transitions.dev** (usage libre ; ne pas y copier les « Pro »), les mêmes que dans Quart d'heure.
- `Anim.brancher()` entoure `render`, `renderWeek`, `renderMonth`, `renderOT` : photo de l'écran avant, comparaison une seule fois à l'image suivante, puis on anime ce qui a changé.
  On **va** ailleurs : ça glisse ; on **modifie** : la ligne s'ouvre ou se replie, les totaux tournent (décor posé sur le vrai texte, juste tout de suite).
- Un formulaire fermé garde `data-ferme` le temps de redescendre ; pour l'appli, il est déjà `hidden`.
- iPhone : la courbe se pose sur l'image de départ (`jouer`), pas sur l'animation entière, sinon Safari l'ignore.
- Dans un test qui mesure l'écran : `await auRepos(page)` d'abord.

## Tests
```
cd tests && npm ci && npx playwright test
```
(Dans une session Claude en ligne : `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx playwright test --trace off`.)

## Reste à faire
- Redéployer le relais IA dans Supabase (vérification « adresse confirmée » ajoutée le 4 décembre 2026). Pas urgent : les inscriptions sont fermées.

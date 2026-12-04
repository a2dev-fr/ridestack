# Fonctionnalités Pro

Ce qui est réservé à Ridestack Pro : ce qui est fait, ce qui est décidé pour plus tard, ce qui reste à trancher. À tenir à jour à chaque décision, avec le comparatif du site (busrider-landing, `/pricing`).

## L'offre en bref

- Au lancement : **Free** et **Pro**. **Team** viendra plus tard (flag `team` de `features.config.ts`, pas livré).
- Les comptes et Pro arrivent en 1.1 (feature `accounts`). La 1.0 n'a que Service Bus et aucune fonction Pro : les fonctions Pro à venir y sont marquées Soon seul, sans badge Pro (décidé le 28/10/2026, en remplacement du badge Pro devant Soon) : la 1.0 sort gratuite, et Pro ne sera lancé que si l'app trouve son public. Le badge revient de lui-même dans les builds avec comptes (`FEATURE_ACCOUNTS`).
- Compte optionnel, sans mot de passe. Chaque appareil reçoit une licence signée qui marche 14 jours hors ligne. 3 appareils par compte.
- Offre de lancement : 90 jours de Pro sans carte, une fois par compte, jusqu'au 31 mars 2027, puis 2,99 € au lieu de 3,99 € (décidé le 27/10/2026, canvas « comptes et abonnements »).

## Faites

| Fonction | Ce que Pro ouvre | Où c'est vérifié |
|---|---|---|
| Assistants IA (serveur MCP) | Claude, Codex et les autres clients MCP lisent les files et les messages par Ridestack. Sur les connexions réglées « Read & change », ils demandent des modifications (envoi, resoumission, purge, entités…) que l'utilisateur valide une à une dans Ridestack. PROD reste verrouillée, déverrouillable en lecture seule pour un temps. | Main : `src/main/mcp/server.ts` ne lance le serveur qu'avec Pro et le met en pause quand Pro se termine (le réglage est gardé). Fenêtre : `showPro('ai')` quand on l'active sans Pro. |
| Copies vers une autre connexion (Resend…, « Another connection » : le dialogue pour plusieurs messages, l'éditeur pour un seul) | Envoyer des messages, modifiés ou non, à une file ou un topic d'une autre connexion enregistrée : un cas de production reproduit sur un broker local, par exemple. Vers une connexion dont l'environnement demande confirmation (PROD), il faut taper le nom de la destination. Décidé le 28/10/2026 (choix 6A du canvas « renvoyer des messages »). | Main : `requirePro('Copies to another connection')` dans `ipc/resend.ts` (canaux `resend:destinations` et `resend:send`, enregistrés seulement dans les builds avec comptes). Fenêtre : `showPro('resendElsewhere')` ; marqué Soon dans les builds sans comptes. Le renvoi dans la même connexion n'est pas concerné. |

## Décidées pour plus tard

Rien pour l'instant.

## Restent gratuites

- Parcourir tous les brokers, RabbitMQ, ActiveMQ et Artemis compris (décidé le 27/10/2026).
- Azure Queue Storage, avec son propre flag `queueStorage`, publié à partir de la prochaine version : lire, envoyer, modifier et renvoyer, les dead letters d'Azure Functions (décidé le 11/11/2026, canvas « Ridestack — Azure Queue Storage », choix 7A). Le comparatif du site (busrider-landing, `/pricing`) et la fiche du Store sont à mettre à jour.
- Les brokers locaux : créer, démarrer, vider ou recopier un émulateur Service Bus sur le poste, vide ou copié d'un namespace. Livrés à partir de la prochaine version, gratuits, y compris une fois les comptes et Pro livrés (décidé le 10/11/2026 ; auparavant prévus dans Pro). Le comparatif du site (busrider-landing, `/pricing`) est à mettre à jour.

## À trancher

- Le nombre d'offres : 3 ou 4.
- Deux fonctions sont prévues dans la roadmap 0.2 avec Pro, sans que leur place, Free ou Pro, soit décidée :
  - la recherche dans tout le namespace ;
  - la sauvegarde avant une purge.
- Les assistants IA qui agissent (MCP en écriture) sont faits : ils font partie du serveur MCP, donc de Pro tant que celui-ci l'est.

## Ajouter une fonction Pro

1. **Main.** Refuser sans Pro avec `requirePro('<Nom>')` (`src/main/account/account.ts`). Le message devient « <Nom> are part of Ridestack Pro. » Pour un service qui tourne, suivre `onProChange()`, comme le serveur MCP.
2. **Fenêtre.**
   - Savoir si Pro est ouvert : `usePro()`.
   - Proposer Pro : `showPro(feature)` ouvre le `ProDialog`. Ajouter la clé à `ProFeature` (`hooks/useAccount.ts`) et son texte à `FEATURES` (`components/account/ProDialog.tsx`).
   - Marquer la commande avec le `ProBadge`.
3. **Statistiques.** `pro_dialog_shown` porte `feature` : ajouter la nouvelle valeur dans la section « Usage statistics » du README.
4. **Builds sans comptes.** `usePro()` vaut toujours vrai et `requirePro()` ne refuse rien : la fonction reste ouverte. Annoncée avant d'être livrée, elle est marquée `SoonButton` ou `SoonChip` avec `pro`, qui n'affiche que Soon et « Coming in a future version » tant que les comptes ne sont pas livrés ; dans un build avec comptes, le badge Pro passe devant Soon et l'infobulle dit « Coming with Ridestack Pro ». Aujourd'hui : Another connection (Resend…). Les assistants IA sont livrés depuis la 1.0.2, sans comptes : gratuits jusqu'à la 1.1.
5. **Ce document et le comparatif du site** : les mettre à jour.

# Migration lint, React Hooks et Forge — recette du 30 octobre 2026

## Changement et stratégie de fusion

Base : `ee9bb6e` sur master. PR de migration : [#54](https://github.com/a2dev-fr/busrider/pull/54). Les têtes des PR Dependabot #28, #29, #31, #32, #34 et #37 sont intégrées comme ancêtres Git ; la PR groupée doit être fusionnée avec un commit de merge pour conserver cette filiation et éviter un master intermédiaire incompatible.

La migration comprend ESLint 9 en flat config, un resolver TypeScript pour les exports ESM, React Hooks 7, tous les packages Forge 8, Fuses 2, Vite 8 et son plugin React 6. TypeScript reste en 6 et ESLint en 9 : #33 et #36 ne font pas partie de l'autorisation des étapes 1 à 3 et restent bloquées par leurs peers.

Les règles historiques TypeScript, imports, Hooks et restrictions IPC/API sont conservées. Les diagnostics supplémentaires du compilateur React sont introduits comme warnings, avec un plafond de 116 dans la commande de lint ; ils restent visibles et un dépassement échoue. La [documentation React](https://react.dev/reference/eslint-plugin-react-hooks) décrit cette adoption progressive. Il ne s'agit pas de 116 correctifs de comportement : cette dette reste à traiter. Deux directives devenues inutiles ont été retirées.

Le main et le preload utilisent `main.cjs` et `index.cjs`, avec adaptation du bytecode `main.jsc`, des source maps et de la symbolication. La séparation du code tiers et du code obfusqué utilise le chunking Rolldown.

## Régression détectée et corrigée avant fusion

La première lecture Service Bus après migration échouait avec `this.container.get_option is not a function`. Le bundle CommonJS de Rolldown perdait le mode strict nécessaire aux appels non liés d'AMQP. `output.strict: true` dans les configs main/preload rétablit la sémantique attendue. Un test construit réellement un bundle avec la configuration main et exerce `rhea-promise` pour détecter le retour de ce défaut.

Le test fonctionnel a été repris après arrêt/reconstruction complète : un simple redémarrage Electron ne rechargeait pas la configuration Vite. Les erreurs de sélecteurs du pilote et les captures prises avant une fin de rendu n'ont pas été comptées comme des défauts produit ni comme des succès de recette.

## Recette fonctionnelle de développement

Exécutée avec le skill `run-ridestack`, une fenêtre hors écran, un profil distinct du profil utilisateur et uniquement l'émulateur lancé pour la recette. Le périmètre principal est `--features none` (V1 livrée). Aucun namespace réel, vote ou feedback n'a été utilisé ; les statistiques du profil de test sont désactivées.

| Domaine | Parcours et résultats observés |
| --- | --- |
| Démarrage V1 | Accueil et API preload opérationnels ; fonctions non livrées signalées Soon. |
| Connexion | Chaîne incomplète : sauvegarde et connexion désactivées ; chaîne complète : connexion locale réussie. |
| Sauvegarde | Connexion `migration-local` sauvegardée et épinglée ; deux onglets ouverts indépendamment. |
| Lecture | Queues, topics et subscriptions chargés ; lecture de `orders`, compteurs et dead letters. |
| Pagination | Premier lot de 50 sur 111, puis `Load all` jusqu'aux 111 messages. |
| Live tail | Ajout de 80 messages par l'outil de seed pendant le live ; la liste chargée passe de 36 à 116 avant les mutations ultérieures. |
| Recherche | Recherche `migration.live` : exactement 1 message parmi les 116 chargés. |
| Envoi rapide | Texte `Migration Forge 8 — éè 漢字` envoyé ; statut Sent et corps relu dans l'inspecteur. |
| Inspecteur | Corps texte puis JSON/Unicode, onglets System/Properties ; passage entre détails à droite et en bas. |
| Composer | JSON formaté, destination modifiée, label, TTL de 10 min et propriété `kind=invoice` ; arrivée vérifiée dans `migration-qa`. TTL négatif signalé invalide dans le formulaire. |
| Dead-letter | Déplacement du message de test : DLQ 1, raison `MovedByRidestack`, corps JSON conservé. |
| Resoumission | Propriété applicative relue ; corps modifié avec `replayed=true`, aperçu Diff ; resoumission avec retrait de la DLQ : actif 1/DLQ 0 et corps modifié relu. |
| Suppression | Annulation du dialogue sans suppression, puis suppression confirmée du message de test. |
| Queue | Nom avec espace refusé ; création de `migration-qa`, édition du max delivery count à 7, valeur relue dans Properties. |
| Duplication | Duplication avec la valeur 7 conservée, création de la copie puis suppression ; annulation de suppression vérifiée au préalable. |
| Topic et subscription | Création de `migration-events` avec subscription `invoices` et règle SQL `kind = 'invoice'`, relue dans Rules. |
| Routage SQL | Deux envois depuis le Composer : `kind=invoice` puis `kind=order`. La subscription reçoit uniquement `migration.routed`, pas `migration.filtered`. |
| Purge | Annulation puis confirmation de la purge du message de la subscription ; contrôle SDK final : 0 message actif dans cette subscription. |
| Envoi multiple | Trois copies envoyées avec `{{$n}}` et `{{$uuid}}`, visibles en queue ; le message programmé suivant contient `n=4` et un UUID substitué. |
| Programmation | Programmation à +5 minutes : 3 actifs + 1 scheduled ; suppression du scheduled : retour à 3 actifs et disparition de la ligne scheduled. |
| Thème et paramètres | Passage du thème sombre au clair, Settings et Privacy consultés ; les deux statistiques restent Off. |
| Lecture seule | Profil sans environnement mis en Read only : envoi, purge et création d'entités verrouillés, lecture et Load all autorisés ; permissions de test rétablies ensuite. |
| Console | Collecte finale du parcours : zéro erreur ou warning de la fenêtre. Les avertissements du chargeur natif futur de Vite sont dans le log de build, pas dans la console applicative. |

Les traces UI, logs, captures et fixtures sont conservés sous `.ridestack-run/migration/` (ignoré par Git). Les écritures et suppressions ci-dessus concernent exclusivement les données synthétiques de l'émulateur de recette.

Un contrôle SDK indépendant de la campagne dev confirme : max delivery count 7, copie supprimée, subscription purgée à 0, trois copies avec compteurs 1/2/3 et trois UUID distincts, zéro scheduled après annulation, 111 messages actifs dans orders avec deliveryCount 0 et corps Unicode conservé. Après redémarrage, la connexion épinglée et « Reopen migration-qa » fonctionnent et retrouvent les trois messages.

## Paquet protégé et fonctions de développement

L'exécutable Windows produit a été lancé sans port de débogage, avec un profil dédié fourni par `--user-data-dir`. Le profil a été préparé sans statistiques, sans copie de données utilisateur. Le skill `computer-use` a piloté sa vraie interface et les dialogues Windows : connexion à l'émulateur propre à cette recette, lecture de 35 messages, export JSON de ces 35 messages, réouverture par Ctrl+O et envoi du lot vers invoices. Un contrôle SDK indépendant confirme 57 messages dans invoices (22 initiaux + 35 importés), identifiants/corps/propriétés applicatives conservés pour les 35 nouvelles séquences, types numériques conservés et deliveryCount 0. Orders conserve ses 35 messages : l'export n'a pas consommé les originaux. Preuve : `packaged-verification.json` et `packaged-export.json`.

Le build de production utilise le port d'administration standard 5300 pour une chaîne d'émulateur externe. Un premier essai sur un port dynamique n'a donc pas pu lister les entités ; l'essai a été repris sur 5300 après vérification que le port était libre, avec uniquement l'émulateur de recette. Le garde-fou interdisant CDP en production et les fuses restent actifs.

Un contrôle supplémentaire du mode dev par défaut (fonctions 1.1 actives, compte Pro simulé) a créé un broker local en clonant les 3 queues et 2 topics du seul namespace synthétique. Ce parcours a révélé une concaténation de classes atomiques déjà présente dans `LocalSetupView` ; les deux icônes utilisent maintenant `mergeClasses`. La création a été rejouée sans erreur de console. Les brokers de test sont arrêtés par le skill.

Après le premier passage du mode V1 au mode dev complet, le cache de prébundling Vite a nécessité un rechargement de la fenêtre pour afficher l'accueil ; le redémarrage suivant dans ce même mode a réussi directement. Ce comportement transitoire de développement est conservé comme réserve, sans l'assimiler à un défaut du paquet de production ni affirmer qu'il est corrigé.

## Vérifications techniques

- Installation propre `npm ci`, typage, lint : réussite ; lint = 0 erreur et 116 warnings historiques de compiler React.
- `npm test` : 91 tests réussis, dont les tests ajoutés pour les frontières de lint, les piles `.cjs` et la sémantique AMQP du bundle réel.
- CI ajoutée sur Windows et Linux, actions épinglées par SHA ; première exécution réussie sur les deux OS. Les contrôles sont relancés sur le dernier commit avant fusion.
- Production : obfuscation et bytecode actifs avec les réglages de production par défaut ; sorties Squirrel et MSIX fabriquées. ASAR inspecté : `main.cjs`, `main.jsc`, `index.cjs`, aucune source map, aucun binaire relais/emulateur V1. Fuses Node/NodeOptions/inspection désactivés, intégrité ASAR et chargement depuis ASAR activés. Lancement et export/réimport du paquet validés ci-dessus.

## Limites de la conclusion

La recette valide les parcours locaux décrits, pas les quotas, l'authentification et les incidents réseau d'un namespace Azure de production. Les fonctions 1.1 ne sont pas livrées dans le paquet V1. La création de DEB/RPM et l'installation Store ne peuvent pas être déduites de la fabrication Windows ; aucune modification des paramètres de sécurité Windows ni installation globale n'est nécessaire à cette recette.

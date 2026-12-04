# Plan de refonte multi-broker : Azure Service Bus, RabbitMQ, ActiveMQ

Statut : **phases 0, 1, 2 et 3 terminées** pour l'application, les tests unitaires (`tests/otherBrokers.test.mjs`) et la fiche Store (`docs/STORE_LISTING_1.1.md`). L'offre Pro (branche licence) reste hors scope 1.1. Branche `claude/release-1.1`.

### Avancement

| Lot | État | Écarts par rapport au plan |
|---|---|---|
| 0.1 Moteurs communs | fait | `OrderedSettlePass` extrait dès ce lot. Ajout de `RIDESTACK_DATA_DIR` (dossier de données isolé pour les tests) et du support de l'émulateur Service Bus (`dev/brokers`). |
| 0.2 Entités opaques | fait | Le registre des sections vient du provider (`BrokerInfo.sections`). |
| 0.3 Messages génériques | fait | Les champs propres à Service Bus restent à plat dans `MessageDto` (optionnels, absents ailleurs) au lieu d'un sous-objet `servicebus`. |
| 0.4 Capacités | fait | `deadLetter` vaut `subqueue` ou `none` ; la file liée (RabbitMQ, ActiveMQ) arrive avec ces brokers. |
| 0.5 Connexions v2 | fait | Formulaires par broker dans `src/renderer/brokers/forms.tsx`. |
| 0.6 Textes, télémétrie, docs | fait | La propriété `broker` est ajoutée par main à tout événement envoyé pendant une connexion. |
| 1a/1b RabbitMQ : connexion, lecture, actions | fait | AMQP 0-9-1 avec `amqplib` plutôt qu'AMQP 1.0 avec `rhea` : `get` puis `nack` avec remise en file pour l'instantané. La lecture d'un instantané demande confirmation sur toutes les connexions, pas seulement en PROD. Quorum avant 4.3 : refusé, sans forçage possible. |
| 1c RabbitMQ : administration et bindings | fait | Export `/api/definitions` (sans paramètres d'exécution) et import élément par élément. Les policies se lisent dans l'onglet Propriétés (« Effective policy »). La boîte de collage reconnaît les URI `amqp://` et `amqps://` dans `src/shared/connectionDetect.ts`. |
| 2 ActiveMQ Classic et Artemis | fait | Les actions passent par AMQP avec un sélecteur `JMSMessageID` sur les deux brokers, Jolokia ou pas : rien n'est verrouillé et l'id Artemis qui change après un déplacement ne compte plus. Un message sans id (ou avec un id UUID ou binaire) se lit mais ne se cible pas. Classic : la DLQ partagée est attribuée par le `browse()` Jolokia (une page, 400 messages par défaut). Sans Jolokia : pas de dead letters. Pas de suivi en direct. Mesuré : le browse AMQP de Classic n'est pas plafonné à 400 (1 200 lus). |
| 3 Finitions | fait | README, CLAUDE.md, description du paquet, page d'accueil vide pour les quatre brokers + Azure Queue Storage, fiche Store (`docs/STORE_LISTING_1.1.md`) et tests automatisés (`tests/otherBrokers.test.mjs`). Offre Pro (branche licence) reportée hors 1.1. |
| Parité avec Service Bus (10/11/2026) | fait | Suivi en direct ActiveMQ et Artemis : Artemis continue de livrer sur le lien de browse arrivé au bout ; Classic non, donc chaque relecture filtre sur `JMSTimestamp` (le broker l'horodate quand l'expéditeur ne le fait pas), avec 15 s de marge ; un message renvoyé avec une date ancienne n'y apparaît pas. Déplacer et resoumettre avec modifications sur les trois brokers (`copyOf`) ; RabbitMQ publie la copie en `mandatory` (une copie qu'aucune file ne prend laisse l'original). Envoi programmé : Artemis (`x-opt-delivery-time` en long, annulé par Jolokia `removeMessages`), Classic (`x-opt-delivery-delay`, seulement si Jolokia montre le planificateur actif ; pas d'annulation : ses tâches ne portent pas l'id du message en AMQP). Export/import RabbitMQ au format `/api/definitions` (sans les paramètres d'exécution), import élément par élément. Edit des files et adresses Artemis, Duplicate sur RabbitMQ et Artemis. Restent propres à Service Bus : le nouveau dialogue d'entité (mots simples, schéma), les brokers locaux. |
| Rebase sur le redesign | fait | `master` a reçu le redesign (onglets de connexion, barre de commandes, nouvelle sidebar, vue d'ensemble, page Réglages). Une `BrokerSession` par onglet (id de session sur chaque canal `broker:*`), et les nouveaux composants rendus génériques (entités, capacités, vocabulaire). Les favoris sont gardés par id d'entité (ceux de Service Bus restent valides). Le travail d'avant le rebase reste sur `claude/multi-broker-pre-redesign`. |

## 1. En bref

- **Objectif.** Ridestack passe d'un client Azure Service Bus à un client multi-broker : Azure Service Bus, RabbitMQ 4.x, ActiveMQ Classic et Artemis. Service Bus ne doit rien perdre.
- **Principe.** Chaque broker devient un *provider* dans le process main, derrière une interface commune. Chaque provider déclare ses **capacités**, et l'interface affiche ou masque ce que le broker sait faire. Le renderer ne connaît plus de notions propres à Service Bus, sauf dans des modules d'interface propres à chaque broker.
- **Lecture des messages.** RabbitMQ 4, ActiveMQ Classic et Artemis parlent tous AMQP 1.0, et `rhea` est déjà embarqué (via `@azure/service-bus`). Un module AMQP 1.0 commun sert à lire et envoyer les messages sur les trois. L'administration passe par l'API de chaque broker : HTTP Management pour RabbitMQ, Jolokia pour ActiveMQ et Artemis.
- **Ordre.**
  1. Phase 0 : socle multi-broker, sans changement visible.
  2. Phase 1 : RabbitMQ, le plus gros marché.
  3. Phase 2 : ActiveMQ Classic puis Artemis.
  4. Phase 3 : finitions et offre Pro.
- **Charge estimée, pour un développeur seul.**

  | Phase | Durée |
  |---|---|
  | 0. Socle | 3 à 5 semaines |
  | 1. RabbitMQ | environ 3 semaines |
  | 2. ActiveMQ Classic et Artemis | 3 à 4 semaines |
  | 3. Finitions | 1 à 2 semaines |
  | **Total** | **10 à 14 semaines** |

## 2. Point de départ

Mesuré sur `master` (4a0c572), environ 16 700 lignes.

- **Process main.**
  - [ServiceBusService.ts](../src/main/services/ServiceBusService.ts) (1 305 lignes) et [entityAdmin.ts](../src/main/services/entityAdmin.ts) concentrent tout le SDK Azure. Aucun import du SDK ni de `rhea` ne sort de `src/main/services`.
  - [ipc/serviceBus.ts](../src/main/ipc/serviceBus.ts) déclare 36 canaux `sb:*`.
  - Une partie du code est déjà indépendante du broker, mais mêlée au code Service Bus :
    - la boucle de flux de messages (phases *catchup* puis *tail*, annulation, tolérance aux erreurs, compteurs envoyés à intervalle régulier) ;
    - le créneau d'opération unique (`startOperation`), la progression et l'annulation.
- **Types partagés.** [types.ts](../src/shared/types.ts) encode la sémantique Service Bus :
  - `PeekTarget` (`{queue}` ou `{topic, subscription}`) ;
  - `sequenceNumber`, qui sert de curseur, d'identité de message et de cible des actions groupées ;
  - `MessageState` (`active`, `deferred`, `scheduled`), la sous-file dead-letter, `EntityConfig` (durées ISO, statuts, forwarding), `RuleFilter` (SQL ou corrélation) et `NamespaceExport`.
- **Connexions.**
  - [ConnectionsStore.ts](../src/main/services/ConnectionsStore.ts) chiffre une **chaîne de connexion** unique.
  - L'endpoint est extrait avec le motif `Endpoint=sb://`.
  - `LastEntity` ne connaît que les files et les abonnements.
- **Renderer.**
  - **Identité des entités.** Elle tient dans des clés texte `q:<nom>` / `s:<topic>/<abonnement>`, reconstruites à trois endroits.
  - **Arbre de la sidebar.** Il est figé : sections Queues et Topics, profondeur 0, 1 ou 2.
  - **Lecture des messages.** C'est [MessageSection.tsx](../src/renderer/components/MessageSection.tsx) qui pilote la lecture, pas `useServiceBus`. Le numéro de séquence y sert de curseur (`nextSeqRef`), de clé de déduplication, d'id de ligne et de tri par défaut.
  - **Composants propres à Service Bus.** `RulesSection`, `EntityEditorDialog`, l'import/export de namespace, et le panneau d'ajout de connexion (`AddConnectionPanel`, chaîne SAS).
  - **Vocabulaire.** « namespace », « Service Bus can't… » et « Label (subject) » apparaissent dans une trentaine d'endroits.
- **Déjà indépendant du broker, à garder tel quel :**
  - le corps exact des messages (`shared/messageBody.ts`) ;
  - le typage des propriétés (`shared/properties.ts`) ;
  - les plages de dates ;
  - les environnements et leurs couleurs ;
  - le chiffrement `safeStorage` ;
  - la télémétrie et son contrôle dans main ;
  - la remise à zéro au rechargement ;
  - les flags `ui`, les boîtes de dialogue fichiers et le journal.

## 3. Ce que chaque broker permet

Faits vérifiés en octobre 2026. Les sources sont en fin de document.

| Capacité | Azure Service Bus | RabbitMQ 4.x | ActiveMQ Classic 6.3 / 5.19 | Artemis 2.5x |
|---|---|---|---|---|
| **Lister les entités** | SDK admin | API HTTP Management (`/api/queues`, `/api/exchanges`, `/api/bindings`, paginé) | Jolokia `queryQueues`. Sans Jolokia (Amazon MQ, accès fermé) : noms saisis à la main | Jolokia `listAddresses` / `listQueues` (paginé) |
| **Compteurs** | actifs, dead-letter, programmés | ready, unacked | `QueueSize`, `EnqueueCount`, `ConsumerCount` | `getMessageCount`, `countMessages(filtre)` |
| **Lecture sans retirer** | peek, vraiment non destructif | **Streams** : oui, par offset. **Files classiques et quorum : non**, on prend puis on remet (lecture intrusive) | AMQP 1.0 `distribution-mode=copy` : vrai browse non destructif | AMQP 1.0 `distribution-mode=copy` : vrai browse non destructif |
| **Curseur pour reprendre** | numéro de séquence | offset (streams) ; sinon aucun : un instantané des N premiers | lien de browse gardé ouvert | lien de browse gardé ouvert (l'id Artemis n'est pas filtrable) |
| **Suivi en direct** | oui | streams : oui ; files : non | relecture périodique, petites files seulement | idem |
| **Date d'arrivée** | posée par le broker | streams : broker ; sinon `timestamp` du producteur, s'il existe | `JMSTimestamp` (producteur) | producteur |
| **Dead-letter** | sous-file | file reliée par une dead-letter exchange (policy ou arguments), en-têtes `x-death` / `x-opt-deaths` | `ActiveMQ.DLQ` partagée ou `ActiveMQ.DLQ.Queue.<nom>` | adresse `DLQ`, en-têtes `_AMQ_ORIG_*` |
| **Agir sur un message** | prise dans l'ordre (verrouille ceux d'avant) | prise dans l'ordre sur l'instantané, identité par empreinte | Jolokia `removeMessage` / `moveMessageTo` / `retryMessage`, ou AMQP avec un sélecteur sur `JMSMessageID` | Jolokia `removeMessage(s)` / `moveMessages` / `retryMessage(s)` (l'id change à chaque déplacement) |
| **Purge complète** | oui | oui (messages ready seulement) | `purge()` | `removeMessages` avec filtre vide |
| **Purge par date** | oui (scan) | non | sélecteur sur `JMSTimestamp` (à vérifier) | filtre (à vérifier) |
| **Envoi avec propriétés typées** | oui | AMQP 1.0 (`/exchanges/:x/:rk`, `/queues/:q`) | AMQP 1.0 (Jolokia n'envoie que des propriétés texte) | AMQP 1.0 |
| **Administration** | files, topics, abonnements, règles | files, exchanges, bindings (policies en lecture) | `addQueue` / `removeQueue` / `addTopic` / `removeTopic` | `createAddress`, `createQueue`, `updateQueue`, `destroyQueue` |
| **Export de configuration** | JSON maison | natif : `/api/definitions` | — | — |

Les points qui orientent la conception :

1. **RabbitMQ n'a pas de lecture non destructive**, sauf sur les streams.
   - « Lire » revient à prendre les messages puis à les relâcher. Pendant ce temps, les consommateurs ne les voient pas, et ils reviennent marqués `redelivered`.
   - Sur les quorum queues **avant 4.3**, chaque remise compte dans `delivery-limit`, fixé à 20 par défaut depuis 4.0. Au-delà, le message part en dead-letter ou est supprimé.
   - Depuis 4.3, un `released` (AMQP 1.0) ou un `nack` ne compte plus. Il ne faut jamais utiliser `reject` pour relâcher un message.
2. **ActiveMQ Classic récent ferme Jolokia par défaut.**
   - La console n'écoute qu'en local, il faut le rôle `admins`, seul POST est accepté, et un en-tête `Origin` est obligatoire.
   - Le code en cours de développement (`main`) n'autorisera plus que la lecture : purge, déplacement et suppression y seront refusés.
   - Il faut donc un mode « AMQP seul » et des messages d'erreur qui expliquent comment ouvrir l'accès (`jolokia-access.xml`).
3. **Les sorties « browse » de Jolokia sont tronquées.**
   - Classic s'arrête à 400 messages (`maxBrowsePageSize`) et renvoie 255 octets de corps.
   - Artemis coupe propriétés et corps à 256 octets.
   - **Toute lecture de contenu passe donc par AMQP 1.0.** Jolokia ne sert qu'aux listes, aux compteurs et à l'administration.
4. **L'API HTTP Management de RabbitMQ ne remplace pas AMQP.**
   - Son `get` est documenté comme réservé au diagnostic.
   - Elle publie de façon peu efficace.
   - Elle est en revanche indispensable pour lister les files, que l'API de gestion AMQP 1.0 ne sait pas énumérer.

## 4. Architecture cible

### 4.1 Vue d'ensemble

```
renderer
  hooks (useBroker, useConnection)  +  CapabilitiesContext  +  modules UI par broker
        │  window.electronAPI (noms neutres)
preload │  ipcRenderer.invoke('broker:*')
        ▼
main
  ipc/broker.ts ──► BrokerSession (provider actif, remis à zéro au rechargement)
                       │
     moteurs communs : MessageStreamEngine, OperationRunner, OrderedSettlePass
                       │
     ┌─────────────────┼──────────────────┬───────────────────────┐
  ServiceBusProvider  RabbitMqProvider   ActiveMqClassicProvider   ArtemisProvider
  (@azure/service-bus) (HTTP Mgmt + AMQP) (Jolokia + AMQP)         (Jolokia + AMQP)
                       └──────── amqp10/ (rhea : browse, envoi, propriétés typées) ┘
```

### 4.2 Arborescence

```
src/shared/broker/          types IPC communs, sans import Node/Electron
  entity.ts                 EntityId, EntityNode, EntityKind
  capabilities.ts           BrokerCapabilities, vocabulaire
  connection.ts             BrokerKind, ConnectionConfig (non secret), descripteurs de formulaire
  message.ts                MessageDto générique, curseur opaque
src/main/brokers/
  provider.ts               interface BrokerProvider et ports optionnels
  registry.ts               BrokerKind → fabrique
  session.ts                provider actif, resetBroker()
  engine/                   messageStream.ts, operations.ts, orderedSettle.ts
  amqp10/                   client rhea : browse, réception, envoi, amqpProperties.ts (déplacé)
  servicebus/               ServiceBusProvider.ts (ex-ServiceBusService), entityAdmin.ts
  rabbitmq/                 RabbitMqProvider.ts, managementApi.ts (fetch typé)
  activemq/                 ClassicProvider.ts, ArtemisProvider.ts, jolokia.ts
src/main/ipc/broker.ts      canaux broker:* (remplace sb:*)
src/renderer/brokers/
  servicebus/               EntityEditor, RulesTab, ConnectionForm, vocabulaire
  rabbitmq/                 BindingsTab, ConnectionForm, …
  activemq/                 ConnectionForm, …
  index.ts                  BrokerKind → BrokerUi
```

La règle de [CLAUDE.md](../CLAUDE.md) est étendue : aucun SDK ni `rhea` en dehors de `src/main/brokers`. Le paquet `long`, importé sans être déclaré, est ajouté à `package.json` ou retiré.

### 4.3 Entités : des identifiants opaques

Le renderer ne décode plus les entités : il manipule un **`EntityId` opaque** produit par le provider.

```ts
type BrokerKind = 'servicebus' | 'rabbitmq' | 'activemq' | 'artemis';

/** Construit et décodé par le provider seulement, ex. "sb:q:orders", "rmq:/:q:orders". */
type EntityId = string & { readonly __brand: 'EntityId' };

type EntityKind =
  | 'group'          // nœud de regroupement : section Queues, vhost RabbitMQ, adresse Artemis
  | 'queue' | 'topic' | 'subscription'
  | 'exchange';

interface EntityNode {
  id: EntityId;
  parentId?: EntityId;
  kind: EntityKind;
  name: string;
  /** Peut être ouvert dans le panneau de détail (lecture de messages). */
  browsable: boolean;
  /** Peut recevoir un envoi. */
  sendable: boolean;
  /** Enfants chargés à l'ouverture du nœud (abonnements d'un topic, files d'une adresse). */
  lazyChildren: boolean;
  counts?: { active?: number; deadLetter?: number; scheduled?: number; inFlight?: number };
  /** File dead-letter reliée (RabbitMQ, ActiveMQ) quand elle n'est pas une sous-file. */
  deadLetterOf?: EntityId;
  deadLetterTarget?: EntityId;
}
```

- **Sidebar.** Elle devient un arbre générique : le provider renvoie des nœuds racines, puis les enfants à l'ouverture. `Selection`, `LastEntity`, les plages de dates par entité et les `purgeVersions` se rangent tous par `EntityId`.
- **Migration.** Les `lastEntity` enregistrés sont convertis : une file devient `sb:q:<nom>`, un abonnement `sb:s:<topic>/<nom>`.
- **Dead-letter.**
  - **Service Bus :** l'onglet Dead-letter reste une sous-file (`subqueue: 'deadLetter'` dans la cible).
  - **RabbitMQ et ActiveMQ :** l'onglet ouvre la file reliée (`deadLetterTarget`) quand le provider l'a trouvée.

### 4.4 Messages : identité et curseur opaques

```ts
interface MessageDto {
  /** Identité stable dans la liste : seq Service Bus, id Artemis, JMSMessageID, offset de stream, empreinte RabbitMQ. */
  key: string;
  /** Position affichable (n° de séquence, offset), si le broker en a une. */
  position?: number;
  messageId?: string;
  subject?: string;
  body: unknown;                         // inchangé (shared/messageBody.ts)
  properties?: Record<string, unknown>;  // inchangé
  propertyTypes?: Record<string, PropertyType>;
  enqueuedTimeUtc?: string;
  enqueuedTimeSource?: 'broker' | 'producer';
  deliveryCount?: number;
  redelivered?: boolean;
  deadLetter?: { reason?: string; description?: string; source?: string };
  /** Propriétés système propres au broker, affichées telles quelles (x-death, JMSPriority, routing key…). */
  system?: Record<string, unknown>;
  /** Champs Service Bus (state, sessionId, partitionKey, scheduledEnqueueTimeUtc), dans un sous-objet. */
  servicebus?: { state?: MessageState; sessionId?: string; partitionKey?: string; scheduledEnqueueTimeUtc?: string };
}

interface MessageStreamBatch {
  requestId: string;
  items: MessageDto[];
  phase: 'catchup' | 'tail';
  /** À renvoyer tel quel pour lire la suite ; absent = pas de suite. */
  nextCursor?: string;
}
```

- **Côté renderer.** `MessageSection` remplace `nextSeqRef` par `nextCursor`, et déduplique et sélectionne sur `key`. Le tri par défaut devient « ordre du broker ». Les actions groupées envoient des `key`.
- **Côté main.** Chaque provider interprète le curseur à sa façon :
  - **Service Bus :** le numéro de séquence suivant ;
  - **stream RabbitMQ :** l'offset ;
  - **ActiveMQ et Artemis :** l'id d'un lien de browse gardé ouvert, avec une durée de vie limitée ;
  - **file RabbitMQ classique :** pas de curseur, la lecture est un instantané.

### 4.5 Capacités

Déclarées par le provider après la connexion : certaines dépendent de la version, comme le comportement des remises sur RabbitMQ selon 4.0–4.2 ou 4.3+.

```ts
interface BrokerCapabilities {
  browse: 'peek' | 'copy' | 'acquireRelease' | 'none';   // par type d'entité si besoin
  /** Plafond de lecture (instantané RabbitMQ, browse limité). */
  browseLimit?: number;
  resumableCursor: boolean;   // Charger plus, Tout charger
  liveTail: boolean;
  enqueuedTime: 'broker' | 'producer' | 'none';            // timeline, filtre de dates
  deadLetter: 'subqueue' | 'linkedQueue' | 'none';
  scheduled: boolean; deferred: boolean; sessions: boolean;
  actions: { delete: boolean; deadLetter: boolean; resubmit: boolean; move: boolean; cancelScheduled: boolean };
  purge: { full: boolean; byDate: boolean };
  admin: { create: EntityKind[]; edit: EntityKind[]; delete: EntityKind[] };
  routing: 'rules' | 'bindings' | 'none';                  // onglet Règles ou Bindings
  configExport: boolean;
  send: { typedProperties: boolean; fields: SendField[] }; // champs du formulaire d'envoi
  /** Un avertissement doit précéder la lecture (RabbitMQ classique et quorum). */
  intrusiveBrowse: boolean;
}
```

- **Contexte.** Le renderer reçoit les capacités dans un `CapabilitiesContext` à part, **non enregistré dans les réglages**. Les mettre dans `ui` casserait la comparaison des presets (`layoutPreset`).
- **Lecture des flags.** Chaque endroit qui lit aujourd'hui un flag `ui` combine les deux, par exemple `ui.tabs.timeline && caps.enqueuedTime !== 'none'`. C'est déjà ce que fait l'onglet Règles (`ui.tabs.rules && selection.kind === 'subscription'`).
- **Vocabulaire.** Un objet par broker donne les mots :
  - pour le conteneur : « Namespace », « Virtual host » ou « Broker » ;
  - pour le sujet : « Label (subject) » ou « Routing key » ;
  - pour l'entité de publication : « Topic », « Exchange » ou « Address ».

### 4.6 Interface `BrokerProvider` (main)

```ts
interface BrokerProvider {
  readonly kind: BrokerKind;
  connect(config: ConnectionConfig, secret: ConnectionSecret, signal: AbortSignal): Promise<ConnectInfo>;
  capabilities(): BrokerCapabilities;
  dispose(): Promise<void>;

  streamRootEntities(onBatch: (nodes: EntityNode[]) => void, signal: AbortSignal): Promise<void>;
  listChildren(id: EntityId): Promise<EntityNode[]>;
  getCounts(id: EntityId): Promise<EntityNode['counts']>;
  getProperties(id: EntityId): Promise<EntityProperty[]>;

  /** Une page de messages ; le moteur de flux gère catchup/tail, annulation et compteurs. */
  readPage(target: ReadTarget, cursor: string | undefined, max: number, opts: ReadOptions): Promise<{ items: MessageDto[]; nextCursor?: string }>;
  send(destination: EntityId, messages: SendMessage[]): Promise<SendMessagesResult>;
  runAction(req: MessageActionRequest, op: OperationContext): Promise<MessageActionResult>;
  purge(target: ReadTarget, range: DateRange | undefined, op: OperationContext): Promise<PurgeResult>;

  // Ports optionnels, présents selon les capacités
  admin?: EntityAdminPort;      // formulaires d'entité propres au broker
  routing?: RoutingPort;        // règles Service Bus ou bindings RabbitMQ
  config?: ConfigExportPort;    // export/import
}
```

- **Moteurs communs.** Ils sont extraits de `ServiceBusService` et de `ipc/serviceBus.ts`, sans changer leur comportement :
  - `MessageStreamEngine` : la boucle catchup/tail, les bornes de paramètres, la tolérance de 5 erreurs en suivi, les compteurs envoyés régulièrement. Il appelle `readPage`.
  - `OperationRunner` : une seule opération longue à la fois, la progression (`PurgeProgress`) et l'annulation.
  - `OrderedSettlePass` : l'algorithme « scanner puis prendre dans l'ordre, terminer les cibles, relâcher les autres » de la purge par date et des actions groupées. Il servira aussi aux files classiques RabbitMQ, avec un adaptateur `receive / complete / release / deadLetter`.
- **IPC.** Les canaux `sb:*` sont renommés `broker:*`, un pour un. Les méthodes de `electronAPI` prennent des `EntityId` : `listQueues` / `listTopics` / `listSubscriptions` deviennent `streamRootEntities` / `listChildren`.
- **Lecture et sécurité.** `resetServiceBus()` devient `resetBroker()`, avec le même rôle. Toutes les requêtes HTTP (Management, Jolokia) partent de main, comme aujourd'hui pour le SDK. Le renderer et sa CSP ne changent pas.

### 4.7 Connexions

```ts
type ConnectionSecret =
  | { broker: 'servicebus'; connectionString: string }                       // Entra ID plus tard
  | { broker: 'rabbitmq'; amqpUrl: string; managementUrl: string; username: string; password: string; tls?: TlsOptions }
  | { broker: 'activemq' | 'artemis'; amqpUrl: string; jolokiaUrl?: string; username: string; password: string; tls?: TlsOptions };
```

- **Stockage.** `ConnectionsStore` passe en schéma v2 :
  - un champ `broker` (`servicebus` par défaut pour les entrées existantes) ;
  - un secret chiffré qui devient un objet JSON scellé en un seul bloc par `safeStorage` ;
  - un `displayEndpoint` en clair, calculé à l'enregistrement, pour ne plus déchiffrer chaque entrée à chaque `conn:list`.
- **Migration.** Elle reprend celle des chaînes en clair : une fois au premier lancement, sans perte.
- **Page d'accueil.** La boîte de collage reconnaît le format :
  - `Endpoint=sb://` : Service Bus ;
  - `amqp(s)://` : RabbitMQ ou ActiveMQ, l'utilisateur choisit ;
  - une URL `:15672` : RabbitMQ ;
  - `/api/jolokia` : ActiveMQ Classic ;
  - `/console/jolokia` : Artemis.
- **Ajout d'une connexion.** `AddConnectionPanel` reçoit un sélecteur de broker et un formulaire par broker (`renderer/brokers/<kind>/ConnectionForm`), avec un bouton **Tester la connexion**.
- **Jolokia.** Le provider envoie un en-tête `Origin` égal à l'origine de l'URL configurée, ce qu'exigent Classic et Artemis. Un refus d'accès est traduit en message clair : rôle manquant, `jolokia-access.xml`, console limitée au local.
- **Production.** Les environnements servent aussi de garde-fou. Sur une connexion marquée **PROD**, la lecture intrusive (RabbitMQ classique et quorum) est désactivée par défaut et demande une confirmation explicite.

### 4.8 Modules d'interface par broker

Tout n'a pas intérêt à être générique. `renderer/brokers/<kind>/index.ts` exporte un `BrokerUi` :

```ts
interface BrokerUi {
  ConnectionForm: React.FC<ConnectionFormProps>;
  EntityEditor?: React.FC<EntityEditorProps>;   // EntityEditorDialog Service Bus actuel, déplacé
  extraTabs?: TabDef[];                         // Règles (Service Bus), Bindings (RabbitMQ)
  vocabulary: Vocabulary;
}
```

- **Service Bus.** `RulesSection`, `EntityEditorDialog` et les dialogues d'import/export de namespace sont déplacés sans changement.
- **Écrans communs.** `DetailPanel`, `MessageSection`, `MessageList`, `TimelineSection`, `ComposeEditor`, `PurgeConfirmDialog` et `SearchBar` deviennent génériques et filtrés par les capacités.

### 4.9 Télémétrie

- Les événements `connected`, `connect_failed`, `messages_streamed`, `purge`, `message_action`, `entity_saved` et `tab_opened` reçoivent une propriété `broker`. Cela ne révèle rien : seulement le type de broker.
- Les valeurs `subqueue: dlq` deviennent `deadLetter: subqueue | linkedQueue`.
- La section « Usage statistics » du README est mise à jour.

## 5. Conception par broker

### 5.1 RabbitMQ (cible : 4.0 et plus)

- **Connexion.**
  - L'API HTTP Management est **obligatoire**, pour lister les files, les exchanges et les bindings et lire les compteurs.
  - AMQP 1.0 natif via `rhea` sert pour la lecture et l'envoi (adresses v2 : `/queues/:q`, `/exchanges/:x/:rk`, noms encodés).
  - `amqplib` 2.x reste en réserve pour les brokers 3.13 et les offsets de stream en AMQP 0.9.1.
- **Arbre.** Virtual host, puis Files et Exchanges. Un exchange montre ses bindings dans un onglet Bindings, qui remplace Règles.
- **Lecture.**
  - **Streams** (`x-queue-type=stream`) : lecture non destructive avec le filtre `rabbitmq:stream-offset-spec`. Le curseur est l'offset. Suivi en direct possible. La date vient du broker.
  - **Files classiques et quorum** : mode **instantané**. On prend jusqu'à N messages (500 par défaut, maximum 1 000), puis on les relâche tous en une fois avec `released`. Un même appel ne voit donc jamais deux fois le même message.
    - Pas de « charger plus » au-delà de N, ni de suivi en direct.
    - Avertissement avant la première lecture.
    - Sur les quorum queues en 4.0–4.2, lecture refusée par défaut, à cause de `delivery-limit`.
- **Dead-letter.** Le provider lit la policy ou les arguments `dead-letter-exchange` / `dead-letter-routing-key` et retrouve la file liée par les bindings. Le motif est affiché à partir de `x-death` / `x-opt-deaths`.
- **Actions.**
  - **Supprimer un message :** prise dans l'ordre sur l'instantané (`OrderedSettlePass`), identité par empreinte (message-id, timestamp, hash du corps). En cas de doute, le message est relâché, jamais supprimé.
  - **Rejouer depuis la dead-letter :** republier vers `x-death[0].exchange` / `routing-keys`, puis acquitter la copie. Depuis 4.0, le broker ignore un `x-death` republié, donc l'historique repart de zéro.
  - **Purge :** `DELETE /api/queues/{vhost}/{nom}/contents`, qui vide les messages ready seulement. Pas de purge par date.
- **Administration.** Créer et supprimer des files (classique, quorum, stream), des exchanges et des bindings. Policies en lecture seule dans la v1.
- **Export.** `/api/definitions`, natif, à la place du JSON maison.
- **Hébergeurs.** Amazon MQ for RabbitMQ : Management sur 443 ou 15671, AMQP en TLS sur 5671. CloudAMQP : à tester.

### 5.2 ActiveMQ Classic (cible : 6.3.x et 5.19.x)

- **Connexion.** AMQP 1.0 (port 5672, préfixes `queue://` et `topic://`) obligatoire. Jolokia (`/api/jolokia`) **optionnel**.
- **Sans Jolokia** (Amazon MQ, console fermée) : l'utilisateur saisit les noms de files en favoris. Pas de compteurs ni d'administration ; lecture, envoi et actions passent par AMQP.
- **Lecture.** `distribution-mode=copy`, un vrai browse non destructif. Le corps est complet et les propriétés typées. Sélecteurs JMS via le filtre `apache.org:selector-filter:string`.
- **Actions.**
  - Avec Jolokia : `removeMessage`, `moveMessageTo`, `retryMessage(s)` (retour vers `OriginalDestination`) et `purge`.
  - Sans Jolokia, ou si l'opération est refusée : réception ciblée par sélecteur sur `JMSMessageID`, puis acceptation (suppression) ou envoi d'une copie et acceptation (déplacement). Contrairement à Service Bus, aucun message placé avant n'est verrouillé.
- **Dead-letter.** `ActiveMQ.DLQ` partagée, ou `ActiveMQ.DLQ.Queue.<nom>` avec `individualDeadLetterStrategy`. Le provider teste les deux pour relier chaque file à sa dead-letter.
- **Points à mesurer en phase 2.**
  - Le browse AMQP est-il plafonné par `maxBrowsePageSize` sur les grosses files ?
  - La purge par date avec `removeMatchingMessages` porte-t-elle sur toute la file ?

### 5.3 Artemis (cible : 2.5x, renommé « Apache Artemis »)

- **Connexion.** AMQP 1.0 (5672 ou 61616) et Jolokia (`/console/jolokia`, rôle `amq` pour les opérations, `view` pour la lecture).
- **Arbre.** Adresses, puis files (anycast ou multicast). La source AMQP utilise le nom complet `adresse::file`.
- **Lecture.** AMQP `distribution-mode=copy` uniquement : la sortie Jolokia est tronquée à 256 octets, et `browse(page, size)` reparcourt la file depuis le début à chaque appel, sous verrou.
- **Actions.** Jolokia `removeMessage(s)`, `moveMessages`, `retryMessage(s)`.
  - Un déplacement crée une copie avec un **nouvel id**, l'original restant dans `_AMQ_ORIG_MESSAGE_ID`.
  - L'interface rafraîchit la liste après chaque action au lieu de mettre à jour les lignes.
- **Dead-letter.** Adresse `DLQ` par défaut, origine dans `_AMQ_ORIG_ADDRESS` / `_AMQ_ORIG_QUEUE`.

## 6. Phases et livrables

Chaque étape est une PR fusionnable. L'application reste publiable entre deux étapes.

### Phase 0 : socle multi-broker, sans changement visible (3 à 5 semaines)

| # | Étape | Contenu | Critère de fin |
|---|---|---|---|
| 0.1 | Moteurs communs | Extraire `MessageStreamEngine`, `OperationRunner` et `OrderedSettlePass`. `ServiceBusService` devient `ServiceBusProvider` dans `main/brokers/servicebus`. `sb:*` devient `broker:*`, `resetServiceBus` devient `resetBroker`. | Comportement identique, `typecheck` et `lint` OK |
| 0.2 | Entités opaques | `EntityId` / `EntityNode` dans `shared/broker`. `Selection`, `LastEntity`, plages de dates et `purgeVersions` par id. Sidebar en arbre générique. Migration des `lastEntity`. | « Rouvrir » fonctionne après mise à jour |
| 0.3 | Messages génériques | `MessageDto.key`, `nextCursor`, champs Service Bus regroupés dans `servicebus`. `MessageSection` / `MessageList` sur `key`. Actions groupées par `key`. | Charger plus, Tout charger, Direct, actions et export identiques |
| 0.4 | Capacités | `BrokerCapabilities`, `CapabilitiesContext`, filtrage aux endroits qui lisent `useUi()`. Vocabulaire par broker. Service Bus déclare tout, donc l'interface ne change pas. | Aucune différence visible |
| 0.5 | Connexions v2 | Schéma v2 de `ConnectionsStore` (`broker`, secret JSON, `displayEndpoint`), migration, formulaires par broker, sélecteur de broker (Service Bus seul activé). | Connexions existantes intactes, y compris celles illisibles sur une autre machine |
| 0.6 | Textes, télémétrie, docs | Propriété `broker`, textes « namespace » passés par le vocabulaire, README, et section « Adding a broker capability » dans CLAUDE.md. | Revue des textes |

### Phase 1 : RabbitMQ (environ 3 semaines)

1. Brokers de développement : `docker compose` avec RabbitMQ 4 (management) et un script qui crée des files classiques, quorum et stream, une dead-letter exchange et des messages.
2. Client HTTP Management typé (`fetch`), liste et compteurs en flux, propriétés.
3. Module `amqp10` commun : connexion `rhea` SASL/TLS, envoi typé (reprise de `amqpProperties.ts`).
4. Lecture : streams par offset ; instantané avec avertissement et garde-fou PROD pour les files classiques et quorum.
5. Dead-letter liée, rejeu, suppression ciblée, purge.
6. Administration (files, exchanges, bindings), onglet Bindings, export `/api/definitions`.

### Phase 2 : ActiveMQ Classic puis Artemis (3 à 4 semaines)

1. Brokers de développement : Classic 6.3 et Artemis 2.5x en `docker compose`, avec Jolokia ouvert pour l'hôte.
2. Browse AMQP `copy` commun aux deux, avec un lien gardé ouvert comme curseur.
3. Client Jolokia (POST, `Origin`, erreurs d'accès expliquées), en partant de `jolokia.js` ou d'un `fetch` léger.
4. Provider Classic : mode Jolokia et mode AMQP seul, actions avec repli par sélecteur.
5. Provider Artemis : adresses et files, actions Jolokia, nouvel id après un déplacement.

### Phase 3 : finitions et offre (1 à 2 semaines)

- Page d'accueil et documentation par broker : comment ouvrir Jolokia, quelles permissions RabbitMQ.
- Offre Pro : l'accès aux providers RabbitMQ et ActiveMQ dépend de la licence (travail mené sur la branche licence). Le registre des providers est le seul endroit à filtrer.
- Description du produit et fiche du Store : « Azure Service Bus, RabbitMQ et ActiveMQ ».

### Phase 4 : design multi-broker validé (D1 à D24)

Design validé sur le canvas « Ridestack — intégration multi-broker » (planches 1 à 24). Un commit par lot.

| Lot | Décisions | Contenu |
|---|---|---|
| 1 | D1, D2 | Logos des brokers, badge Beta hors Service Bus, onglet = logo + environnement + nom de la connexion, carte au survol (produit, version, adresses, utilisateur) |
| 2 | D3 | Page d'accueil : un champ « coller » qui reconnaît le broker, `conn:probe` pour une adresse `amqp://` ambiguë, aide sur le port OpenWire, tuiles de brokers, filtre des connexions par broker |
| 3 | D4, D21 | Formulaire de connexion avec vérifications pas à pas (`conn:test`) ; chaque échec dit quoi faire ; « Save anyway » |
| 4 | D5 | Passeport du broker sur l'accueil, commandes indisponibles grisées avec leur raison, table « Same idea, different words » |
| 5 | D6, D24 | Confirmation avant la première lecture snapshot (une fois par connexion, toujours en PROD), bandeau « Snapshot of… · Read again », réglages (taille, confirmation par environnement) |
| 6 | D7, D13 | Onglet Routing (exchanges RabbitMQ, adresses Artemis) avec « Try a routing key » ; bindings avec arguments headers |
| 7 | D8, D9, D10, D22 | Artemis rangé par adresse, dead-letters rattachés à leurs files source, exchanges et topics intégrés repliés, Classic avec topics et ActiveMQ.DLQ, files épinglées sans Jolokia |
| 8 | D11, D12, D14 à D17, D19, D20, D23 | RabbitMQ : envoi exchange + routing key, création par type, streams « Read from », quorum avant 4.3, messages sans id, débits dans Activity, purge, x-death et resubmit, menu du broker |
| 9 | D18 | ActiveMQ : onglet JMS du panneau message |

État : les neuf lots sont faits (un commit par lot, deux pour le lot 8), vérifiés à la main sur les brokers locaux de `dev/brokers`. Écarts assumés par rapport aux planches :

- D14 : « A time… » et « An offset… » ouvrent une petite boîte de dialogue plutôt que des champs dans le menu (un champ de saisie dans un menu Fluent perd le clavier).
- D17 : périodes « Last 10 minutes » et « Last hour » seulement ; l'API de management ne garde pas les débits d'une file au-delà d'une heure par défaut. « Consumed » compte les acquittements et les lectures sans acquittement : les lectures snapshot de Ridestack, rendues, n'y figurent pas.
- D20 : un message renvoyé depuis la file de dead-letters RabbitMQ passe par l'exchange par défaut vers sa file d'origine (`x-death`) ; sa routing key devient le nom de cette file.

## 7. Tests

Le projet n'a pas de runner de tests aujourd'hui.

- **Ajouter `vitest`** pour le code pur :
  - encodage et décodage des `EntityId` ;
  - migration v1 vers v2 de `ConnectionsStore` ;
  - détection du format collé ;
  - conversion des réponses Management et Jolokia, à partir de JSON enregistrés ;
  - empreinte des messages RabbitMQ ;
  - filtrage par capacités.
- **Brokers locaux** en `docker compose` dans `dev/brokers/`, avec des scripts de remplissage. Les mêmes scénarios tournent sur les trois.
- **Non-régression Service Bus.** L'émulateur Service Bus (déjà pris en compte par le code) plus un vrai namespace, avec une liste de contrôle manuelle par étape de la phase 0 : connexion, Rouvrir, Charger plus, Tout charger, Direct, timeline, actions, purge par date, sessions, envoi en lot, import et export.

## 8. Risques et parades

| Risque | Parade |
|---|---|
| Régression Service Bus pendant la phase 0 | Étapes petites, sans changement visible, liste de contrôle manuelle et émulateur à chaque PR |
| La lecture RabbitMQ perturbe la production | Instantané relâché en une fois, avertissement, désactivée par défaut sur PROD, refusée sur quorum avant 4.3 |
| Jolokia fermé ou en lecture seule sur ActiveMQ récent | Mode AMQP seul, repli par sélecteur, messages d'erreur avec la marche à suivre |
| Contenus tronqués par Jolokia | Contenu toujours lu en AMQP 1.0 |
| Identité incertaine des messages RabbitMQ (pas d'id broker) | Empreinte, et en cas de doute le message est relâché, jamais supprimé |
| Ids Artemis qui changent après un déplacement | Rafraîchir après chaque action |
| Périmètre qui gonfle (4 brokers × toutes les fonctions) | Chaque fonction absente est une capacité à `false`, pas un développement ; v1 sans policies ni règles avancées |
| Dépendance à `rhea` via le SDK Azure | Déclarer `rhea` en direct (c'est déjà le cas, 3.0.5) et figer la version |

## 9. Décisions à prendre

1. **Version minimale de RabbitMQ.** 4.0+ seulement (proposé), ou aussi 3.13 via `amqplib` et l'API HTTP ?
2. **Ordre ActiveMQ.** Classic d'abord (proposé : base installée, Amazon MQ) ou Artemis d'abord (successeur, Red Hat AMQ) ?
3. **Lecture RabbitMQ sur PROD.** Interdite (proposé : désactivée avec confirmation) ou simple avertissement ?
4. **Modèle d'offre.** Service Bus en Standard et les autres brokers en Pro, ou tous les brokers partout avec des fonctions avancées en Pro ?
5. **Nom et positionnement.** « Ridestack » reste le nom ; la description passe de « Azure Service Bus » à « message brokers » à partir de la phase 1.

## 10. Sources

- RabbitMQ :
  - [Management](https://www.rabbitmq.com/docs/management)
  - [Référence de l'API HTTP](https://www.rabbitmq.com/docs/http-api-reference)
  - [Confirms et remises](https://www.rabbitmq.com/docs/confirms)
  - [Quorum queues](https://www.rabbitmq.com/docs/quorum-queues)
  - [Version 4.3](https://www.rabbitmq.com/blog/2026/04/23/rabbitmq-4.3-release)
  - [Streams](https://www.rabbitmq.com/docs/streams)
  - [AMQP 1.0](https://www.rabbitmq.com/docs/amqp)
  - [Dead-letter exchanges](https://www.rabbitmq.com/docs/dlx)
  - [Shovel dynamique](https://www.rabbitmq.com/docs/shovel-dynamic)
  - [Intercepteurs de messages](https://www.rabbitmq.com/docs/message-interceptors)
  - [Clients AMQP 1.0](https://www.rabbitmq.com/client-libraries/amqp-client-libraries)
  - Code source : [`queue/get`](https://github.com/rabbitmq/rabbitmq-server/blob/main/deps/rabbitmq_management/src/rabbit_mgmt_wm_queue_get.erl), [gestion AMQP 1.0](https://github.com/rabbitmq/rabbitmq-server/blob/main/deps/rabbit/src/rabbit_amqp_management.erl)
- ActiveMQ Classic :
  - [AMQP](https://activemq.apache.org/components/classic/documentation/amqp)
  - [Policies par destination](https://activemq.apache.org/components/classic/documentation/per-destination-policies)
  - [Redelivery et DLQ](https://activemq.apache.org/components/classic/documentation/message-redelivery-and-dlq-handling)
  - [QueueViewMBean](https://github.com/apache/activemq/blob/main/activemq-broker/src/main/java/org/apache/activemq/broker/jmx/QueueViewMBean.java)
  - `jolokia-access.xml` : [6.3.2](https://github.com/apache/activemq/blob/activemq-6.3.2/assembly/src/release/conf/jolokia-access.xml), [main](https://github.com/apache/activemq/blob/main/assembly/src/release/conf/jolokia-access.xml)
- Artemis :
  - [Management](https://artemis.apache.org/components/artemis/documentation/latest/management.html)
  - [AMQP](https://artemis.apache.org/components/artemis/documentation/latest/amqp.html)
  - [Messages non délivrés](https://artemis.apache.org/components/artemis/documentation/latest/undelivered-messages.html)
  - [QueueControl](https://github.com/apache/artemis/blob/main/artemis-core-client/src/main/java/org/apache/activemq/artemis/api/core/management/QueueControl.java)
- Amazon MQ :
  - [Paramètres ActiveMQ](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/amazon-mq-broker-configuration-parameters.html)
  - [RabbitMQ](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/working-with-rabbitmq.html)

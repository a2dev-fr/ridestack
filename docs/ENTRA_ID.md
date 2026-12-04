# Microsoft Entra ID pour Service Bus : la mise en place côté Azure

Ridestack sait se connecter à Azure Service Bus avec un compte Microsoft Entra ID, sans clé (fonctionnalité `entra`,
construite mais pas encore publiée). Le code est prêt : il manque ce que seul l'éditeur de Ridestack peut faire côté
Microsoft. Ce guide le décrit dans l'ordre, clic par clic et avec le lien de chaque page, puis dit comment le tester,
ce que les organisations clientes devront faire, et comment lire les erreurs.

Décisions de conception : canvas « Ridestack — Entra ID pour Service Bus (proposition) », tranché tout A le 11 novembre 2026.

---

## En bref

| # | À faire | Où | Qui | Bloquant pour |
|---|---|---|---|---|
| 0 | Se repérer dans les portails (§ 0) | — | Vous | — |
| 1 | Choisir le tenant qui portera l'app | Entra admin center | Vous | tout |
| 2 | Vérifier le domaine `ridestack.dev` dans ce tenant — **facultatif** : le domaine d'éditeur est déjà `a2-dev.fr`, vérifié (§ 3.4) | Entra admin center + DNS | Vous | 4 (si ridestack.dev) |
| 3 | Enregistrer l'app « Ridestack » (client public, toutes organisations, `http://localhost`, deux permissions) — **✅ fait le 14/11/2026** (§ 3.0) | Entra admin center | Vous | tout |
| 4 | Vérifier l'éditeur (Partner One ID) — **✅ fait le 14/11/2026** (A2DEV, § 4.2) | Partner Center + Entra | Vous | les clients |
| 5 | Mettre l'ID d'application dans Ridestack — **✅ fait le 14/11/2026** (`entra` pas encore dans `RELEASED`) | `features.config.ts` | Vous ou Claude | tout |
| 6 | Monter un tenant de test (un namespace, trois comptes) — **payant, pas retenu** : la recette se fera sur le Service Bus d'un client (§ 6) | Portail Azure ou `az` | Vous | la recette |
| 7 | Faire la recette (§ 7) | Ridestack | Vous ou Claude | la sortie |
| 8 | Publier : `entra` dans `RELEASED` (**fait le 15/11/2026, pour la 1.1.0**), page de confidentialité du site (à faire) | Code + site | Vous ou Claude | la sortie |

Les étapes 2 et 4 peuvent prendre plusieurs jours (vérification du compte Partner Center) : lancez-les en premier.
Les étapes 3, 5, 6 et 7 tiennent dans une demi-journée.

### Tous les liens d'un coup d'œil

| Pour… | Lien |
|---|---|
| Entra admin center (accueil) | <https://entra.microsoft.com> |
| Changer d'annuaire (tenant) | <https://entra.microsoft.com/#settings/directory> |
| Vue d'ensemble du tenant (son ID, son domaine) | <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/TenantOverview.ReactView> |
| Vos rôles dans le tenant | <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/RolesManagementMenuBlade/~/AllRoles> |
| Noms de domaine personnalisés | <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/DomainsList.ReactView> |
| Inscriptions d'applications (App registrations) | <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade> |
| Nouvelle inscription d'application | <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade/isMSAApp~/false> |
| Applications d'entreprise (Enterprise applications) | <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/StartboardApplicationsMenuBlade/~/AppAppsPreview> |
| Utilisateurs | <https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserManagementMenuBlade/~/AllUsers> |
| Vos méthodes MFA | <https://mysignins.microsoft.com/security-info> |
| Partner Center (tableau de bord) | <https://partner.microsoft.com/dashboard> |
| Partner Center : s'inscrire au programme partenaire | <https://partner.microsoft.com/dashboard/account/v3/enrollment/introduction/partnership> |
| Partner Center : profil légal (état de la vérification) | <https://partner.microsoft.com/dashboard/account/v3/organization/legalinfo> |
| Partner Center : identifiants (Partner One ID) | <https://partner.microsoft.com/dashboard/v2/account-settings/organization/identifiers> (onglet **Microsoft AI Cloud Partner Program**) |
| Partner Center : tenants associés | <https://partner.microsoft.com/dashboard/account/v3/tenantmanagement> |
| Portail Azure (accueil) | <https://portal.azure.com> |
| Portail Azure : abonnements | <https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBladeV2> |
| Portail Azure : créer un namespace Service Bus | <https://portal.azure.com/#create/Microsoft.ServiceBus> |
| Portail Azure : vos namespaces Service Bus | <https://portal.azure.com/#browse/Microsoft.ServiceBus%2Fnamespaces> |
| Portail Azure : créer un compte de stockage | <https://portal.azure.com/#create/Microsoft.StorageAccount-ARM> |
| Azure Cloud Shell (Azure CLI dans le navigateur) | <https://shell.azure.com> |
| Recherche d'un code d'erreur AADSTS | <https://login.microsoftonline.com/error> |

---

## 0. Avant de commencer : se repérer

Trois sites Microsoft servent dans ce guide. Ils utilisent le même compte Microsoft professionnel.

| Site | À quoi il sert ici |
|---|---|
| **Entra admin center** — <https://entra.microsoft.com> | L'annuaire (le « tenant ») : domaines, inscription de l'app, utilisateurs, consentements |
| **Partner Center** — <https://partner.microsoft.com/dashboard> | Le compte d'entreprise de l'éditeur chez Microsoft : sert à la vérification de l'éditeur (§ 4) |
| **Portail Azure** — <https://portal.azure.com> | Les ressources Azure payantes : le namespace Service Bus de test, les rôles sur ce namespace (§ 6) |

Quelques repères qui évitent la plupart des blocages :

- **Un tenant (ou annuaire, ou directory)**, c'est l'organisation dans Entra ID. Un même compte peut voir plusieurs
  tenants (le sien, ceux où il est invité). Tous les liens de ce guide s'ouvrent **dans le tenant affiché en haut à
  droite**, sous votre nom. Pour en changer : cliquez votre avatar en haut à droite › **Switch directory**, ou ouvrez
  <https://entra.microsoft.com/#settings/directory> (portail Azure : <https://portal.azure.com/#settings/directory>).
- **Le menu de gauche** d'Entra admin center se replie : si vous ne voyez pas « Identity » ou « Applications »,
  cliquez les trois traits (☰) en haut à gauche. Les intitulés peuvent changer un peu d'une mise à jour à l'autre ;
  la barre de recherche en haut (« Search resources, services and docs ») retrouve toute page par son nom anglais
  (`App registrations`, `Domain names`, `Users`…).
- **La langue** : les portails suivent la langue du navigateur. Ce guide donne les intitulés en anglais ; pour avoir
  les mêmes, avatar en haut à droite › **Settings** (roue dentée) › **Language + region** › English.
- **Les liens vers les pages de l'app** contiennent déjà son Application (client) ID,
  `7e00c66c-c89f-4611-a463-b980e5c53eb9` (§ 3.1) : cliquez-les directement.
- **La MFA** (authentification à deux facteurs) sera exigée pour les étapes d'administration. Si votre compte n'en
  a pas encore, ajoutez une méthode (application Microsoft Authenticator conseillée) sur
  <https://mysignins.microsoft.com/security-info>.

Documentation de Microsoft, si vous voulez le fond : [Qu'est-ce qu'Entra ID](https://learn.microsoft.com/entra/fundamentals/whatis),
[Inscrire une application](https://learn.microsoft.com/entra/identity-platform/quickstart-register-app).

## 1. Choisir le tenant qui portera l'app

L'enregistrement d'application vit dans un tenant Entra ID : celui de l'éditeur, pas celui d'un client.

**Tenant choisi : `a2-dev.fr`**

| Information | Valeur |
|---|---|
| Nom | `a2-dev.fr` |
| ID de tenant (Tenant ID) | `3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16` |
| Domaine principal (Primary domain) | `a2-dev.fr` |
| Licence | Microsoft Entra ID gratuit (suffit : inscription d'app, domaines, vérification de l'éditeur, utilisateurs de test ne demandent pas de licence payante) |

C'est dans ce tenant que se font les § 2, 3 et 4, et c'est lui qu'il faut associer au compte Partner Center (§ 4.1 d).
Son domaine `a2-dev.fr` étant déjà vérifié, une adresse e-mail `@a2-dev.fr` convient pour le compte Partner Center.

Le portail de ce tenant s'affiche en français : les intitulés français sont donnés entre parenthèses quand ils
diffèrent beaucoup (« Vue d'ensemble » pour *Overview*, « Gérer les tenants » pour *Manage tenants*…).

Pour ouvrir les portails directement dans ce tenant, quel que soit celui que le navigateur montrait la dernière fois :
- Entra admin center : <https://entra.microsoft.com/?tenant=3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16> (si la page s'ouvre
  sur un autre tenant, changez-en comme au § 1.1, étape 4) ;
- portail Azure : <https://portal.azure.com/#@3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16> ;
- Azure CLI : `az login --tenant 3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16`.

Il faut que ce tenant :
- soit **associé au compte Partner Center** qui servira à la vérification de l'éditeur (§ 4) ;
- puisse porter le domaine **ridestack.dev** (§ 2) ;
- vous donne le rôle **Application Administrator** ou **Cloud Application Administrator** (ou Global Administrator).

### 1.1 Vérifier dans quel tenant vous êtes

1. Ouvrez <https://entra.microsoft.com> et connectez-vous avec votre compte professionnel (celui d'a2-dev).
2. Ouvrez la vue d'ensemble du tenant : <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/TenantOverview.ReactView>
   (menu : **Identity › Overview**).
3. Onglet **Vue d'ensemble**, bloc **Informations de base** : **ID de tenant** doit être
   `3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16` et **Domaine principal** `a2-dev.fr`. Les comptes de test (§ 6.2) seront
   donc en `@a2-dev.fr`.
4. Si ce n'est pas le bon tenant : avatar en haut à droite › **Switch directory**, ou
   <https://entra.microsoft.com/#settings/directory>, puis choisissez le bon.

### 1.2 Vérifier vos rôles

1. Ouvrez <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/RolesManagementMenuBlade/~/AllRoles>
   (menu : **Identity › Roles & admins › Roles & admins**).
2. Cherchez `Application Administrator`, cliquez-le : votre compte doit figurer dans **Assignments**. Sinon, regardez
   `Cloud Application Administrator`, puis `Global Administrator`.
3. Si vous n'avez aucun de ces rôles, demandez-le à l'administrateur global de votre tenant (ou, si c'est vous,
   ajoutez-le : rôle › **Add assignments** › votre compte).

Documentation : [Voir ses rôles](https://learn.microsoft.com/entra/identity/role-based-access-control/view-assignments),
[Les rôles intégrés](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference).

### 1.3 (Facultatif) Créer un tenant dédié à Ridestack

Seulement si vous ne voulez pas utiliser celui d'a2-dev. Un tenant dédié devra être associé à son tour au compte
Partner Center (§ 4.1), ce qui ajoute une étape.

1. Ouvrez <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/DirectorySwitchBlade/subtitle/> (menu :
   **Identity › Overview › Manage tenants**, en français « Vue d'ensemble › Gérer les tenants »).
2. **Create** › **Microsoft Entra ID** › Next.
3. Organization name `Ridestack`, Initial domain name `ridestack` (deviendra `ridestack.onmicrosoft.com`), Country
   `France` › **Review + create** › **Create**.
4. Le compte qui crée le tenant en devient Global Administrator. Basculez dessus (§ 1.1, étape 4).

Documentation : [Créer un tenant](https://learn.microsoft.com/entra/fundamentals/create-new-tenant).

> L'app Entra ID que le README prévoit pour la connexion Microsoft du **compte Ridestack** (via Supabase, avec un secret)
> est une autre app. Ne les mélangez pas : celle-ci est un client public, sans secret.

## 2. Vérifier le domaine ridestack.dev

**Facultatif.** L'app a déjà pour domaine d'éditeur `a2-dev.fr`, domaine principal du tenant, vérifié. La page de
consentement affichera donc « a2-dev.fr ». Ce paragraphe ne sert que si vous voulez y lire « ridestack.dev » ; dans ce
cas, l'adresse e-mail du compte Partner Center devra aussi être en `@ridestack.dev` (§ 4.1), ou ce domaine vérifié
dans le tenant. Avec un compte Partner Center en `@a2-dev.fr`, sautez ce paragraphe.

Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/DomainsList.ReactView>
(menu : **Identity › Settings › Domain names**).

1. Cliquez **Add custom domain**.
2. Saisissez `ridestack.dev` › **Add domain**.
3. Entra affiche la page du domaine avec un enregistrement **TXT** à créer :

   | Champ | Valeur affichée par Entra (exemple) |
   |---|---|
   | Record type | `TXT` |
   | Alias or host name | `@` |
   | Destination or points to address | `MS=ms12345678` |
   | TTL | `3600` |

   Laissez cet onglet ouvert.
4. Dans un autre onglet, ouvrez la gestion DNS de ridestack.dev chez votre registrar ou hébergeur DNS (là où vous avez
   acheté le domaine : OVHcloud, Gandi, Cloudflare, Namecheap…). Ajoutez un enregistrement de type **TXT**, nom `@`
   (ou vide, ou `ridestack.dev.` selon le registrar), valeur `MS=ms…` exactement comme Entra l'affiche. N'enlevez
   aucun enregistrement existant.
   - OVHcloud : <https://www.ovh.com/manager/#/web/domain> › ridestack.dev › **Zone DNS** › **Ajouter une entrée** › TXT.
   - Gandi : <https://admin.gandi.net/domain> › ridestack.dev › **Enregistrements DNS** › **Ajouter**.
   - Cloudflare : <https://dash.cloudflare.com> › ridestack.dev › **DNS › Records** › **Add record** › TXT.
5. Vérifiez que l'enregistrement est visible sur Internet (quelques minutes en général) :
   <https://www.nslookup.io/domains/ridestack.dev/dns-records/txt/> doit montrer la valeur `MS=ms…`.
6. Revenez sur l'onglet d'Entra et cliquez **Verify**. Si Entra dit que l'enregistrement est introuvable, attendez
   et réessayez : la propagation DNS peut prendre jusqu'à quelques heures.
7. Le domaine passe à l'état **Verified** dans la liste. Ne le mettez **pas** en domaine principal (« Make primary ») :
   ce n'est pas nécessaire.

Ce domaine vérifié sert de **domaine d'éditeur** de l'app (§ 3.4) et doit correspondre au domaine de l'adresse e-mail du
compte Partner Center (§ 4).

Documentation : [Ajouter un domaine personnalisé](https://learn.microsoft.com/entra/fundamentals/add-custom-domain).

## 3. Enregistrer l'application « Ridestack »

Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade/isMSAApp~/false>
(menu : **Identity › Applications › App registrations › New registration**).

### 3.0 État au 14 novembre 2026 : fait

L'app est inscrite et configurée dans le tenant a2-dev.fr. Les § 3.1 à 3.5 décrivent ce qui a été fait, pour
vérifier ou refaire.

| Réglage | Valeur | Comment |
|---|---|---|
| ID d'application (client) | `7e00c66c-c89f-4611-a463-b980e5c53eb9` | portail |
| ID de l'objet | `da70b252-1c79-40fc-be0a-2910fffca8a9` | portail |
| Types de comptes | Plusieurs organisations (`AzureADMultipleOrgs`) | corrigé avec `az ad app update --sign-in-audience` |
| URI de redirection | `http://localhost`, client public seulement ; aucune adresse Web ni SPA | portail |
| Secrets, certificats | aucun | — |
| Permissions déléguées | Microsoft.ServiceBus (Azure Service Bus, `80a10ef9-…`) › user_impersonation (corrigé le 15/11 : c'était Microsoft.EventHubs, cause de l'AADSTS650057) ; Azure Service Management › user_impersonation ; Azure Storage › user_impersonation ; plus de Microsoft Graph › User.Read | `az ad sp create` pour inscrire les API Service Bus et Storage dans le tenant, puis `az ad app update --required-resource-accesses` |
| Page d'accueil | `https://ridestack.dev` | Microsoft Graph (`az rest`) |
| Confidentialité | `https://ridestack.dev/legal/privacy` | Microsoft Graph |
| Conditions d'utilisation | `https://ridestack.dev/legal/terms` | Microsoft Graph |
| Logo | `resources/ridestack.png` réduit à 215 × 215 px (98 Ko) | Microsoft Graph (`PUT /applications/{id}/logo`) |
| Domaine d'éditeur | `a2-dev.fr` (le domaine principal, déjà vérifié) | automatique ; voir § 3.4 |
| Éditeur vérifié | oui, **A2DEV** (14/11/2026) | Microsoft Graph `setVerifiedPublisher` (§ 4.2) |

Pour tout relire en une commande (Azure CLI connectée au tenant a2-dev.fr : `az login --tenant 3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16 --allow-no-subscriptions`) :

```bash
az ad app show --id 7e00c66c-c89f-4611-a463-b980e5c53eb9 --query "{audience:signInAudience,publicClient:publicClient.redirectUris,web:web.redirectUris,info:info,publisherDomain:publisherDomain,verifiedPublisher:verifiedPublisher,permissions:requiredResourceAccess}"
```

Les identifiants des permissions, pour refaire `--required-resource-accesses` :

| API | Application ID | user_impersonation (scope ID) |
|---|---|---|
| Microsoft.ServiceBus (Azure Service Bus) | `80a10ef9-8168-493d-abf9-3297c4ef6e3c` | `40e16207-c5fd-4916-8ca4-64565f2367ca` |
| Windows Azure Service Management API | `797f4846-ba00-4fd7-ba43-dac1f8f63013` | `41094075-9dad-400e-a0bd-54e686782033` |
| Azure Storage | `e406a681-f3d4-42a8-90b6-c2b029497af1` | `03e0da56-190b-40ad-a80c-ea378c433f7f` |

### 3.1 La création

| Champ | Valeur |
|---|---|
| Name | `Ridestack` (c'est le nom que les utilisateurs voient sur la page de consentement) |
| Supported account types | **Accounts in any organizational directory (Any Microsoft Entra ID tenant — Multitenant)** |
| Redirect URI — plateforme (liste déroulante « Select a platform ») | **Public client/native (mobile & desktop)** |
| Redirect URI — valeur | `http://localhost` |

Cliquez **Register**. Vous arrivez sur la page **Overview** (« Vue d'ensemble ») de l'app.

**L'app est créée (14 novembre 2026).** Sa page « Vue d'ensemble », bloc « Bases » :

| Champ (portail en français) | Valeur | État |
|---|---|---|
| Nom d'affichage | `Ridestack` | ✅ |
| ID d'application (client) | `7e00c66c-c89f-4611-a463-b980e5c53eb9` | ✅ c'est `ENTRA_CLIENT_ID` (§ 5) |
| ID de l'objet | `da70b252-1c79-40fc-be0a-2910fffca8a9` | pour mémoire (sert à `az ad app update --id`) |
| ID de l'annuaire (locataire) | `3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16` | ✅ le tenant a2-dev.fr (§ 1) |
| Types de comptes pris en charge | « Plusieurs organisations » | ✅ corrigé en ligne de commande le 14/11 (créée en « Tous les utilisateurs de compte Microsoft ») |
| URI de redirection | « 0 web, 0 spa, 1 client public » | ✅ `http://localhost` en client public (à vérifier au § 3.2) |
| Informations d'identification du client | « Ajouter un certificat ou un secret » (aucun) | ✅ ne rien ajouter (§ 3.5) |
| État | Activée | ✅ |
| Bandeau « End users cannot grant consent to newly registered multitenant apps without verified publishers » | — | attendu : se règle par la vérification de l'éditeur (§ 4) |

**Si l'app montre « Tous les utilisateurs de compte Microsoft ».** (C'était le cas à sa création ; c'est corrigé.)
Cela veut dire « toutes les
organisations **et** les comptes Microsoft personnels » (outlook.com…). Ridestack ne prend en charge que les comptes
d'organisation (§ 10) : avec ce réglage, un compte personnel pourrait aller jusqu'à la page de consentement puis
échouer, et Entra impose des contraintes de plus à l'app (jetons v2, certaines permissions refusées).

1. Ouvrez <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Authentication/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>
   (menu de l'app : **Gérer › Authentication (Preview)**), ou cliquez directement le lien bleu « Tous les
   utilisateurs de compte Microsoft » de la Vue d'ensemble.
2. Cherchez **Supported account types** (« Types de comptes pris en charge ») ; dans la nouvelle page *Authentication
   (Preview)*, c'est l'onglet **Settings** (« Paramètres »).
3. Choisissez **Accounts in any organizational directory (Any Microsoft Entra ID tenant — Multitenant)** (« Comptes
   dans un annuaire d'organisation (tout locataire Microsoft Entra ID — Multilocataire) ») › **Save** (« Enregistrer »).
4. Revenez à la Vue d'ensemble : « Types de comptes pris en charge » doit dire **« Plusieurs organisations »**.

Si le portail refuse le changement, faites-le avec Cloud Shell (<https://shell.azure.com>, Bash, connecté au tenant
a2-dev.fr) :

```bash
az ad app update --id 7e00c66c-c89f-4611-a463-b980e5c53eb9 --sign-in-audience AzureADMultipleOrgs
```

Pour retrouver l'app plus tard : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade>
› onglet **All applications** (« Toutes les applications ») › Ridestack. Ou directement :
<https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Overview/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>

Pourquoi ces choix :
- **Multitenant, comptes d'organisation seulement** : Ridestack se connecte par `https://login.microsoftonline.com/organizations`.
  Les comptes Microsoft personnels ne sont pas pris en charge dans cette version (voir § 10).
- **`http://localhost` sous « Mobile and desktop »** : Ridestack ouvre la page de Microsoft dans le navigateur, puis attend
  la réponse sur un petit serveur local (127.0.0.1, port libre choisi à chaque connexion ; Entra ignore le port pour
  `localhost`). C'est le flux « code d'autorisation + PKCE » d'une application de bureau : **pas de secret**.
  Enregistrée sous « Web », la même adresse provoquerait l'erreur AADSTS7000218 (secret exigé).

Documentation : [Inscrire une application](https://learn.microsoft.com/entra/identity-platform/quickstart-register-app),
[Inscription d'une application de bureau](https://learn.microsoft.com/entra/identity-platform/scenario-desktop-app-registration),
[Règles des adresses de retour](https://learn.microsoft.com/entra/identity-platform/reply-url).

### 3.2 Authentication

Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Authentication/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>
(menu de l'app, à gauche : **Manage › Authentication**).

- Vérifiez que `http://localhost` est bien sous **Mobile and desktop applications** (pas sous *Web*, ni *Single-page application*).
  S'il manque : **Add a platform** › **Mobile and desktop applications** › dans **Custom redirect URIs**, saisissez
  `http://localhost` › **Configure**. Ne cochez aucune des adresses proposées (`…/nativeclient`, `msal…://auth`).
- **Advanced settings › Allow public client flows** : laissez **No**. Ridestack n'utilise ni code d'appareil, ni mot de
  passe direct ; ce réglage ne sert qu'à ces flux, que Microsoft recommande de bloquer.
- N'ajoutez **aucune autre** adresse `localhost` qui ne diffère que par le port.
- Cliquez **Save** en haut si vous avez changé quelque chose.

### 3.3 API permissions (les deux sont nécessaires, la troisième pour Azure Queue Storage)

Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/CallAnAPI/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>
(menu de l'app : **Manage › API permissions**). Puis **Add a permission** pour chacune :

1. **Azure Service Bus**
   - Dans le panneau « Request API permissions », onglet **APIs my organization uses**.
   - Dans la recherche, tapez son Application ID `80a10ef9-8168-493d-abf9-3297c4ef6e3c` et cliquez-le : il s'appelle
     **« Microsoft.ServiceBus »** dans la liste (chercher `Azure Service Bus` par son nom ne trouve rien). C'est l'API
     qui délivre les jetons de `https://servicebus.azure.net`.
   - **Pas « Microsoft.EventHubs »** (`80369ed6-…`) : c'est celle d'Event Hubs. Ajoutée par erreur le 14/11, elle
     donnait à la connexion l'erreur AADSTS650057 (« Invalid resource … Resource app ID: 80a10ef9-… ») ; remplacée
     le 15/11/2026.
   - **Delegated permissions** › cochez **user_impersonation** › **Add permissions**.
   - S'il n'apparaît pas : aucun namespace Service Bus n'a jamais existé dans ce tenant, et l'API n'y est pas encore
     inscrite. Inscrivez-la (gratuit) avec Cloud Shell (<https://shell.azure.com>, Bash) :
     `az ad sp create --id 80a10ef9-8168-493d-abf9-3297c4ef6e3c`. Puis recommencez. Même chose pour Azure Storage
     (`az ad sp create --id e406a681-f3d4-42a8-90b6-c2b029497af1`). C'était le cas dans a2-dev.fr ; c'est fait.
   - En ligne de commande : `az ad app permission add --id 7e00c66c-c89f-4611-a463-b980e5c53eb9 --api 80a10ef9-8168-493d-abf9-3297c4ef6e3c --api-permissions 40e16207-c5fd-4916-8ca4-64565f2367ca=Scope`.
2. **Azure Service Management**
   - **Add a permission** › onglet **Microsoft APIs** › section « Commonly used Microsoft APIs » › **Azure Service
     Management** (sinon, onglet *APIs my organization uses*, tapez `Azure Service Management`).
   - **Delegated permissions** › cochez **user_impersonation** › **Add permissions**.
3. Pour Azure Queue Storage (fonctionnalité `queueStorage`) : **Azure Storage**
   - **Add a permission** › onglet **Microsoft APIs** › **Azure Storage** (ou *APIs my organization uses*, Application
     ID `e406a681-f3d4-42a8-90b6-c2b029497af1`).
   - **Delegated permissions** › cochez **user_impersonation** › **Add permissions**.
   - Ridestack demande ensuite `https://storage.azure.com/.default` pour les files d'un compte de stockage ; sans cette
     permission, ouvrir un compte de stockage échoue (AADSTS65001).
4. Facultatif : supprimez **Microsoft Graph › User.Read**, ajoutée par défaut (les trois points `…` au bout de sa
   ligne › **Remove permission** › Yes). Ridestack n'appelle pas Microsoft Graph ; la page de consentement sera plus
   courte. (Le nom d'utilisateur vient du jeton d'identité, via `openid` et `profile`.)

À la fin, la liste « Configured permissions » doit montrer :

| API / Permissions name | Type |
|---|---|
| Azure Service Bus › user_impersonation | Delegated |
| Azure Service Management › user_impersonation | Delegated |
| Azure Storage › user_impersonation | Delegated |

Ne cliquez **pas** sur « Grant admin consent for … » ici : ce bouton ne vaut que pour votre propre tenant. Chaque
organisation cliente consentira dans le sien (§ 8).

**Pourquoi les deux** : à la connexion, Ridestack demande `https://servicebus.azure.net/.default`. Le suffixe `.default`
demande le consentement à **toutes** les permissions déclarées ici, donc aussi Azure Service Management. C'est ce qui
permet ensuite, sans nouvelle fenêtre, de lister les annuaires, abonnements et namespaces du compte, de lire ses droits
sur un namespace, et de lister les entités par Azure Resource Manager pour les comptes qui ne sont pas Data Owner. Sans
la seconde permission, la connexion marche mais la liste des namespaces échoue (AADSTS65001).

Documentation : [Configurer les permissions d'une app](https://learn.microsoft.com/entra/identity-platform/quickstart-configure-app-access-web-apis),
[Le scope `.default`](https://learn.microsoft.com/entra/identity-platform/scopes-oidc#the-default-scope).

### 3.4 Branding & properties

Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Branding/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>
(menu de l'app : **Manage › Branding & properties**).

| Champ | Valeur |
|---|---|
| Name | Ridestack |
| Upload new logo | le logo de Ridestack (`resources/ridestack.png` redimensionné : PNG ou JPG, 215 × 215 px recommandé, 100 Ko au plus) |
| Home page URL | `https://ridestack.dev` |
| Terms of service URL | la page des conditions du site |
| Privacy statement URL | `https://ridestack.dev/legal/privacy` |
| Publisher domain | **a2-dev.fr** aujourd'hui (le domaine principal du tenant) ; **ridestack.dev** si vous le vérifiez (§ 2) |

Cliquez **Save**. Le domaine d'éditeur et le logo apparaissent sur la page de consentement que verront les utilisateurs.

Si `ridestack.dev` n'apparaît pas dans la liste « Publisher domain » : le domaine n'est pas encore vérifié (§ 2).

Tout cela est fait (§ 3.0), sauf le choix de ridestack.dev comme domaine d'éditeur : l'app garde `a2-dev.fr`.
Le logo et les adresses ont été posés par Microsoft Graph ; la page ci-dessus doit les montrer.

Documentation : [Le domaine d'éditeur](https://learn.microsoft.com/entra/identity-platform/howto-configure-publisher-domain),
[La marque d'une application](https://learn.microsoft.com/entra/identity-platform/howto-add-branding-in-apps).

### 3.5 Ce qu'il ne faut pas faire

- Pas de **client secret**, pas de **certificat** (page *Certificates & secrets*) : un client public n'en a pas, et un
  secret embarqué dans une app de bureau ne serait pas secret.
- Pas de rôles d'application, pas de « Expose an API » : Ridestack ne publie aucune API.
- Rien dans **Token configuration** ni dans le **Manifest**.

### 3.6 SQL Server : Entra Integrated et Entra Password (explorateur SQL)

L'explorateur SQL (fonctionnalité `sql`) propose les authentifications de SSMS. Trois d'entre elles ne demandent rien à
l'app : **Service Principal** (l'app du client, son secret ou son certificat), **Managed Identity** et **Default**
(Azure CLI, Azure Developer CLI, Azure PowerShell, variables `AZURE_*`). **Windows Authentication** (Kerberos) passe par
Windows seul. Deux autres passent par l'app « Ridestack » et ne marchent qu'après ces réglages :

- **Entra Integrated** demande en silence au gestionnaire de comptes de Windows (WAM) un jeton du compte professionnel
  ajouté à Windows (Paramètres › Comptes › Accès Professionnel ou Scolaire). Sans les réglages ci-dessous, Microsoft
  répond AADSTS7000218 (testé le 17/11/2026 avec les comptes a2-dev.fr et client de ce poste) ; Ridestack dit alors de
  passer par Entra MFA.
- **Entra Password** envoie l'identifiant et le mot de passe (ROPC), sans MFA : refusé par les annuaires qui
  imposent la MFA.

Réglages, page **Authentication** (§ 3.2) :

1. **Add a platform** › **Mobile and desktop applications** › dans **Custom redirect URIs**, ajoutez
   `ms-appx-web://Microsoft.AAD.BrokerPlugin/7e00c66c-c89f-4611-a463-b980e5c53eb9` (l'adresse de retour de WAM pour
   une app de bureau non empaquetée) › **Configure**.
2. **Advanced settings › Allow public client flows** : **Yes**. C'est ce qui manque dans l'erreur AADSTS7000218. Ce
   réglage ouvre aussi le mot de passe direct (ROPC) et le code d'appareil à l'app : c'est un choix à faire. Sans lui,
   Integrated et Password restent indisponibles, et le reste marche.
3. Page **API permissions** (§ 3.3) : **Add a permission** › *APIs my organization uses* › **Azure SQL Database**
   (Application ID `022907d3-0f1b-48f7-badc-1ba6abab6d66`) › **Delegated** › **user_impersonation**. Ridestack
   demande `https://database.windows.net/.default`. Sans elle : AADSTS65001.

## 4. Vérifier l'éditeur (publisher verification)

C'est l'étape qui conditionne l'adoption. Pour une application multitenant **non vérifiée**, enregistrée après novembre
2020 et qui demande plus que la connexion de base, Entra envoie par défaut l'utilisateur d'une autre organisation vers
l'**approbation d'un administrateur** (« risk-based step-up consent », actif par défaut). Concrètement, l'utilisateur
voit « Need admin approval » et ne peut rien faire seul. Avec un éditeur vérifié, l'app porte un badge bleu et l'utilisateur
peut consentir lui-même, si la politique de son organisation le permet.

Documentation : [Vue d'ensemble](https://learn.microsoft.com/entra/identity-platform/publisher-verification-overview),
[Marquer l'app comme vérifiée](https://learn.microsoft.com/entra/identity-platform/mark-app-as-publisher-verified),
[Dépannage](https://learn.microsoft.com/entra/identity-platform/troubleshoot-publisher-verification).

### 4.1 Prérequis

- Un compte **Microsoft AI Cloud Partner Program** (ex-MPN), **vérifié** dans Partner Center (<https://partner.microsoft.com>).
  L'inscription est gratuite ; la vérification de l'entreprise peut prendre plusieurs jours.
- Le **Partner One ID du compte global** (PartnerGlobal). Celui d'un « location account » est refusé.
- L'app enregistrée dans un tenant **associé** à ce compte Partner Center (§ 1).
- Un **domaine d'éditeur vérifié** (`ridestack.dev`, § 2), qui correspond au domaine de l'adresse e-mail utilisée pour le
  compte Partner Center, ou qui est un domaine vérifié du tenant.
- Pour la personne qui fait la vérification : **Application Administrator** ou **Cloud Application Administrator** dans
  Entra, **Account Admin** ou **Partner Admin** dans Partner Center, et la **MFA** activée.

**État au 14 novembre 2026** : inscription au programme partenaire faite, compte **A2DEV**, onglet Partner de Legal
info à **Authorized** ; tenant **a2-dev.fr** (`3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16`) associé (page Tenants, onglet
Partner) ; contact principal en `@a2-dev.fr`, qui correspond au domaine d'éditeur de l'app. Éditeur vérifié
le même jour (§ 4.2).

#### a) Avez-vous déjà un compte Partner Center ?

Ridestack a déjà un compte Partner Center pour le Microsoft Store (`STORE_IDENTITY` dans `forge.config.ts`). Ce compte
de **développeur d'applications** n'est pas forcément inscrit au **programme partenaire** : il faut les deux.

1. Ouvrez <https://partner.microsoft.com/dashboard> avec le compte qui gère la fiche Store.
2. Roue dentée en haut à droite › **Account settings** ›
   <https://partner.microsoft.com/dashboard/account/v3/organization/legalinfo> (**Legal info**).
3. Regardez les onglets de la page : s'il y a un onglet **Partner** avec un état **Authorized** ou **Verified**, vous
   êtes inscrit au programme partenaire ; passez au b). S'il n'y a que *Developer*, inscrivez-vous au programme.

#### b) S'inscrire au programme partenaire (si nécessaire)

1. Ouvrez <https://partner.microsoft.com/dashboard/account/v3/enrollment/introduction/partnership>
   (ou, depuis l'accueil de Partner Center, **Settings › Account settings › Programs › Microsoft AI Cloud Partner Program › Get started**).
2. Connectez-vous avec un compte **professionnel** du tenant choisi au § 1 (pas un compte personnel outlook.com).
3. Remplissez le profil de l'entreprise : raison sociale exacte (comme sur le Kbis), adresse, SIRET si demandé,
   contact principal avec une adresse e-mail **@ridestack.dev** ou **@a2-dev.fr** (le domaine compte, voir plus haut).
4. Acceptez le contrat du programme partenaire, validez.
5. Microsoft vérifie l'entreprise et l'adresse e-mail : vous recevrez un e-mail à valider, puis éventuellement une
   demande de pièces (Kbis, facture…). Suivez l'état sur
   <https://partner.microsoft.com/dashboard/account/v3/organization/legalinfo> (onglet **Partner**). Comptez de un à
   plusieurs jours.

Documentation : [Créer un compte et s'inscrire au programme](https://learn.microsoft.com/partner-center/enroll/mpn-create-a-partner-center-account),
[États de la vérification](https://learn.microsoft.com/partner-center/enroll/verification-responses).

#### c) Trouver le Partner One ID

1. Ouvrez <https://partner.microsoft.com/dashboard/v2/account-settings/organization/identifiers> (ou Legal info ›
   menu de gauche **Identifiers**, section *Organization profile*).
2. Onglet **Microsoft AI Cloud Partner Program** (le premier) : ligne de type **PartnerGlobal**, colonne Partner One
   ID (ou MPN ID). Notez ce nombre. N'utilisez pas celui de type *PartnerLocation*.
3. **Pas l'onglet *Publisher*** : son « Partner Id » est l'ID *PartnerLocation*. Essayé le 14/11/2026, il a été
   refusé par la vérification (« The MPN ID you provided … does not exist, or you do not have access to it ») ;
   l'ID PartnerGlobal est passé. Partner Center demande de ne pas diffuser l'ID PartnerGlobal : il n'est pas écrit ici,
   relisez-le sur cette page.

#### d) Associer le tenant de l'app au compte Partner Center

1. Ouvrez <https://partner.microsoft.com/dashboard/account/v3/tenantmanagement> (**Account settings › Tenants**).
2. Si le tenant `3ccdab2b-eec7-4e8b-bf6c-5bc30b9cda16` est dans la liste, c'est fait.
3. Sinon : **Associate Azure AD** (ou **Associate Microsoft Entra ID**) › connectez-vous avec un Global Administrator
   du tenant de l'app › acceptez.

Documentation : [Associer un tenant à Partner Center](https://learn.microsoft.com/partner-center/account-settings/multi-tenant-account).

#### e) Vos rôles dans Partner Center

<https://partner.microsoft.com/dashboard/account/v3/usermanagement> (**Account settings › User management**) : votre
compte doit avoir **Account admin** ou **Partner admin** (ex-« MPN Admin »).

### 4.2 La vérification

**✅ Faite le 14/11/2026 à 09:18 UTC** : l'app montre « Publisher verified », éditeur **A2DEV**, domaine `a2-dev.fr`.
Elle a été faite en ligne de commande, par Microsoft Graph (connecté au tenant a2-dev.fr, avec la MFA) :

```bash
az rest --method POST --url "https://graph.microsoft.com/v1.0/applications/da70b252-1c79-40fc-be0a-2910fffca8a9/setVerifiedPublisher" --headers "Content-Type=application/json" --body '{"verifiedPublisherId":"<ID PartnerGlobal>"}'
```

Pour relire l'état : `az rest --method GET --url "https://graph.microsoft.com/v1.0/applications/da70b252-1c79-40fc-be0a-2910fffca8a9?\$select=verifiedPublisher"`.

Par le portail, la même chose :

Lien direct (le même qu'au § 3.4) : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Branding/appId/7e00c66c-c89f-4611-a463-b980e5c53eb9/isMSAApp~/false>

1. Connectez-vous avec un compte qui a la MFA et le rôle Application Administrator (§ 1.2).
2. Section **Publisher verification** en bas de la page › **Add MPN ID to verify publisher**.
3. Saisissez le Partner One ID (§ 4.1 c) › cochez la case d'acceptation › **Verify and save**.
4. En cas de succès, la page affiche « Publisher verified » avec le nom de l'entreprise et le badge bleu.
5. En cas d'erreur, le message dit laquelle des conditions du § 4.1 manque ; le tableau des erreurs est dans
   [Dépannage](https://learn.microsoft.com/entra/identity-platform/troubleshoot-publisher-verification).

La vérification d'éditeur n'existe pas dans les clouds souverains (US Gov, Chine) : c'est une des raisons pour
lesquelles Ridestack ne cible que le cloud public pour l'instant.

## 5. Mettre l'ID d'application dans Ridestack

### Pour essayer (développement)

Sans rien modifier dans le code, avec l'ID noté au § 3.1 :

```bash
RIDESTACK_ENTRA_CLIENT_ID=7e00c66c-c89f-4611-a463-b980e5c53eb9 npm run dev
```

ou, dans PowerShell :

```powershell
$env:RIDESTACK_ENTRA_CLIENT_ID = '7e00c66c-c89f-4611-a463-b980e5c53eb9'; npm run dev
```

ou, pour une session de test du skill `run-ridestack` :

```bash
node .agents/skills/run-ridestack/scripts/ridestack.mjs up --env RIDESTACK_ENTRA_CLIENT_ID=7e00c66c-c89f-4611-a463-b980e5c53eb9
```

Sans identifiant, Ridestack affiche « Microsoft Entra ID isn't set up in this build of Ridestack yet ».

Pour regarder l'interface sans Azure, deux modes simulés existent dans les builds de développement :
- `RIDESTACK_ENTRA_TEST=signedIn|signInNeeded` : un compte fictif, ses annuaires, namespaces et rôles (la connexion
  elle-même échoue : le compte n'a pas de jeton) ;
- `RIDESTACK_ROLES_TEST=owner|receiver|sender|reader` : n'importe quelle connexion Service Bus (l'émulateur par exemple)
  se comporte comme un compte qui aurait ces rôles, pour voir ce qui est grisé.

### Pour la sortie

Dans `features.config.ts` :
1. `const ENTRA_CLIENT_ID = '7e00c66c-c89f-4611-a463-b980e5c53eb9';` — **fait** : `npm run dev` se connecte avec
   l'app sans variable d'environnement (la variable `RIDESTACK_ENTRA_CLIENT_ID` sert encore à essayer une autre app).
2. Ajoutez `'entra'` à `RELEASED` quand la recette (§ 7) est faite (décision 7A : gratuit, dans une 1.0.x).

Le paquet du Microsoft Store ne demande rien de plus : le serveur local écoute sur 127.0.0.1, ce qu'une app MSIX en
confiance totale peut faire, et Windows ne montre pas d'alerte de pare-feu pour une écoute en local.

Avant de publier, mettez aussi à jour la **page de confidentialité** du site (<https://ridestack.dev/legal/privacy>) :
avec Entra ID, Ridestack contacte `login.microsoftonline.com` (connexion, dans le navigateur) et `management.azure.com`
(Azure Resource Manager, en lecture), et garde sur l'ordinateur, chiffrés, le nom du compte, son annuaire et ses
jetons. Il ne charge toujours aucun contenu distant.

## 6. Monter un tenant de test

**Décision du 14/11/2026 : pas de tenant de test payant.** La recette (§ 7) se fera avec le Service Bus d'un client, déjà
en place. Ce que cela demande :
- **Le consentement dans le tenant du client** : l'éditeur étant vérifié (§ 4), vous pourrez peut-être accepter
  vous-même ; si la politique du client réserve le consentement aux administrateurs (« Need admin approval »), il faudra
  l'accord d'un administrateur du client. Lien à lui transmettre (§ 8) :
  `https://login.microsoftonline.com/organizations/adminconsent?client_id=7e00c66c-c89f-4611-a463-b980e5c53eb9`,
  ouvert avec un compte Global ou Cloud Application Administrator du client. Sans cet accord, la recette s'arrête au
  point 2 (« Need admin approval »).
- **Des rôles sur un namespace du client** : idéalement un namespace hors production, où votre compte a tour à tour (ou
  sur trois comptes) les rôles du tableau du § 6.2. À défaut, notez quels rôles vous avez, et vérifiez que Ridestack
  montre et grise ce qu'ils permettent.
- **Prudence en PROD** : les points 8 (purger) et 12 de la recette changent des données ; ne les faites que sur un
  namespace de test du client, jamais en production.

La suite de ce paragraphe décrit le tenant de test payant, pour mémoire.

Un abonnement Azure du tenant de test (ou de n'importe quel tenant où vous pouvez créer des utilisateurs), un namespace
et trois comptes : c'est ce qui permet de vérifier les trois façons de lister (§ 7).

### 6.0 Un abonnement Azure

1. Ouvrez <https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBladeV2> (menu : recherche
   `Subscriptions`). Vérifiez en haut à droite que vous êtes dans le bon annuaire (§ 0).
2. S'il y a un abonnement à l'état **Active**, utilisez-le. Sinon : **Add** (ou
   <https://azure.microsoft.com/free>, essai gratuit avec crédit, carte bancaire demandée pour l'identité, à saisir
   vous-même) ou un abonnement **Pay-As-You-Go**.
3. Coût : un namespace Service Bus **Standard** coûte environ 10 € par mois, facturé à l'heure ; supprimez le groupe
   de ressources à la fin de la recette (§ 6.3).

### 6.1 Le namespace

Par le portail, lien direct : <https://portal.azure.com/#create/Microsoft.ServiceBus>
(menu : **Create a resource** › cherchez `Service Bus` › **Create**).

1. Onglet **Basics** :

   | Champ | Valeur |
   |---|---|
   | Subscription | l'abonnement du § 6.0 |
   | Resource group | **Create new** › `rg-ridestack-test` |
   | Namespace name | `ridestack-entra-test` (unique au monde : ajoutez un suffixe si refusé, par exemple `-a2`) |
   | Location | `West Europe` |
   | Pricing tier | **Standard** (les topics ne sont pas en Basic) |

2. **Review + create** › **Create**. Attendez « Your deployment is complete » (une à deux minutes) › **Go to resource**.
3. Dans le namespace, menu de gauche **Entities › Queues** › **+ Queue** › Name `orders` › **Create**.
4. **Entities › Topics** › **+ Topic** › Name `events` › **Create**.
5. Cliquez le topic `events` › **Entities › Subscriptions** › **+ Subscription** › Name `audit`,
   Max delivery count `10` › **Create**.

Pour retrouver le namespace : <https://portal.azure.com/#browse/Microsoft.ServiceBus%2Fnamespaces>.

Documentation : [Créer un namespace et une queue dans le portail](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-quickstart-portal),
[Créer un topic et des abonnements](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-quickstart-topics-subscriptions-portal).

Avec Azure CLI : soit dans le navigateur, sans rien installer, avec Cloud Shell (<https://shell.azure.com>, choisissez
**Bash**), soit sur votre poste après l'avoir installé
([Installer Azure CLI sous Windows](https://learn.microsoft.com/cli/azure/install-azure-cli-windows)) puis `az login`.
Vérifiez l'abonnement courant avec `az account show` (et `az account set --subscription <nom ou ID>` pour en changer).

```bash
az group create --name rg-ridestack-test --location westeurope
```

```bash
az servicebus namespace create --resource-group rg-ridestack-test --name ridestack-entra-test --location westeurope --sku Standard
```

```bash
az servicebus queue create --resource-group rg-ridestack-test --namespace-name ridestack-entra-test --name orders
```

```bash
az servicebus topic create --resource-group rg-ridestack-test --namespace-name ridestack-entra-test --name events
```

```bash
az servicebus topic subscription create --resource-group rg-ridestack-test --namespace-name ridestack-entra-test --topic-name events --name audit
```

Facultatif, pour tester le cas qui motive Entra ID : un second namespace **sans clés SAS**. Créez-le comme le premier
(nom `ridestack-entra-nokeys`), puis portail › ce namespace › **Settings › Local Authentication** › **Disabled** ›
Save, ou :

```bash
az servicebus namespace create --resource-group rg-ridestack-test --name ridestack-entra-nokeys --location westeurope --sku Standard
```

```bash
az servicebus namespace update --resource-group rg-ridestack-test --name ridestack-entra-nokeys --disable-local-auth true
```

Documentation : [Désactiver l'authentification locale](https://learn.microsoft.com/azure/service-bus-messaging/disable-local-authentication).

### 6.2 Les trois comptes

**Créer les utilisateurs.** Lien direct : <https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserManagementMenuBlade/~/AllUsers>
(menu : **Identity › Users › All users**). Pour chacun des trois :

1. **+ New user** › **Create new user**.
2. User principal name `bus-owner` (puis `bus-reader`, `bus-receiver`) @ `a2-dev.fr` (liste déroulante du domaine,
   le domaine principal du tenant).
3. Display name `Bus Owner` (puis `Bus Reader`, `Bus Receiver`).
4. Password : laissez **Auto-generate password**, cliquez l'œil et **copiez le mot de passe** (il ne sera plus affiché).
5. **Review + create** › **Create**.
6. À la première connexion (§ 7), Microsoft demandera de changer ce mot de passe, puis de configurer la MFA :
   prévoyez votre téléphone avec Microsoft Authenticator.

Documentation : [Créer un utilisateur](https://learn.microsoft.com/entra/fundamentals/how-to-create-delete-users).

**Donner les rôles sur le namespace.** Portail Azure › <https://portal.azure.com/#browse/Microsoft.ServiceBus%2Fnamespaces>
› `ridestack-entra-test` › menu de gauche **Access control (IAM)** › **+ Add** › **Add role assignment** :

1. Onglet **Role** : cherchez le rôle (par exemple `Azure Service Bus Data Owner`), cliquez sa ligne › **Next**.
   Pour `Reader`, il est sous l'onglet **Job function roles** (pas *Privileged administrator roles*).
2. Onglet **Members** : *Assign access to* **User, group, or service principal** › **+ Select members** › cherchez
   `bus-owner` › **Select** › **Next**.
3. Onglet **Review + assign** › **Review + assign**.
4. Recommencez pour chaque ligne du tableau :

| Compte | Rôles sur le namespace | Ce que Ridestack doit montrer |
|---|---|---|
| `bus-owner` | **Azure Service Bus Data Owner** | tout permis, liste par Service Bus |
| `bus-reader` | **Reader** + **Azure Service Bus Data Receiver** | lecture et purge ; envoi et création grisés ; liste par Azure Resource Manager |
| `bus-receiver` | **Azure Service Bus Data Receiver** seul | namespace absent de la liste (pas de lecture du namespace) : à taper ou à coller depuis le portail ; lecture et purge |

Pour vérifier : même page › onglet **Role assignments**.

Documentation : [Attribuer un rôle dans le portail](https://learn.microsoft.com/azure/role-based-access-control/role-assignments-portal),
[Les rôles Service Bus](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-role-based-access-control).

En CLI, avec l'ID de ressource du namespace :

```bash
NS=$(az servicebus namespace show --resource-group rg-ridestack-test --name ridestack-entra-test --query id --output tsv)
```

```bash
az role assignment create --assignee bus-owner@a2-dev.fr --role "Azure Service Bus Data Owner" --scope "$NS"
```

```bash
az role assignment create --assignee bus-reader@a2-dev.fr --role "Reader" --scope "$NS"
```

```bash
az role assignment create --assignee bus-reader@a2-dev.fr --role "Azure Service Bus Data Receiver" --scope "$NS"
```

```bash
az role assignment create --assignee bus-receiver@a2-dev.fr --role "Azure Service Bus Data Receiver" --scope "$NS"
```

Les attributions de rôle peuvent mettre quelques minutes à prendre effet. Mettez aussi quelques messages dans `orders`
pour avoir quelque chose à lire : avec Ridestack et une clé (namespace › **Settings › Shared access policies** ›
`RootManageSharedAccessKey` › **Primary Connection String**), ou dans le portail (namespace › **Queues** › `orders` ›
**Service Bus Explorer** › **Send messages**).

Un quatrième cas utile : un **invité** (B2B). Entra admin center ›
<https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserManagementMenuBlade/~/AllUsers> › **+ New user** ›
**Invite external user** › l'adresse d'un compte d'un autre tenant › **Review + invite**. L'invité accepte depuis
l'e-mail reçu. Donnez-lui Data Receiver sur le namespace (comme ci-dessus), et connectez-vous avec lui en indiquant le
domaine du tenant de test dans le champ **Directory** (ou en choisissant le namespace dans la liste, qui le fait seul).

Documentation : [Inviter un utilisateur externe](https://learn.microsoft.com/entra/external-id/b2b-quickstart-add-guest-users-portal).

### 6.3 Après la recette

Supprimez tout d'un coup : <https://portal.azure.com/#browse/resourcegroups> › `rg-ridestack-test` ›
**Delete resource group** › tapez le nom › **Delete**. Ou :

```bash
az group delete --name rg-ridestack-test
```

## 7. La recette

Avec l'ID d'application en place (§ 5), pour chacun des trois comptes. Ce sont aussi les points qui tranchent ce que la
documentation de Microsoft laisse ouvert (question 2 du canvas).

Conseil : faites chaque compte dans un profil de navigateur différent, ou déconnectez-vous de Microsoft entre deux
(<https://login.microsoftonline.com/logout.srf>), sinon le navigateur reprend le compte précédent sans demander.

| # | Action | Attendu |
|---|---|---|
| 1 | Accueil › **Sign in with Microsoft Entra ID** | Le navigateur s'ouvre sur la page de Microsoft ; Ridestack affiche « Continue in your browser » avec Cancel |
| 2 | Se connecter, accepter le consentement | La page du navigateur dit « You're signed in to Ridestack » ; Ridestack passe à la liste des namespaces |
| 3 | Lire la liste | `owner` et `reader` voient `ridestack-entra-test` ; `receiver` ne le voit pas (pas de *namespaces/read*) |
| 4 | Choisir le namespace | « What your roles allow » correspond au tableau du § 6.2 |
| 5 | Continue › **Save and connect** | La barre latérale liste `orders` et `events` avec leurs compteurs ; pour `reader`, les vérifications du formulaire disent « Through Azure Resource Manager » |
| 6 | `receiver` : taper `ridestack-entra-test` sans l'adresse du portail | Le listage échoue avec le conseil de coller la page du portail ; une fois collée (Edit › Namespace), la barre latérale se remplit par Resource Manager |
| 7 | Survoler **New message** avec `reader` ou `receiver` | Grisé : « Needs Azure Service Bus Data Sender » |
| 8 | Lire, puis purger `orders` avec `reader` | Ça marche (Data Receiver) |
| 9 | Settings › **Azure accounts** | Le compte, le nombre de connexions, Sign out |
| 10 | Révoquer les sessions du compte (Entra admin center › [Users](https://entra.microsoft.com/#view/Microsoft_AAD_UsersAndTenants/UserManagementMenuBlade/~/AllUsers) › le compte › **Revoke sessions**), attendre l'expiration du jeton d'accès (jusqu'à environ une heure) ou redémarrer Ridestack | Le compte passe en « Sign in needed » : bouton **Sign in** sur la carte de l'accueil, « Sign in again » dans l'onglet, un toast. Le navigateur ne s'ouvre jamais tout seul |
| 11 | Un assistant IA lit la connexion pendant que la connexion Microsoft est expirée | L'assistant reçoit un refus clair ; Ridestack montre le toast « Sign in again as… » |
| 12 | Namespace sans clés (§ 6.1) | Ridestack s'y connecte avec Entra ID |
| 13 | Compte invité | Connexion au namespace de l'autre tenant, jetons demandés à ce tenant |
| 14 | Settings › Azure accounts › **Sign out** | La connexion enregistrée reste, et demande de se reconnecter |

Pour le point 2 : la page de consentement doit montrer le nom Ridestack, le logo, le domaine `ridestack.dev` et, une fois
le § 4 fait, le badge bleu de l'éditeur vérifié. Dans le tenant de test, si le consentement est réservé aux
administrateurs, accordez-le une fois avec le lien du § 8 (connecté en Global Administrator du tenant de test).

Pour le point 10, documentation : [Révoquer l'accès d'un utilisateur](https://learn.microsoft.com/entra/identity/users/users-revoke-access).

Notez pour chaque compte si le listage passe par Service Bus ou par Resource Manager (vérifications du formulaire, ou
propriété « Read through » de l'onglet Overview) : c'est la réponse à la question laissée ouverte par la documentation
(Microsoft documente Data Owner pour lire les compteurs, un outil tiers dit que Reader suffit).

## 8. Ce que les organisations clientes devront faire

Il est utile de publier ce qui suit sur ridestack.dev (une page d'aide « Microsoft Entra ID »), avec le lien d'accord
administrateur prêt à copier.

### Le consentement

À la première connexion, Microsoft montre une page de consentement : Ridestack demande à **accéder à Azure Service Bus**
et à **Azure Service Management** en votre nom. Selon la politique de l'organisation :

- l'utilisateur peut accepter lui-même (éditeur vérifié, politique « allow user consent ») ;
- ou il voit « Need admin approval » / l'erreur AADSTS65001 ou AADSTS90094. Un administrateur de l'organisation donne
  alors son accord une fois pour tous, en ouvrant (connecté avec un compte Global ou Cloud Application Administrator) :

  `https://login.microsoftonline.com/<ID-OU-DOMAINE-DU-TENANT-CLIENT>/adminconsent?client_id=7e00c66c-c89f-4611-a463-b980e5c53eb9`

  Par exemple, pour l'organisation `contoso.com` : `https://login.microsoftonline.com/contoso.com/adminconsent?client_id=7e00c66c-c89f-4611-a463-b980e5c53eb9`.
  `organizations` à la place du domaine marche aussi : Microsoft prend alors le tenant du compte connecté.

  La page de retour vers `localhost` peut ne pas s'afficher après l'accord : ce n'est pas grave, le consentement est
  enregistré. L'administrateur peut aussi passer par Entra admin center ›
  [Enterprise applications](https://entra.microsoft.com/#view/Microsoft_AAD_IAM/StartboardApplicationsMenuBlade/~/AppAppsPreview)
  › Ridestack › **Security › Permissions** › **Grant admin consent for …** une fois qu'un utilisateur a essayé de se connecter.

- Les demandes d'approbation des utilisateurs, si l'organisation les a activées, arrivent dans Entra admin center ›
  **Enterprise applications › Admin consent requests** :
  <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/StartboardApplicationsMenuBlade/~/AccessRequests>.
- Le réglage qui décide si un utilisateur peut consentir seul : **Enterprise applications › Consent and permissions ›
  User consent settings** : <https://entra.microsoft.com/#view/Microsoft_AAD_IAM/ConsentPoliciesMenuBlade/~/UserSettings>.

Documentation à donner aux administrateurs : [Accorder le consentement administrateur](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent),
[Réglages du consentement des utilisateurs](https://learn.microsoft.com/entra/identity/enterprise-apps/configure-user-consent),
[Le flux de demande d'approbation](https://learn.microsoft.com/entra/identity/enterprise-apps/configure-admin-consent-workflow),
[Le consentement renforcé selon le risque](https://learn.microsoft.com/entra/identity/enterprise-apps/configure-risk-based-step-up-consent).

### Les rôles

Ridestack fait ce que les rôles Azure de l'utilisateur permettent, et grise le reste en disant quel rôle demander :

| Pour… | Rôle à donner sur le namespace |
|---|---|
| Voir la liste des queues, topics et abonnements, et leurs compteurs | **Reader** (ou Data Owner) |
| Lire, purger, déplacer en dead-letter | **Azure Service Bus Data Receiver** |
| Envoyer, renvoyer, resoumettre | **Azure Service Bus Data Sender** |
| Créer, modifier, supprimer des entités | **Azure Service Bus Data Owner** |

La combinaison conseillée pour la PROD en lecture : **Reader + Azure Service Bus Data Receiver**. Un rôle donné sur une
seule queue ne permet pas de lister le namespace (§ 10).

Où les donner : portail Azure › le namespace › **Access control (IAM)** › **Add role assignment** (pas à pas au § 6.2).
Documentation : [Les rôles Service Bus](https://learn.microsoft.com/azure/service-bus-messaging/service-bus-role-based-access-control).

### L'accès conditionnel

- **MFA** : demandée dans le navigateur, normalement.
- **« Appareil conforme » ou « joint à Entra »** : la page de Microsoft s'ouvre dans le navigateur par défaut. Il doit
  pouvoir présenter l'appareil : Edge connecté au profil professionnel, Chrome avec l'extension
  [Microsoft Single Sign On](https://chromewebstore.google.com/detail/microsoft-single-sign-on/ppnbnpeolgkicgegkbkbjmhlideopiji)
  (ou la stratégie `CloudAPAuthEnabled`), Firefox avec « Windows single sign-on » activé (Paramètres › Vie privée et
  sécurité › Connexion unique Windows). Pas en navigation privée.
- **Code d'appareil bloqué** : sans effet, Ridestack ne l'utilise pas.

Pour comprendre un refus, l'administrateur regarde le journal des connexions du compte :
<https://entra.microsoft.com/#view/Microsoft_AAD_IAM/MonitoringMenuBlade/~/SignIns> (onglet **Conditional Access** de
la ligne). Documentation : [Accès conditionnel et navigateurs](https://learn.microsoft.com/entra/identity/conditional-access/concept-conditional-access-conditions#supported-browsers).

## 9. Dépannage

Pour tout code AADSTS, la page <https://login.microsoftonline.com/error> donne l'explication de Microsoft (collez le
code, par exemple `AADSTS65001`) ; la liste complète est dans
[Codes d'erreur d'authentification](https://learn.microsoft.com/entra/identity-platform/reference-error-codes).

| Erreur | Cause | Correction |
|---|---|---|
| « Microsoft Entra ID isn't set up in this build » | `ENTRA_CLIENT_ID` vide | § 5 |
| AADSTS700016 | L'app n'existe pas pour ce tenant : mauvais ID, ou app non multitenant | Vérifier l'ID et « Supported account types » (§ 3.1) |
| AADSTS50011 | L'adresse de retour ne correspond pas | `http://localhost` sous *Mobile and desktop applications* (§ 3.2) |
| AADSTS7000218 | Un secret est exigé : l'adresse de retour est enregistrée sous *Web* | La déplacer sous *Mobile and desktop applications* |
| AADSTS65001, AADSTS90094 | Consentement manquant ou réservé à un administrateur | Vérification de l'éditeur (§ 4), lien d'accord administrateur (§ 8) |
| AADSTS65001 seulement pour la liste des namespaces | La permission *Azure Service Management* manque | § 3.3, puis se reconnecter |
| AADSTS50020, AADSTS90072 | Le compte n'est pas dans l'annuaire du namespace | Inviter le compte (B2B), ou indiquer le bon **Directory** |
| AADSTS50076, AADSTS50079 | MFA demandée de nouveau | « Sign in again » dans Ridestack |
| AADSTS53003, AADSTS53000 | Bloqué par l'accès conditionnel (appareil, lieu, application) | Voir avec les administrateurs de l'organisation (§ 8) |
| « Unauthorized access. 'Listen' claim(s) are required » | Pas de Data Receiver sur l'entité | Donner le rôle ; attendre quelques minutes |
| « Service Bus doesn't let … list … » dans Ridestack | Pas Data Owner, et Ridestack ne connaît pas l'adresse Azure du namespace | Edit › coller la page du namespace dans le portail Azure |
| La liste des namespaces est vide | Le compte n'a pas de lecture sur les namespaces (rôle de données seul) | Taper le nom, ou coller la page du portail ; ou donner Reader |
| 403 de Resource Manager à la lecture des queues | Le rôle est donné sur une seule queue, pas sur le namespace | Donner le rôle au niveau du namespace |

Ridestack garde le code AADSTS dans le détail de l'erreur (bouton **Details** de LoadError, journal d'activité).

La page « adresse à coller » pour un namespace, c'est l'adresse du navigateur quand le namespace est ouvert dans le
portail Azure : elle commence par `https://portal.azure.com/#@…/resource/subscriptions/…/providers/Microsoft.ServiceBus/namespaces/…`.

## 9 bis. Azure Queue Storage

Les comptes de stockage apparaissent dans la liste de l'accueil à côté des namespaces (Azure Resource Manager,
`Microsoft.Storage/storageAccounts`, ceux qui ont un point de file). Les rôles lus sur le compte décident de ce qui est
grisé :

| Rôle | Ce qu'il ouvre dans Ridestack |
|---|---|
| **Storage Queue Data Reader** | la liste des files et les 32 premiers messages de chacune |
| **Storage Queue Data Message Sender** | envoyer, renvoyer des copies |
| **Storage Queue Data Message Processor** | lire le reste, supprimer, déplacer, renvoyer les dead letters ; les messages lus reviennent seuls après 30 s |
| **Storage Queue Data Contributor** | tout cela, plus vider une file, rendre les messages lus visibles aussitôt, créer et supprimer des files |

Ridestack ne lit jamais les clés du compte par Resource Manager (`listKeys`), même avec Contributor : aucune clé n'est
gardée. Un compte où l'accès par clé est coupé (`KeyBasedAuthenticationNotPermitted`) ne s'ouvre qu'avec Entra ID.

Pour la recette : un compte de stockage dans `rg-ridestack-test`, une file `orders` et sa file d'échecs (créée par une
Azure Function, ou à la main sous le même nom suivi du suffixe d'Azure Functions), et les quatre rôles ci-dessus donnés
tour à tour à `bus-reader`.

Pas à pas dans le portail :
1. <https://portal.azure.com/#create/Microsoft.StorageAccount-ARM> › Resource group `rg-ridestack-test`, Storage account
   name `ridestackentratest` (minuscules et chiffres seulement, unique au monde), Region `West Europe`, Performance
   **Standard**, Redundancy **LRS** › **Review + create** › **Create** › **Go to resource**.
2. Menu de gauche **Data storage › Queues** › **+ Queue** › `orders` › OK ; puis la file d'échecs de la même façon.
3. **Access control (IAM)** › **Add role assignment** › le rôle (`Storage Queue Data Reader`…) › Members `bus-reader`
   › **Review + assign** (comme au § 6.2). Pour passer au rôle suivant, retirez le précédent dans l'onglet
   **Role assignments**.
4. Pour couper l'accès par clé : **Settings › Configuration** › **Allow storage account key access** › **Disabled** › Save.

Documentation : [Rôles pour les données des files](https://learn.microsoft.com/azure/storage/queues/assign-azure-role-data-access),
[Empêcher l'accès par clé](https://learn.microsoft.com/azure/storage/common/shared-key-authorization-prevent).

## 10. Ce qui n'est pas couvert

- **Comptes Microsoft personnels** (outlook.com…) qui ont un abonnement Azure : Ridestack se connecte par
  `organizations`. Les ajouter demanderait `common`, le type de comptes « … and personal Microsoft accounts », et le
  choix de l'annuaire à la connexion.
- **Clouds souverains** (Azure US Government, Azure Chine) : un enregistrement d'app par cloud, d'autres adresses, et pas
  de vérification d'éditeur.
- **Le gestionnaire de comptes de Windows (WAM)** : écarté (modules natifs face au bytecode V8, à l'obfuscation et au MSIX).
- **Les règles des abonnements** (onglet Rules) avec un rôle de données seul : Resource Manager ne les donne qu'à Reader
  ou plus.
- **Un rôle donné sur une seule entité** : l'entité se lit, mais le namespace ne se liste pas.
- **Les brokers locaux** restent en clé SAS : l'émulateur ne fait pas Entra ID.

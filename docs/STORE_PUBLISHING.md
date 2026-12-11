# Publier sur le Microsoft Store en ligne de commande

Ridestack se publie sur le Microsoft Store avec le **Microsoft Store Developer CLI** (`msstore`), piloté par le
skill `publish-store` (`.agents/skills/publish-store/SKILL.md`). Ce guide décrit la mise en place, faite une
fois, puis ce que fait une publication.

Référence du CLI : <https://learn.microsoft.com/windows/apps/publish/msstore-dev-cli/commands>.

## Ce qui est en place (15 novembre 2026)

| Élément | Valeur |
|---|---|
| CLI | Microsoft Store Developer CLI 0.4.4, installé depuis le Store (`winget install --id 9P53PC5S0PHJ --source msstore`), commande `msstore` |
| Produit Ridestack | Store ID `9NP026NQZQ2M`, identité `A2DEV.Busrider` |
| Seller ID | `<seller-id>` (Partner Center › Account settings › Identifiers › onglet *Publisher*) |
| Tenant | a2-dev.fr, `<tenant-id>` |
| App Entra du CLI | **Ridestack Store Publishing**, client ID `<store-cli-client-id>`, objet `<store-cli-object-id>` : un seul tenant, aucune permission, aucune adresse de retour |

Les valeurs entre chevrons ne sont pas dans le dépôt : le mainteneur les garde dans
`$env:RIDESTACK_PRIVATE_DIR\identifiers.md`, hors du dépôt. Ne les y remettez pas.

Ce n'est **pas** l'app « Ridestack » de la connexion Entra ID à Service Bus (`docs/ENTRA_ID.md`) : celle-là est
un client public sans secret, et doit le rester. Celle-ci a un secret et n'ouvre que Partner Center.

## Ce qu'il reste à faire, une fois (vous)

### 1. Créer le secret

1. Ouvrez l'app : <https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/<store-cli-client-id>/isMSAApp~/false>
   (Entra admin center › App registrations › Ridestack Store Publishing › **Certificats & secrets**).
2. **Nouveau secret client** › Description `msstore`, Expiration **24 mois** › **Ajouter**.
3. Copiez la **Valeur** (pas l'ID du secret) : elle ne sera plus affichée. Ne la collez nulle part ailleurs
   qu'à l'étape 3.

Notez la date d'expiration : à cette date, refaites les étapes 1 et 3 (pas la 2).

### 2. Donner accès à Partner Center

1. <https://partner.microsoft.com/dashboard> › roue dentée › **Account settings** › **User management**.
2. Onglet **Microsoft Entra applications** › **Add Microsoft Entra application**.
3. Cochez **Ridestack Store Publishing** › **Next**.
4. Rôle **Manager** (ou **Developer**, qui suffit pour envoyer des paquets et changer les fiches) › **Save**.

### 3. Configurer le CLI, dans votre propre terminal

Pour que le secret ne passe que par vous, lancez ceci dans un terminal à vous (pas par Claude) :

```powershell
msstore reconfigure --tenantId <tenant-id> --sellerId <seller-id> --clientId <store-cli-client-id>
```

Le CLI demande le secret : collez la Valeur de l'étape 1. Il le garde dans le Gestionnaire d'identification de
Windows. Pour vérifier :

```powershell
msstore apps get 9NP026NQZQ2M
```

Elle doit afficher Ridestack. Une erreur 401 ou 403 : l'étape 2 n'est pas faite ou pas encore prise en compte
(quelques minutes). AADSTS7000215 : le secret collé n'est pas la Valeur.

## Ce que fait une publication

Demandez-la à Claude (« publie la 1.1.0 sur le Store ») : le skill `publish-store`

1. vérifie la configuration et l'état de la soumission (`msstore info`, `msstore submission status`) ;
2. construit le paquet non signé (`npm run make:store`) ;
3. l'envoie dans un **brouillon** de soumission (`msstore publish … --noCommit`) ;
4. met à jour les textes depuis `docs/STORE_LISTING_<version>.md` (`msstore submission get` / `update`) ;
5. vous résume le brouillon. **Il ne l'envoie en certification que si vous le dites**, pour cette soumission
   (`msstore submission publish`), puis suit la certification (`msstore submission poll` / `status`).

Ce que le CLI ne fait pas : envoyer de **nouvelles captures d'écran** ou de nouveaux logos. Les images déjà dans la
soumission restent ; les nouvelles se déposent dans Partner Center (Apps and games › Ridestack › la soumission ›
Store listings › la langue).

Le CLI envoie des statistiques d'usage à Microsoft par défaut ; pour les couper : `msstore settings --enableTelemetry false`.

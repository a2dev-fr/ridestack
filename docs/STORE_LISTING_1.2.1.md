# Ridestack 1.2.1 — Microsoft Store listing

| | |
|---|---|
| Product ID | `9NP026NQZQ2M` |
| Package identity | `A2DEV.Busrider` (can't change), version `1.2.1.0`, x64, unsigned (the Store signs it) |
| Package | `out/make/msix/x64/Ridestack-win32-x64-1.2.1.msix` (`npm run make:store`), kept as `out/store/1.2.1/` |
| Pricing | Free (unchanged: never change it) |
| Privacy policy, website, support contact | As in 1.2.0 (`docs/STORE_LISTING_1.2.md`) |

A maintenance release of 1.2.0, and the first version published as free software: Ridestack's source code is
under the GNU General Public License, version 3 or later, and the app says so in Settings › About › License.

What changed since 1.2.0:

- **Storage accounts signed in with Entra ID** open with the account's key when the account's roles are Owner or
  Contributor without a Storage … Data role, as the Azure portal does (the 1.1.1 fix, which 1.2.0 had lost).
- **Settings › About › License**: the GPL's notice, the address of the source code and the licence's full text.
- **Dependencies**: Electron 45.4.1 (Chromium's security fixes), graphql 17.1, the Azure, Fluent UI, amqplib,
  tedious and react-window updates, ESLint 10 for the build.

Only **What's new in this version** changes in the listing; the description, features, search terms, screenshots
and certification notes stay as in 1.2.0. The description may gain one line at its end, below.

---

## What's new in this version (1,500 characters at most)

```
• Ridestack is now open source, under the GNU GPL version 3 or later: Settings › About › License says where its code is.
• Storage accounts signed in with Microsoft Entra ID open again when your roles are Owner or Contributor without a Storage Data role: Ridestack reads the account's key, as the Azure portal does.
• Electron 45.4.1, with Chromium's latest security fixes, and updated components.
```

## Description: one line added at the end (10,000 characters at most in all)

After "Features marked Soon in the app are not in this version.":

```
Ridestack is free and open-source software, under the GNU General Public License, version 3 or later.
```

## French (fr-fr) release notes

```
• Ridestack est désormais open source, sous licence GNU GPL version 3 ou ultérieure : Réglages › À propos › Licence indique où se trouve son code.
• Les comptes de stockage ouverts avec Microsoft Entra ID s'ouvrent de nouveau quand vos rôles sont Propriétaire ou Contributeur sans rôle Storage Data : Ridestack lit la clé du compte, comme le portail Azure.
• Electron 45.4.1, avec les derniers correctifs de sécurité de Chromium, et des composants à jour.
```

## Certification notes (add this paragraph after "New in 1.2.0")

```
New in 1.2.1: a maintenance release. Ridestack's source code is now published under the GNU GPL version 3 or later (Settings › About › License). No new program, permission or network access.
```

## Unchanged

Everything else stays as in the 1.2.0 submission (`docs/STORE_LISTING_1.2.md`).

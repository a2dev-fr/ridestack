---
name: publish-store
description: Publish a Ridestack release to the Microsoft Store with the Microsoft Store Developer CLI (msstore): check the CLI's setup, build the unsigned MSIX, upload it to a draft submission, update the listing texts and release notes from docs/STORE_LISTING_<version>.md, read the submission's status and certification, and — only when the user says so in the conversation — commit the draft for certification. Use it whenever the user wants to ship a new version to the Store, update the Store listing, or know where a submission stands.
---

# Publish Ridestack to the Microsoft Store

Ridestack is a packaged (MSIX) app in Partner Center:

| | |
|---|---|
| Product ID (`<productId>` below) | `9NP026NQZQ2M` |
| Package identity | `A2DEV.Busrider` |
| Seller ID | `<seller-id>` |
| Tenant | a2-dev.fr, `<tenant-id>` |
| Partner Center app (for the CLI) | « Ridestack Store Publishing », same tenant, client ID `<store-cli-client-id>` |
| Pricing | `Free` (never change it) |

The values in angle brackets are kept out of the repository: the maintainer reads them from
`$RIDESTACK_PRIVATE_DIR/identifiers.md` (PowerShell: `$env:RIDESTACK_PRIVATE_DIR`). If it is not set or the file is
missing, ask the user for them; never write them into the repository.

The CLI is `msstore` (Microsoft Store Developer CLI, installed from the Store, `9P53PC5S0PHJ`). Its reference:
<https://learn.microsoft.com/windows/apps/publish/msstore-dev-cli/commands>. It prints progress on stderr and
JSON on stdout. Run it from PowerShell or Bash, from the repository root.

## Rules

- **Nothing reaches users without the user's word in this conversation.** Uploading a package and editing the
  draft are fine once the user asked for a release. **Committing** the draft (`msstore submission publish`, or
  `msstore publish` without `--noCommit`) sends it to certification, then to every user: do it only when the
  user says so in plain words for this submission ("send it", "submit it for certification"), after showing
  what goes out (version, release notes, what changed in the texts). An earlier approval doesn't carry over to
  a new draft.
- **Always `--noCommit`** with `msstore publish`. `--noCommit` is not a dry run: the package is uploaded and the
  draft changed.
- **Never** `msstore submission delete`, `rollout halt`, `flights …` changes, `--priceId`, or a `Pricing` change,
  unless the user asks for that very thing. Ridestack is free.
- **Never touch the credentials.** The client secret is the user's: they run `msstore reconfigure` in their
  own terminal. Don't ask for it, don't pass `--clientSecret`, don't print `msstore info`'s output beyond
  whether it is configured. If the CLI says it isn't configured or the secret expired, give the user the
  steps of "Setup" below and stop.
- **Order matters**: `msstore publish` deletes the pending draft and starts a new one from the last published
  submission, so upload the package **first**, then update the texts.
- Store texts follow Ridestack's words: never "poison" (say the Azure Functions failure queue / transferred dead
  letters), never "no telemetry" (usage statistics are opt-in), no promise of a plan or of features not in
  the build.
- Write temporary JSON in the scratchpad, never in the repository.

## 1. Check the setup

```powershell
msstore info
```

It must show a tenant, a seller and a client ID (not "SellerId is not set"). Then:

```powershell
msstore apps get 9NP026NQZQ2M
msstore submission status 9NP026NQZQ2M
```

`submission status` says whether a draft is pending or in certification. A submission in certification can't
be changed: tell the user and stop.

## 2. Build the package

From `master`, up to date, the version in `package.json` higher than the last one published (the Store refuses
an equal or lower version; read it in `msstore submission get`, `ApplicationPackages[].Version`):

```powershell
npm run make:store
```

Unsigned (no `WINDOWS_CERTIFICATE_FILE`): the Store signs it. The package is
`out/make/msix/x64/Ridestack-win32-x64-<version>.msix` (store version `<version>.0`). It takes several minutes:
run it in the background. Any later `electron-forge make` (the Squirrel installer too) empties `out/make/msix`
(the `preMake` hook): build the MSIX last, or copy it first. Keep the release's kit in `out/store/<version>/`:
the MSIX alone in that folder, `Ridestack-300x300.png`, `listing.md` (a copy of the listing file) and
`screenshots/`. Before a major change, the Windows App Certification Kit is worth running on a test-signed build
(`docs/BUILD_WINDOWS.md`).

## 3. Upload it to a draft

```powershell
msstore publish . --inputDirectory out/store/<version> --appId 9NP026NQZQ2M --noCommit --uploadTimeout 1800
```

There is no `--inputFile`: `--inputDirectory` names a folder holding that MSIX only. The default upload timeout
(100 s) is short for a 170 MB package. `msstore` runs `npm install` at the repository root first (check
`git status` after it).

**Check the draft in Partner Center** (Apps and games › Ridestack › the draft › Packages; the built-in browser,
the user signed in). With 1.1.0 (2026-11-16) `msstore` created the draft and uploaded the package but didn't
attach it: the draft still held the old one. If so, the user drags the MSIX onto that Packages page (the
browser pane can't send a local file) and removes the old package; keep only the new one unless the user says
otherwise.

## 4. Update the texts

The texts of a version live in `docs/STORE_LISTING_<version>.md` (description, short description, "What's new",
features, search terms, French release notes, certification notes). Change only what that file says.

**Through the API** only when `msstore submission get` lists the new package in `ApplicationPackages`: a package
added in Partner Center doesn't show there, and `submission update` sends the whole submission back, which would
drop it.

```powershell
$f = "$env:TEMPusrider-submission.json"   # or the scratchpad
msstore submission get 9NP026NQZQ2M | Out-File -Encoding utf8 $f
# edit $f: Listings.'en-us'.BaseListing.Description, .ReleaseNotes, .Features (≤ 20 × 200 chars),
#          .Keywords (≤ 7), .ShortDescription; Listings.'fr-fr'.BaseListing.ReleaseNotes…
$s = Get-Content -Raw $f | ConvertFrom-Json
msstore submission update 9NP026NQZQ2M ($s | ConvertTo-Json -Depth 100 -Compress)
```

Edit with ConvertFrom-Json / ConvertTo-Json (or a Node script), not by hand in the text, and keep
`Pricing.PriceId` as it came (`Free`): `submission update` replaces the whole submission and refuses one
without a price. Read the draft back with `submission get` and check the changed fields.

**Otherwise in Partner Center** (the draft › Store listings › English (United States)), with the built-in
browser: the fields are `#description-required`, `#releaseNotes`, `#shortDescription`, `#feature-0`…`#feature-19`
(Add more makes a new one) and `#trademark` (copyright and trademark info, 200 characters). Set each one with the
element's native `value` setter, then dispatch `input`, `change` and `blur`; Save, reload the page and check the
values.

**Keywords** are a chip field (`#search-terms he-select`, its value readable as `.value`, comma-separated). Scripted
clicks on its × do nothing: take a screenshot and click each × at its coordinates, from the last chip to the
first (the others don't move), checking `.value` after each one; the field may hold a hidden duplicate from an
earlier listing (1.1: a second `azure service bus`) that takes one of the 7 places, and a chip that is shown
once may count twice. To add one, focus the inner input (`he-select.shadowRoot.querySelector('input').focus()`),
type the keyword with real keys, then Enter; focus it again before the next. Then click another field (Developed
by) so the chips reach the form, Save, reload and read `.value` again: without that click, Save kept the old
keywords.

**Certification notes** are product-wide, not in the submission's JSON (`NotesForCertification` comes back empty):
Ridestack › Additional Testing Information (`/dashboard/products/9NP026NQZQ2M/suppinfo/additionaltestinginfo`),
`#certificationNotesDescription`, then Save description. Rewrite them for the version (how to test it without an
Azure account: New local broker › Create and connect).

**Screenshots** go through Claude in Chrome (the user's Chrome, signed in to Partner Center): neither the CLI nor
the built-in browser can send a local file. Load its skill and tools (`file_upload` among them), open the draft's
English listing in a new tab and wait for the Screenshots › Desktop tiles. Each existing tile has its own hidden
`input#image-upload-input` (`find` lists them as "file-input in listing-screenshot-image <caption>"): a
`file_upload` of `out/store/<version>/screenshots/NN-….png` into tile N replaces that image in place, so nothing
is deleted and the order stays (01 into the first tile, and so on; add or delete tiles only when the count
changes). Then each caption: click the caption text under the tile (its `find` ref), wait a second, click in the
dialog's text box (`#captionTextArea`), Ctrl A, type the caption from the listing file, click OK; the dialog
closes a second or two later. Read the 10 captions back (the text of each tile), Save at the bottom of the page,
reload and check the tiles and captions again. Close the tab. If Claude in Chrome isn't connected, ask the user to
connect it (or to upload the files themselves) and wait.

## 5. Show the user, then commit (only on their word)

Summarize: version uploaded, package removed, texts changed (old → new for the release notes), images left to
upload. The user can look at the draft in Partner Center: Apps and games › Ridestack.

Mention Submission options › Publishing hold options: “Don't publish this submission until I select Publish now” lets the
user release the version at the moment of their choice once certified (with the website's update, for example).

When the user says to send it:

```powershell
msstore submission publish 9NP026NQZQ2M
msstore submission poll 9NP026NQZQ2M
```

`poll` waits until the submission is published or fails (certification takes hours to days): run it in the
background, or come back later with `submission status`. On a failure, `submission status` lists the
certification report's errors: report them as they are.

## Setup (once, by the user)

If `msstore info` says the CLI isn't configured, or a call fails with an authentication error (AADSTS7000215,
expired or wrong secret; 401/403, app not in Partner Center):

1. Entra admin center › App registrations › **Ridestack Store Publishing** › Certificates & secrets ›
   **New client secret** (24 months). Copy its **Value** (shown once).
2. Partner Center (<https://partner.microsoft.com/dashboard>) › gear › Account settings › User management ›
   tab **Microsoft Entra applications** › **Add Microsoft Entra application** › Ridestack Store Publishing › role **Manager** (or Developer) › Save. Done once; a new secret
   doesn't need it again.
3. In their own terminal:

   ```powershell
   msstore reconfigure --tenantId <tenant-id> --sellerId <seller-id> --clientId <store-cli-client-id>
   ```

   It asks for the secret. The CLI keeps it in Windows Credential Manager.

The same steps, in French and with links, are in `docs/STORE_PUBLISHING.md`.

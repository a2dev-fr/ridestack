// The images of the Microsoft Store package (resources/msix, committed: the MSIX maker
// copies that folder into the package) and the Store listing's icon (out/store), made from
// resources/ridestack.png by Electron's own image scaler. Run by Electron, not Node:
//
//   npm run store:images
//
// Run it again when the icon changes. The names are those the maker's manifest uses
// (assets\icon.png, assets\Square44x44Logo.png, assets\Square150x150Logo.png), with the
// qualifiers Windows picks from: scale-200/400 for high-density screens, targetsize-* for the
// taskbar and the app list, altform-unplated so the taskbar shows the icon without a plate.

import { app, nativeImage } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(root, 'resources', 'ridestack.png');
const PACKAGE_DIR = path.join(root, 'resources', 'msix');
const LISTING_DIR = path.join(root, 'out', 'store');

/** The Windows App Certification Kit refuses package images of 200 KB or more. */
const MAX_BYTES = 200 * 1024;

// [file, size, size of the icon inside]: the tile keeps a margin around the icon, as
// Windows' own tiles do; the other images are the icon itself.
const PACKAGE_IMAGES = [
  ['icon.png', 50],
  ['icon.scale-200.png', 100],
  ['icon.scale-400.png', 200],
  ['Square44x44Logo.png', 44],
  ['Square44x44Logo.scale-200.png', 88],
  ['Square44x44Logo.scale-400.png', 176],
  ...[16, 24, 32, 48, 256].flatMap((size) => [
    [`Square44x44Logo.targetsize-${size}.png`, size],
    [`Square44x44Logo.targetsize-${size}_altform-unplated.png`, size],
  ]),
  ['Square150x150Logo.png', 150, 100],
  ['Square150x150Logo.scale-200.png', 300, 200],
];

/** The icon of the Store listing (Partner Center › Store listings › Store logos). */
const LISTING_IMAGES = [['Ridestack-300x300.png', 300]];

function scaled(source, size) {
  return source.resize({ width: size, height: size, quality: 'best' });
}

/** The icon at `inner` pixels, centred on a transparent square of `size`. */
function padded(source, size, inner) {
  const icon = scaled(source, inner).toBitmap();
  const bitmap = Buffer.alloc(size * size * 4);
  const at = Math.floor((size - inner) / 2);
  for (let y = 0; y < inner; y++) {
    icon.copy(bitmap, ((y + at) * size + at) * 4, y * inner * 4, (y + 1) * inner * 4);
  }
  return nativeImage.createFromBitmap(bitmap, { width: size, height: size });
}

function write(dir, images, source) {
  mkdirSync(dir, { recursive: true });
  for (const [file, size, inner] of images) {
    const png = (inner ? padded(source, size, inner) : scaled(source, size)).toPNG();
    if (png.length >= MAX_BYTES) throw new Error(`${file} is ${png.length} bytes: the Store refuses 200 KB or more.`);
    writeFileSync(path.join(dir, file), png);
    console.log(`${path.relative(root, path.join(dir, file))}  ${size}×${size}  ${Math.round(png.length / 1024)} KB`);
  }
}

// Not awaited: Electron fires `ready` only once an ESM entry has finished loading.
app.whenReady().then(
  () => {
    const source = nativeImage.createFromPath(SOURCE);
    const { width, height } = source.getSize();
    if (width < 300 || width !== height) throw new Error(`${SOURCE} must be square and at least 300 px (it is ${width}×${height}).`);
    write(PACKAGE_DIR, PACKAGE_IMAGES, source);
    write(LISTING_DIR, LISTING_IMAGES, source);
    app.exit(0);
  },
).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  app.exit(1);
});

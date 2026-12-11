// Imported first by main.tsx: the settings and layout sizes are read as the window starts, so
// the entries of the former name (busrider.*) must already be under their new keys by then.
import { moveFormerKeys } from './legacyStorage';

try {
  moveFormerKeys(window.localStorage);
} catch {
  // No storage, or full: the defaults apply, as for a first start.
}

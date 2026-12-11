// An environment's own theme (src/shared/environmentTheme.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ENVIRONMENT_ACCENTS,
  checkEnvironmentTheme,
  environmentThemeSummary,
  resolveEnvironmentTheme,
} from '../src/shared/environmentTheme.ts';

const lightApp = { dark: false, systemDark: true, accent: '#0f6cbd' };
const darkApp = { dark: true, systemDark: true, accent: '#0f6cbd' };

describe('checkEnvironmentTheme', () => {
  it('keeps a valid theme, the accent in lower case', () => {
    assert.deepEqual(checkEnvironmentTheme({ mode: 'dark', accent: '#D13438' }), { mode: 'dark', accent: '#d13438' });
    assert.deepEqual(checkEnvironmentTheme({ mode: 'system', accent: 'environment' }), { mode: 'system', accent: 'environment' });
  });

  it('puts anything unknown back to the app’s', () => {
    assert.deepEqual(checkEnvironmentTheme({ mode: 'neon', accent: 'environment' }), { mode: 'app', accent: 'environment' });
    assert.deepEqual(checkEnvironmentTheme({ mode: 'light', accent: 'red' }), { mode: 'light', accent: 'app' });
    assert.deepEqual(checkEnvironmentTheme({ mode: 'light', accent: '#fff' }), { mode: 'light', accent: 'app' });
  });

  it('keeps nothing when it follows the app in everything', () => {
    assert.equal(checkEnvironmentTheme({ mode: 'app', accent: 'app' }), undefined);
    assert.equal(checkEnvironmentTheme({}), undefined);
    assert.equal(checkEnvironmentTheme(null), undefined);
    assert.equal(checkEnvironmentTheme('dark'), undefined);
  });
});

describe('resolveEnvironmentTheme', () => {
  it('gives the mode and the accent asked', () => {
    assert.deepEqual(resolveEnvironmentTheme({ mode: 'dark', accent: 'environment' }, 'red', lightApp), {
      dark: true,
      accent: ENVIRONMENT_ACCENTS.red,
    });
    assert.deepEqual(resolveEnvironmentTheme({ mode: 'light', accent: '#107c41' }, 'red', darkApp), { dark: false, accent: '#107c41' });
  });

  it('follows the app for what is left to it', () => {
    assert.deepEqual(resolveEnvironmentTheme({ mode: 'app', accent: 'environment' }, 'purple', lightApp), {
      dark: false,
      accent: ENVIRONMENT_ACCENTS.purple,
    });
    assert.deepEqual(resolveEnvironmentTheme({ mode: 'dark', accent: 'app' }, 'purple', lightApp), { dark: true, accent: '#0f6cbd' });
  });

  it('follows Windows’ mode for "system", whatever the app shows', () => {
    assert.deepEqual(resolveEnvironmentTheme({ mode: 'system', accent: 'app' }, 'red', lightApp), { dark: true, accent: '#0f6cbd' });
    assert.equal(resolveEnvironmentTheme({ mode: 'system', accent: 'app' }, 'red', darkApp), null);
  });

  it('is null when the tab would look like the app', () => {
    assert.equal(resolveEnvironmentTheme(undefined, 'red', darkApp), null);
    assert.equal(resolveEnvironmentTheme({ mode: 'dark', accent: 'app' }, 'red', darkApp), null);
    assert.equal(resolveEnvironmentTheme({ mode: 'app', accent: '#0F6CBD' }, 'red', darkApp), null);
  });

  it('has an accent for every environment colour', () => {
    for (const hex of Object.values(ENVIRONMENT_ACCENTS)) assert.match(hex, /^#[0-9a-f]{6}$/);
    assert.equal(Object.keys(ENVIRONMENT_ACCENTS).length, 10);
  });
});

describe('environmentThemeSummary', () => {
  it('says what differs from the app', () => {
    assert.equal(environmentThemeSummary(undefined), null);
    assert.equal(environmentThemeSummary({ mode: 'dark', accent: 'environment' }), 'Dark · its colour');
    assert.equal(environmentThemeSummary({ mode: 'light', accent: 'app' }), 'Light theme');
    assert.equal(environmentThemeSummary({ mode: 'app', accent: '#107c41' }), 'App theme · own accent');
  });
});

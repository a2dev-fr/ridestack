// Ridestack's broker icons (src/renderer/assets/brokers, README there): the whole set, each file
// drawn at its size, shapes only, and nothing else in the folder (never a broker's logo).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const DIR = new URL('../src/renderer/assets/brokers/', import.meta.url);
const BROKERS = ['servicebus', 'rabbitmq', 'activemq', 'artemis', 'queuestorage', 'storage', 'sqlserver', 'postgres', 'graphql'];
const SIZES = [16, 20, 24, 32, 48];
const VARIANTS = ['color', 'mono'];
const FILES = BROKERS.flatMap((b) => SIZES.flatMap((s) => VARIANTS.map((v) => `${b}-${s}-${v}.svg`)));
const read = (name) => readFileSync(new URL(name, DIR), 'utf8');

describe('broker icons', () => {
  it('has every broker, size and variant, and no other image', () => {
    const svgs = readdirSync(DIR).filter((f) => f.endsWith('.svg')).sort();
    assert.deepEqual(svgs, [...FILES].sort());
    assert.deepEqual(readdirSync(DIR).filter((f) => !f.endsWith('.svg')), ['README.md']);
  });

  it('draws each file at its size', () => {
    for (const name of FILES) {
      const size = name.split('-')[1];
      const svg = read(name);
      assert.match(svg, new RegExp(`^<svg [^>]*viewBox="0 0 ${size} ${size}"`), name);
      assert.match(svg, new RegExp(` width="${size}" height="${size}"`), name);
    }
  });

  it('holds shapes only: no text, image, style, script or link', () => {
    for (const name of FILES) {
      const svg = read(name);
      for (const [, tag] of svg.matchAll(/<([a-zA-Z]+)/g)) {
        assert.ok(['svg', 'path', 'defs', 'linearGradient', 'stop'].includes(tag), `${name}: <${tag}>`);
      }
      assert.doesNotMatch(svg, /href|\son[a-z]+=|url\((?!#)/i, name);
    }
  });

  it('keeps monochrome files to currentColor and gradient ids to their file', () => {
    for (const name of FILES) {
      const svg = read(name);
      const [broker, size, variant] = name.replace('.svg', '').split('-');
      if (variant === 'mono') {
        assert.doesNotMatch(svg, /#[0-9a-f]{3,8}\b|<linearGradient/i, name);
        assert.match(svg, /fill="currentColor"/, name);
      } else {
        for (const [, id] of svg.matchAll(/\sid="([^"]+)"/g)) {
          assert.ok(id.startsWith(`br-${broker}-${size}-`), `${name}: id ${id}`);
        }
      }
    }
  });
});

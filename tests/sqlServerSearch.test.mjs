// Pure helpers for server-wide SQL search and sidebar filtering (sqlServerSearch.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSelectPreviewSql } from '../src/shared/sqlPaging.ts';
import {
  filterDatabasesByToken,
  matchesDatabaseName,
  matchesSearchHit,
  matchesSqlObject,
  matchObjects,
  objectKindIndex,
  objectKindKey,
  objectSearchHits,
  parseFilterTokens,
  pickSearchTermForDatabase,
  rankDatabasesForScan,
  rankSearchHits,
  searchHitKey,
  lowerNames,
} from '../src/renderer/components/sql/sqlServerSearch.ts';

describe('sqlServerSearch helpers', () => {
  it('tokenizes filter text and matches database names', () => {
    assert.deepEqual(parseFilterTokens('  Argos  elem '), ['argos', 'elem']);
    assert.equal(matchesDatabaseName('argos-dev-sqldb', ['argos', 'dev']), true);
    assert.equal(matchesDatabaseName('argos-dev-sqldb', ['argos', 'prod']), false);
  });

  it('matches objects by single or multi-token including database name qualifier', () => {
    const obj = { schema: 'dbo', name: 'Elements' };
    assert.equal(matchesSqlObject('argos-dev-sqldb', obj, ['elem']), true);
    assert.equal(matchesSqlObject('argos-dev-sqldb', obj, ['argos', 'elem']), true);
    // Database name alone should not match unrelated tables inside that database.
    assert.equal(matchesSqlObject('argos-dev-sqldb', { schema: 'dbo', name: 'Users' }, ['argos']), false);
    assert.equal(matchesSqlObject('argos-dev-sqldb', obj, ['dbo.elem']), true);
  });

  it('orders databases for scanning: current, open, name-matching, then remaining', () => {
    const dbs = [
      { name: 'zebra-db' },
      { name: 'argos-dev-sqldb' },
      { name: 'offline-db', state: 'OFFLINE' },
      { name: 'master', system: true },
      { name: 'clients-db' },
      { name: 'home-db', current: true },
    ];
    const open = new Set(['db:clients-db']);
    const ranked = rankDatabasesForScan(dbs, open, ['argos']);
    assert.deepEqual(
      ranked.map((d) => d.name),
      ['home-db', 'clients-db', 'argos-dev-sqldb', 'zebra-db'],
    );
  });

  it('supports exact and partial db: token filtering', () => {
    const dbs = [{ name: 'argos-dev-sqldb' }, { name: 'argos-rec-sqldb' }, { name: 'shop' }, { name: 'shop_old' }];
    assert.deepEqual(
      filterDatabasesByToken(dbs, 'shop').map((d) => d.name),
      ['shop'],
    );
    assert.deepEqual(
      filterDatabasesByToken(dbs, 'argos').map((d) => d.name),
      ['argos-dev-sqldb', 'argos-rec-sqldb'],
    );
  });

  it('picks the most selective search term per database and filters hits', () => {
    assert.equal(pickSearchTermForDatabase('argos-dev-sqldb', ['argos', 'elem']), 'elem');
    assert.equal(pickSearchTermForDatabase('clients-db', ['argos', 'elem']), 'argos');
    assert.equal(
      matchesSearchHit(
        { database: 'argos-dev-sqldb', kind: 'table', schema: 'dbo', name: 'ElementTypes' },
        { terms: ['argos', 'elem'], kinds: new Set(['table']) },
      ),
      true,
    );
    assert.equal(
      matchesSearchHit(
        { database: 'clients-db', kind: 'table', schema: 'dbo', name: 'ElementTypes' },
        { terms: ['argos', 'elem'], kinds: new Set() },
      ),
      false,
    );
  });

  it('ranks exact, prefix, and current-database hits first and deduplicates keys', () => {
    const hits = [
      { database: 'other', kind: 'table', schema: 'dbo', name: 'MyElements' },
      { database: 'current', kind: 'table', schema: 'dbo', name: 'Elements' },
      { database: 'other', kind: 'table', schema: 'dbo', name: 'elem' },
    ];
    const ranked = rankSearchHits(hits, ['elem'], 'current');
    assert.deepEqual(
      ranked.map((h) => `${h.database}:${h.name}`),
      ['other:elem', 'current:Elements', 'other:MyElements'],
    );
    assert.equal(searchHitKey(hits[0]), searchHitKey({ ...hits[0] }));
  });

  it('builds dialect-specific SELECT preview SQL', () => {
    assert.equal(buildSelectPreviewSql('sqlserver', 'dbo', 'Elements'), 'SELECT TOP (100) *\nFROM [dbo].[Elements];');
    assert.equal(buildSelectPreviewSql('postgres', 'public', 'elements'), 'SELECT *\nFROM "public"."elements"\nLIMIT 100;');
  });
});

// A deterministic spread of names: mixed case, accents, a schema other than dbo, every kind.
function sampleObjects(count) {
  const kinds = ['table', 'view', 'procedure', 'function'];
  const words = ['Order', 'Customer', 'élément', 'Line', 'ARGOS', 'tmp', 'Élan', 'Audit', 'x'];
  const schemas = ['dbo', 'Sales', 'public', 'ΑΣ'];
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({
      kind: kinds[i % kinds.length],
      schema: schemas[(i * 7) % schemas.length],
      name: `${words[(i * 3) % words.length]}${words[(i * 5 + 1) % words.length]}${i % 11}`,
    });
  }
  return out;
}

describe('sqlServerSearch: work done once per list', () => {
  const objects = sampleObjects(400);
  const queries = [['order'], ['argos'], ['sales.cust'], ['éLAN'], ['order', 'argos'], ['shop', 'line'], ['shop', 'zzz'], ['ας'], ['x1']];

  it('lowercases each schema.name once and keeps it with the list', () => {
    const names = lowerNames(objects);
    assert.deepEqual(names, objects.map((o) => `${o.schema}.${o.name}`.toLowerCase()));
    assert.equal(lowerNames(objects), names);
  });

  it('matchObjects gives what matchesSqlObject keeps, by kind and in the list order', () => {
    for (const tokens of queries) {
      for (const db of ['shop', 'Argos-DEV', '']) {
        const expected = objects.filter((o) => matchesSqlObject(db, o, tokens));
        const got = matchObjects(db, objects, tokens);
        assert.deepEqual(got.all, expected, `${db} / ${tokens.join(' ')}`);
        for (const kind of ['table', 'view', 'procedure', 'function']) {
          assert.deepEqual(got.of(kind), expected.filter((o) => o.kind === kind));
        }
        assert.equal(got.of('trigger').length, 0);
        for (const o of objects) assert.equal(got.has(o), expected.includes(o));
      }
    }
  });

  it('matchObjects reuses its answer for the same list and tokens, and works again for others', () => {
    const first = matchObjects('shop', objects, ['order']);
    assert.equal(matchObjects('shop', objects, ['order']), first);
    assert.notEqual(matchObjects('shop', objects, ['order', 'line']), first);
    assert.notEqual(matchObjects('other', objects, ['order', 'line']), first);
    assert.equal(matchObjects('shop', [...objects], ['order']).all.length, first.all.length);
  });

  it('objectSearchHits gives what matchesSearchHit keeps of the loaded objects', () => {
    const variants = [
      { terms: ['order'], kinds: new Set() },
      { terms: ['order', 'argos'], kinds: new Set(['table', 'view']) },
      { terms: ['line'], kinds: new Set(['function']), schema: 'SALES' },
      { terms: ['élan', 'shop'], kinds: new Set(), database: 'sho' },
      { terms: ['order'], kinds: new Set(), database: 'shop' },
      { terms: ['order'], kinds: new Set(), database: 'other' },
      { terms: [], kinds: new Set() },
    ];
    for (const query of variants) {
      for (const exact of [false, true]) {
        const expected =
          query.terms.length === 0
            ? []
            : objects
                .map((o) => ({ database: 'Shop', kind: o.kind, schema: o.schema, name: o.name }))
                .filter((h) => matchesSearchHit(h, query, exact));
        assert.deepEqual(objectSearchHits('Shop', objects, query, exact), expected, JSON.stringify([query.terms, exact]));
      }
    }
    const query = { terms: ['order'], kinds: new Set() };
    assert.equal(objectSearchHits('Shop', objects, query), objectSearchHits('Shop', objects, query));
  });

  it('objectKindIndex finds a kind by schema and name, the first object of a name winning', () => {
    const index = objectKindIndex([
      { kind: 'table', schema: 'public', name: 'orders' },
      { kind: 'function', schema: 'public', name: 'orders' },
      { kind: 'view', schema: 'sales', name: 'orders' },
    ]);
    assert.equal(index.get(objectKindKey('public', 'orders')), 'table');
    assert.equal(index.get(objectKindKey('sales', 'orders')), 'view');
    assert.equal(index.get(objectKindKey('sales', 'nothing')), undefined);
  });

  it('rankSearchHits keeps the order the comparator with localeCompare gave', () => {
    const reference = (hits, terms, currentDb) => {
      const primary = terms[0] ?? '';
      const score = (h) => {
        const target = (h.column ?? h.name).toLowerCase();
        const matchRank = primary && target === primary ? 0 : primary && target.startsWith(primary) ? 1 : 2;
        const dbRank = currentDb && h.database === currentDb ? 0 : 1;
        return [matchRank, dbRank, target.length];
      };
      return [...hits].sort((a, b) => {
        const sa = score(a);
        const sb = score(b);
        return (
          sa[0] - sb[0] || sa[1] - sb[1] || sa[2] - sb[2] ||
          a.database.localeCompare(b.database) || a.schema.localeCompare(b.schema) ||
          a.name.localeCompare(b.name) || (a.column ?? '').localeCompare(b.column ?? '')
        );
      });
    };
    const hits = sampleObjects(300).flatMap((o, i) => [
      { database: ['Shop', 'argos', 'Éa', 'current'][i % 4], kind: o.kind, schema: o.schema, name: o.name },
      ...(i % 5 === 0 ? [{ database: 'Shop', kind: 'column', schema: o.schema, name: o.name, column: ['Id', 'order', 'élan', 'Order_ID'][i % 4] }] : []),
    ]);
    for (const [terms, current] of [[['order'], 'current'], [['élan'], undefined], [[], 'Shop'], [['id', 'x'], 'argos']]) {
      assert.deepEqual(rankSearchHits(hits, terms, current), reference(hits, terms, current));
    }
  });
});

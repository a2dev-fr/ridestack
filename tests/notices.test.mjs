// The third-party notices (scripts/notices.mjs): which package a bundled source comes from,
// what its package.json says, and what stands for a missing licence file.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { homeOf, licenceOf, missingLicenceText, noticesText, packageDirOf } from '../scripts/notices.mjs';

describe('notices', () => {
  it('finds the package of a source, the innermost when nested', () => {
    assert.equal(packageDirOf('../../node_modules/react/cjs/react.production.js'), 'node_modules/react');
    assert.equal(packageDirOf('../../../../node_modules/@azure/core-amqp/dist/esm/index.js'), 'node_modules/@azure/core-amqp');
    assert.equal(
      packageDirOf('../../node_modules/electron-squirrel-startup/node_modules/debug/src/debug.js'),
      'node_modules/electron-squirrel-startup/node_modules/debug',
    );
    assert.equal(packageDirOf('..\\..\\node_modules\\@scope\\pkg\\index.js'), 'node_modules/@scope/pkg');
  });

  it('leaves out Ridestack’s own code', () => {
    assert.equal(packageDirOf('../../src/main/index.ts'), null);
    assert.equal(packageDirOf('../../node_modules'), null);
  });

  it('reads the licence in its old and new forms', () => {
    assert.equal(licenceOf({ license: 'MIT' }), 'MIT');
    assert.equal(licenceOf({ license: { type: 'ISC' } }), 'ISC');
    assert.equal(licenceOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }), '(MIT OR Apache-2.0)');
    assert.equal(licenceOf({}), 'Unknown');
  });

  it('turns a repository into a web address', () => {
    assert.equal(homeOf({ repository: { url: 'git+https://github.com/Azure/azure-sdk-for-js.git' } }), 'https://github.com/Azure/azure-sdk-for-js');
    assert.equal(homeOf({ repository: 'github:facebook/react' }), 'https://github.com/facebook/react');
    assert.equal(homeOf({ repository: 'facebook/react' }), 'https://github.com/facebook/react');
    assert.equal(homeOf({ homepage: 'https://zod.dev' }), 'https://zod.dev');
  });

  it('gives the usual text of a licence whose file is missing', () => {
    const mit = missingLicenceText({ name: '@fluentui/react-icons', licence: 'MIT', author: '' });
    assert.match(mit, /names the MIT license/);
    assert.match(mit, /Copyright \(c\) the authors of @fluentui\/react-icons/);
    assert.match(mit, /THE SOFTWARE IS PROVIDED "AS IS"/);
    assert.match(missingLicenceText({ name: 'x', licence: 'ISC', author: 'Jane Doe' }), /Copyright \(c\) Jane Doe/);
    assert.equal(
      missingLicenceText({ name: 'x', licence: 'MPL-2.0', author: 'Jane Doe' }),
      'The package ships no license file: its package.json names the MPL-2.0 license, by Jane Doe.',
    );
  });

  it('writes one part per package, licence text under its name', () => {
    const text = noticesText('1.2.3', [
      { name: 'a', version: '1.0.0', licence: 'MIT', home: 'https://a.dev', author: '', texts: [{ name: 'LICENSE', text: 'A licence' }] },
      { name: 'b', version: '2.0.0', licence: 'Apache-2.0', home: '', author: '', texts: [{ name: 'LICENSE', text: 'B' }, { name: 'NOTICE', text: 'B notice' }] },
    ]);
    assert.match(text, /^Ridestack 1\.2\.3: third-party notices/);
    assert.equal(text.match(/^={80}$/gm)?.length, 2);
    assert.match(text, /a 1\.0\.0\nMIT · https:\/\/a\.dev\n-{80}\nA licence/);
    assert.match(text, /b 2\.0\.0\nApache-2\.0\n-{80}\nLICENSE\n\nB\n\n-{80}\n\nNOTICE\n\nB notice/);
  });
});

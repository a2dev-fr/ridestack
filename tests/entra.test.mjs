import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aadstsCode,
  cleanTenant,
  entraCause,
  needsSignIn,
  normalizeScope,
  parseNamespaceAddress,
  tenantAuthority,
} from '../src/shared/entra.ts';

describe('parseNamespaceAddress', () => {
  it('reads a namespace host, with or without a scheme, a port or a path', () => {
    for (const text of [
      'contoso-prod.servicebus.windows.net',
      'Contoso-Prod.ServiceBus.Windows.Net',
      'sb://contoso-prod.servicebus.windows.net/',
      'https://contoso-prod.servicebus.windows.net:443/',
      'amqps://contoso-prod.servicebus.windows.net',
      '  contoso-prod.servicebus.windows.net/  ',
    ]) {
      assert.deepEqual(parseNamespaceAddress(text), { fqdn: 'contoso-prod.servicebus.windows.net', name: 'contoso-prod' }, text);
    }
  });

  it('reads a name alone only when asked', () => {
    assert.equal(parseNamespaceAddress('contoso-prod'), null);
    assert.deepEqual(parseNamespaceAddress('contoso-prod', { bareName: true }), {
      fqdn: 'contoso-prod.servicebus.windows.net',
      name: 'contoso-prod',
    });
  });

  it('reads the namespace, its resource ID and its directory from an Azure portal address', () => {
    const url =
      'https://portal.azure.com/#@contoso.onmicrosoft.com/resource/subscriptions/0b1f6471-1bf0-4dda-aec3-111122223333/resourceGroups/rg-messaging-prod/providers/Microsoft.ServiceBus/namespaces/contoso-prod/overview';
    assert.deepEqual(parseNamespaceAddress(url), {
      fqdn: 'contoso-prod.servicebus.windows.net',
      name: 'contoso-prod',
      resourceId:
        '/subscriptions/0b1f6471-1bf0-4dda-aec3-111122223333/resourceGroups/rg-messaging-prod/providers/Microsoft.ServiceBus/namespaces/contoso-prod',
      tenant: 'contoso.onmicrosoft.com',
    });
  });

  it('refuses what is not a namespace of the public cloud', () => {
    for (const text of [
      '',
      'ord',
      'Endpoint=sb://contoso.servicebus.windows.net/;SharedAccessKeyName=x;SharedAccessKey=y',
      'contoso.servicebus.chinacloudapi.cn',
      'localhost:5672',
      'http://rabbit.example.com:15672',
      'ab.servicebus.windows.net', // too short
      '-contoso.servicebus.windows.net',
      'contoso-.servicebus.windows.net',
      'evil.com/contoso.servicebus.windows.net',
      'https://portal.azure.com/#home',
      'contoso prod.servicebus.windows.net',
    ]) {
      assert.equal(parseNamespaceAddress(text, { bareName: true }), null, text);
    }
  });
});

describe('cleanTenant', () => {
  it('accepts a directory ID or a domain, lower-cased', () => {
    assert.equal(cleanTenant(' 72F988BF-86F1-41AF-91AB-2D7CD011DB47 '), '72f988bf-86f1-41af-91ab-2d7cd011db47');
    assert.equal(cleanTenant('Contoso.onmicrosoft.com'), 'contoso.onmicrosoft.com');
    assert.equal(cleanTenant('fabrikam.com'), 'fabrikam.com');
  });

  it('refuses anything else', () => {
    for (const text of ['', 'contoso', 'https://contoso.com', 'contoso.com/x', 'a b.com', '../common']) {
      assert.equal(cleanTenant(text), null, text);
    }
  });

  it('makes an authority of the directory', () => {
    assert.equal(tenantAuthority('contoso.onmicrosoft.com'), 'https://login.microsoftonline.com/contoso.onmicrosoft.com');
  });
});

describe('normalizeScope', () => {
  it('drops the double slash the Service Bus SDK asks with', () => {
    assert.equal(normalizeScope('https://servicebus.azure.net//.default'), 'https://servicebus.azure.net/.default');
    assert.equal(normalizeScope('https://servicebus.azure.net/.default'), 'https://servicebus.azure.net/.default');
  });
});

describe('entraCause', () => {
  it('finds the AADSTS code', () => {
    assert.equal(aadstsCode('AADSTS50076: Due to a configuration change made by your administrator…'), 50076);
    assert.equal(aadstsCode('invalid_grant: no code here'), null);
  });

  it('says why and what to do', () => {
    assert.deepEqual(entraCause('AADSTS50076: MFA', 'Contoso'), { lead: 'Contoso asks you to confirm with MFA again.', advice: 'signIn' });
    assert.equal(entraCause('AADSTS53003: blocked')?.advice, 'admin');
    assert.equal(entraCause('AADSTS65001: consent')?.advice, 'signIn');
    assert.equal(entraCause('AADSTS65004: declined')?.advice, 'admin');
    assert.equal(entraCause('AADSTS90094: admin consent')?.advice, 'admin');
    assert.equal(entraCause('AADSTS50020: user from another tenant')?.advice, 'otherAccount');
    assert.equal(entraCause('AADSTS700082: refresh token expired')?.advice, 'signIn');
    assert.equal(entraCause('AADSTS99999: unknown'), null);
    assert.equal(entraCause('no code'), null);
  });
});

describe('needsSignIn', () => {
  it('reads the cause main throws', () => {
    assert.equal(needsSignIn({ causes: [{ name: 'Error' }, { name: 'EntraSignInNeeded' }] }), true);
    assert.equal(needsSignIn({ causes: [{ name: 'ServiceBusError' }] }), false);
    assert.equal(needsSignIn(null), false);
  });
});

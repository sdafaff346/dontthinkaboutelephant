// v2.7.6: the secrets line names people as written, and a remark in brackets does not
// turn the one who knows into someone who "does not know it".
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    const T = h.get('({ getMemory, secretsText })');
    const m = T.getMemory(true);
    m.ledger.entries.push({ id: 's1', cat: 'fact', key: 'Soup recipe', value: 'There is pear in it', importance: 5, status: 'open', knownBy: ['Miru'] });
    m.ledger.scene.present = "Miru (wearing a straw hat), 하나 소라";
    const sec = T.secretsText(m);
    assert.ok(sec.includes('known only by Miru; 하나 소라 does not know it'), sec);
    assert.ok(!/wearinga|하나소라/.test(sec), sec);
    console.log('secrets-names ok');
})().catch((e) => { console.error(e); process.exit(1); });

// v2.7.6: the secrets line names people as written, and a disguise note in brackets does not
// turn the one who knows into someone who "does not know it".
'use strict';
const assert = require('assert');
const { load } = require('./harness');

(async () => {
    const h = load();
    const T = h.get('({ getMemory, secretsText })');
    const m = T.getMemory(true);
    m.ledger.entries.push({ id: 's1', cat: 'fact', key: 'True identity', value: 'He is Matt Hagen', importance: 5, status: 'open', knownBy: ['Clayface'] });
    m.ledger.scene.present = "Clayface (disguised as 'Leo'), 멜리아 포르투나";
    const sec = T.secretsText(m);
    assert.ok(sec.includes('known only by Clayface; 멜리아 포르투나 does not know it'), sec);
    assert.ok(!/disguisedas|멜리아포르투나/.test(sec), sec);
    console.log('secrets-names ok');
})().catch((e) => { console.error(e); process.exit(1); });

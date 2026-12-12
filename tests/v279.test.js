// v2.7.9: 요약할 본문 범위(포함/제외 태그), 계속 보관하는 백업, 스크립트용 변경 알림.
'use strict';
const assert = require('assert');
const { load, makeChat } = require('./harness');

const msg = (mes, extra = {}) => ({ is_user: false, name: 'Rin', mes, is_system: false, extra });

(async () => {
    // ---------------------------------------------------------------- body rules
    {
        const h = load({ chat: makeChat(6) });
        const T = h.get('({ getSettings, messageLine, stripMessage, parseTagList, summaryBodyRules, applySummaryBody, summaryBodyEmpty, planBatches })');
        const s = T.getSettings();
        const line = (m, thoughts = true) => T.messageLine(m, 3, { thoughts });
        const story = '<options>1. 도망간다\n2. 싸운다</options>\n<content>린이 문을 열었다.</content>\n<note>작가 메모</note>';

        // defaults: empty, nothing changes
        assert.strictEqual(s.summaryOnlyTags, '');
        assert.strictEqual(s.summarySkipTags, '');
        assert.strictEqual(T.summaryBodyRules(), null);
        assert.strictEqual(line(msg(story)), line(msg(story), false));

        // tag list parsing: <>, /, commas, CJK, case, junk dropped, no regex meaning
        assert.strictEqual(T.parseTagList('<content>, 正文 ，Note </x>').join('|'), 'content|正文|note|x');
        assert.strictEqual(T.parseTagList('.*, a+b, (x), <>').join('|'), '');

        // only
        s.summaryOnlyTags = 'content';
        assert.strictEqual(line(msg(story)), '[#3] Rin: 린이 문을 열었다.');
        // recall / injection path unchanged
        assert.strictEqual(line(msg(story), false), `[#3] Rin: ${T.stripMessage(story)}`);
        // tag missing in this message: whole message
        assert.strictEqual(line(msg('그냥 본문')), '[#3] Rin: 그냥 본문');
        // case ignored, attributes, several blocks, unclosed runs to the end
        assert.strictEqual(line(msg('<CONTENT class="a">하나</CONTENT>사이<content>둘')), '[#3] Rin: 하나\n둘');
        // <content> must not match <contents>
        assert.strictEqual(line(msg('<contents>x</contents>')), '[#3] Rin: x');

        // skip
        s.summaryOnlyTags = '';
        s.summarySkipTags = 'options, note';
        assert.strictEqual(line(msg(story)), '[#3] Rin: 린이 문을 열었다.');
        // unclosed skip tag: cut to the end
        assert.strictEqual(line(msg('본문\n<note>끝까지 메모')), '[#3] Rin: 본문');

        // both: skip inside the kept part
        s.summaryOnlyTags = 'content';
        s.summarySkipTags = 'note';
        assert.strictEqual(line(msg('<content>린이 왔다.<note>메모</note></content>')), '[#3] Rin: 린이 왔다.');

        // a message that is all left-out parts is skipped by the batch planner
        s.summaryOnlyTags = '';
        s.summarySkipTags = 'options';
        const empty = msg('<options>1. 예\n2. 아니오</options>');
        assert.strictEqual(T.summaryBodyEmpty(empty), true);
        assert.strictEqual(T.summaryBodyEmpty(msg('본문')), false);
        h.context.chat.splice(0, h.context.chat.length, msg('하나'), empty, msg('셋'));
        const batches = T.planBatches(0, 2);
        assert.strictEqual(batches.length, 1);
        assert.strictEqual(batches[0].lines.join('|'), '[#0] Rin: 하나|[#2] Rin: 셋');
        assert.strictEqual(batches[0].from, 0);
        assert.strictEqual(batches[0].to, 2);
        // rules off: the old behaviour (the option list is summarized as text)
        s.summarySkipTags = '';
        assert.strictEqual(T.summaryBodyEmpty(empty), false);
        assert.strictEqual(T.planBatches(0, 2)[0].lines.length, 3);

        // with the reasoning note on, body rules apply to the story part only
        s.summaryThoughts = true;
        s.summaryOnlyTags = 'content';
        const withThought = line(msg('<thinking>날짜: 3월</thinking><options>x</options><content>본문</content>'));
        assert.ok(withThought.startsWith('[#3] Rin: 본문\n(reasoning note'), withThought);
        assert.ok(withThought.includes('날짜: 3월'));
        s.summaryThoughts = false;
    }

    // ---------------------------------------------------------------- kept backups
    {
        const h = load({ chat: makeChat(6) });
        const db = new Map();
        h.sandbox.SillyTavern.libs.localforage = { getItem: async k => db.get(k) ?? null, setItem: async (k, v) => { db.set(k, structuredClone(v)); } };
        const T = h.get('({ getSettings, getMemory, saveBackup, setBackupKeep, backupKey, BACKUP_KEEP_MAX })');
        const s = T.getSettings();
        s.backupKeep = 2;
        T.getMemory(true);
        const list = () => db.get(T.backupKey()) || [];

        assert.strictEqual(await T.saveBackup('전체 압축 전', { keep: true }), 'kept');
        for (let i = 0; i < 4; i++) assert.strictEqual(await T.saveBackup('자동 백업'), true);
        // two normal backups (backupKeep) + the kept one survives the automatic ones
        assert.strictEqual(list().length, 3);
        assert.strictEqual(list().filter(b => b.keep).map(b => b.label).join(), '전체 압축 전');
        // long names are cut, empty names fall back
        await T.saveBackup('가'.repeat(60));
        assert.strictEqual(list().at(-1).label.length, 40);
        await T.saveBackup('   ');
        assert.strictEqual(list().at(-1).label, '수동 백업');

        // keep limit
        assert.strictEqual(T.BACKUP_KEEP_MAX, 5);
        for (let i = 0; i < 6; i++) await T.saveBackup(`k${i}`, { keep: true });
        assert.strictEqual(list().filter(b => b.keep).length, 5);
        const loose = list().find(b => !b.keep);
        assert.strictEqual(await T.setBackupKeep(loose.at, true), 'full');
        // un-keep: back to normal rotation
        const firstKept = list().find(b => b.keep);
        assert.strictEqual(await T.setBackupKeep(firstKept.at, false), true);
        assert.strictEqual(list().filter(b => b.keep).length, 4);
        assert.ok(list().filter(b => !b.keep).length <= 2);
        assert.strictEqual(await T.setBackupKeep(12345, true), false);
    }

    // ---------------------------------------------------------------- events
    {
        const h = load({ chat: makeChat(6) });
        const sent = [];
        h.context.eventSource.emit = async (name, detail) => { sent.push([name, detail]); };
        const T = h.get('({ persistChat, emitElephantEvent, ELEPHANT_EVENTS, exposeReadApi })');
        await T.persistChat();
        await T.persistChat();
        await T.persistChat();
        await new Promise(r => setTimeout(r, 500));
        assert.strictEqual(sent.length, 1, 'one notice per burst of saves');
        assert.strictEqual(sent[0][0], 'elephant:memoryChanged');
        assert.strictEqual(sent[0][1].chatId, 'c');
        assert.match(sent[0][1].version, /^\d+\.\d+\.\d+$/);
        // a listener that throws never breaks the extension
        h.context.eventSource.emit = async () => { throw new Error('bad listener'); };
        T.emitElephantEvent(T.ELEPHANT_EVENTS.compressed, { upTo: 3 });
        h.context.eventSource.emit = () => { throw new Error('sync throw'); };
        T.emitElephantEvent(T.ELEPHANT_EVENTS.compressed, { upTo: 3 });
        await new Promise(r => setTimeout(r, 10));
        const api = T.exposeReadApi();
        assert.strictEqual(api.events.compressed, 'elephant:compressed');
        assert.strictEqual(api.events.memoryChanged, 'elephant:memoryChanged');
    }

    console.log('v279 ok');
})().catch(err => { console.error(err); process.exit(1); });

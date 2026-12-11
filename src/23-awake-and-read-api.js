// ---------------------------------------------------------------- keep the screen on (v2.6.5)
// A phone turns its screen off during a long compress and the browser then pauses the page, so
// the job stalls until the user comes back. While a job shows progress, ask the browser to keep
// the screen on, and let go as soon as it ends. Browsers without the Wake Lock API are skipped.
let awakeLock = null;
let awakeAsking = false;

async function keepAwake(on) {
    const wl = globalThis.navigator?.wakeLock;
    if (!on || !getSettings().keepAwake) {
        const lock = awakeLock;
        awakeLock = null;
        if (lock) { try { await lock.release(); } catch { /* already released */ } }
        return false;
    }
    if (!wl || typeof wl.request !== 'function' || awakeLock || awakeAsking) return !!awakeLock;
    if (globalThis.document?.visibilityState && document.visibilityState !== 'visible') return false;
    awakeAsking = true;
    try {
        const lock = await wl.request('screen');
        // The job may have ended while the browser answered.
        if (!activity.progress) { try { await lock.release(); } catch { /* ignore */ } return false; }
        awakeLock = lock;
        lock.addEventListener?.('release', () => { if (awakeLock === lock) awakeLock = null; });
        return true;
    } catch (err) {
        console.warn(LOG_PREFIX, 'screen wake lock refused', err);
        return false;
    } finally {
        awakeAsking = false;
    }
}

// The browser drops the lock when the tab is hidden; take it again on return if a job still runs.
function watchAwake() {
    if (typeof document?.addEventListener !== 'function') return;
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && activity.progress) keepAwake(true);
    });
}

// ---------------------------------------------------------------- read-only access (v2.6.5)
// Other scripts (JS-Slash-Runner, Tavern Helper, other extensions) can read the memory of the
// open chat. Everything handed out is a copy, so nothing outside can change the memory.
const READ_API_NAME = 'Elephant';

function readApiMemory() {
    const memory = getMemory(false);
    if (!memory) return null;
    const { history, ...rest } = memory;
    return structuredClone(rest);
}

function exposeReadApi() {
    const api = Object.freeze({
        version: EXT_VERSION,
        // The whole memory of the open chat (no undo history), or null when there is none.
        getMemory: () => readApiMemory(),
        // The fact sheet: [{ cat, key, value, status, knownBy, ... }].
        getLedger: () => readApiMemory()?.ledger?.entries ?? [],
        // "지금까지의 이야기".
        getSaga: () => getMemory(false)?.saga?.text ?? '',
        // What goes to the AI now: core memory, current-state reminder, last recall.
        getPromptText: () => ({ main: macroTexts.main || '', anchor: macroTexts.anchor || '', recall: macroTexts.recall || '' }),
        // A compress or other job is running.
        isBusy: () => !!activity.progress,
        // v2.7.9: names of the notices sent through SillyTavern's eventSource.
        events: ELEPHANT_EVENTS,
    });
    try {
        Object.defineProperty(globalThis, READ_API_NAME, { value: api, configurable: true, enumerable: false, writable: false });
    } catch (err) {
        console.warn(LOG_PREFIX, 'read api not exposed', err);
    }
    return api;
}

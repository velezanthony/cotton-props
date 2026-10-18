import * as assert from 'assert';
import * as vscode from 'vscode';

// Auto-rename and tag completion land their edits asynchronously, after the
// edit that triggered them. A fixed sleep is either too short under load (a
// flaky failure) or too long on a quiet machine (wasted time), so tests wait
// on the document itself instead.

const POLL_MS = 25;
const DEFAULT_TIMEOUT_MS = 5000;

function sleep(ms: number): Promise<void> {
    return new Promise<void>(resolve => setTimeout(resolve, ms));
}

/**
 * Resolves once `document` has gone `quietMs` without a content change, or when
 * `timeoutMs` runs out (so a document that never stops changing still ends the
 * wait and lets the caller's assertion report what it holds).
 *
 * This is the signal for "nothing should change" expectations. Absence cannot be
 * polled for, and the extension's own `whenSettled` is not reachable from here:
 * the tests load `out/core/...` while the extension runs from the bundled
 * `dist/extension.js`, which is a different module instance with its own queue.
 * The document's change events are the only shared, observable trace of the
 * extension's work. The sync is queued on promises, not a timer, so a pending
 * edit lands within a few milliseconds of the trigger and `quietMs` leaves a
 * wide margin for a loaded machine.
 */
export async function waitForQuiet(
    document: vscode.TextDocument,
    quietMs = 300,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
    let lastChange = Date.now();
    const subscription = vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document === document && e.contentChanges.length > 0) { lastChange = Date.now(); }
    });
    try {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && Date.now() - lastChange < quietMs) {
            await sleep(POLL_MS);
        }
    } finally {
        subscription.dispose();
    }
}

/**
 * Waits until the document satisfies `condition` and then stays that way for a
 * short quiet window, so a second, unwanted edit right behind the expected one
 * is still caught. Returns whether the condition held when the wait ended.
 */
async function waitForCondition(
    document: vscode.TextDocument,
    condition: (text: string) => boolean,
    timeoutMs: number,
): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (condition(document.getText())) {
            await waitForQuiet(document, 100, Math.max(0, deadline - Date.now()));
            if (condition(document.getText())) { return true; }
        } else {
            await sleep(POLL_MS);
        }
    }
    return condition(document.getText());
}

/**
 * Positive expectation: waits for the document text to become `expected`, then
 * asserts it with `message`. On timeout the assertion reports the actual text.
 */
export async function waitForText(
    document: vscode.TextDocument,
    expected: string,
    message?: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
    await waitForCondition(document, text => text === expected, timeoutMs);
    assert.strictEqual(document.getText(), expected, message);
}

/**
 * Positive expectation for a partial match: waits for the text to contain
 * `fragment`, then asserts it with `message`.
 */
export async function waitForIncludes(
    document: vscode.TextDocument,
    fragment: string,
    message: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
    await waitForCondition(document, text => text.includes(fragment), timeoutMs);
    assert.ok(document.getText().includes(fragment), message);
}

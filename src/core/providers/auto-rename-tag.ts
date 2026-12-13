import * as vscode from 'vscode';
import { isSupportedLanguage } from '../constants';
import {
    mapEdits, mapMemory, planRename, PlannedEdit, RenameMemory, TextChange,
} from '../auto-rename-plan';
import { TagToken } from '../tag-scanner';

// Auto-rename keeps the two halves of a Cotton pair in step while one of them is
// renamed. It cannot be stateless: whether the edited tag HAD a clear partner is
// a fact about the document before the keystroke, and the text after it can no
// longer say (the keystroke may be what broke the pair). So each document keeps
// a snapshot of its last known text, and every change is planned against that
// snapshot by the pure `planRename`. This file only wires VS Code to it.

/** An edit we asked VS Code to make, so its change event is not taken for the
 *  user's. */
interface Job {
    edits: PlannedEdit[];
    running: boolean;
    expectedVersion: number;
    /** Set by an undo or redo: whatever is left of this sync must not land. */
    cancelled: boolean;
}

interface Snapshot {
    text: string;
    tokens: TagToken[] | undefined;
    memory: RenameMemory | undefined;
    jobs: Job[];
    /** Our edits go through one at a time, in the order they were planned. */
    queue: Promise<void>;
}

const MAX_ATTEMPTS = 3;

const snapshots = new Map<string, Snapshot>();

function take(document: vscode.TextDocument): void {
    if (!isSupportedLanguage(document.languageId)) { return; }
    snapshots.set(document.uri.toString(), {
        text: document.getText(), tokens: undefined, memory: undefined, jobs: [], queue: Promise.resolve(),
    });
}

export function createAutoRenameTag(): vscode.Disposable[] {
    // Documents already open when the extension activates never fire `open`.
    for (const document of vscode.workspace.textDocuments) { take(document); }

    const onOpen = vscode.workspace.onDidOpenTextDocument(take);
    const onClose = vscode.workspace.onDidCloseTextDocument((d) => { snapshots.delete(d.uri.toString()); });
    const onChange = vscode.workspace.onDidChangeTextDocument(handleChange);
    const cleanup = new vscode.Disposable(() => { snapshots.clear(); });

    return [onOpen, onClose, onChange, cleanup];
}

function sameEdits(edits: readonly PlannedEdit[], changes: readonly TextChange[]): boolean {
    if (edits.length !== changes.length) { return false; }
    const key = (o: number, l: number, t: string) => `${o}:${l}:${t}`;
    const wanted = new Set(edits.map((e) => key(e.offset, e.length, e.text)));
    return changes.every((c) => wanted.has(key(c.rangeOffset, c.rangeLength, c.text)));
}

function handleChange(e: vscode.TextDocumentChangeEvent): void {
    if (e.contentChanges.length === 0) { return; }
    const document = e.document;
    const key = document.uri.toString();
    const snap = snapshots.get(key);
    if (!snap) {
        // A document that became supported after it was opened (language mode
        // switched): there is no earlier state to plan against, only to start from.
        take(document);
        return;
    }

    const changes: TextChange[] = e.contentChanges.map((c) => ({
        rangeOffset: c.rangeOffset, rangeLength: c.rangeLength, text: c.text,
    }));
    const prev = { text: snap.text, tokens: snap.tokens };
    snap.text = document.getText();
    snap.tokens = undefined;

    const own = snap.jobs.find((j) => j.running && j.expectedVersion === document.version
        && sameEdits(j.edits, changes));
    // Whatever was waiting to be applied has to follow the text it targets. A
    // later sync of the partner our own edit just rewrote is still wanted: it
    // carries a newer name.
    for (const job of snap.jobs) {
        if (job !== own) { job.edits = mapEdits(job.edits, changes, own !== undefined); }
    }
    if (own) {
        snap.memory = mapMemory(snap.memory, changes);
        return;
    }

    // Undo and redo restore both halves themselves (they were one undo step);
    // planning on top of them would fight the stack. A sync that had not landed
    // yet belongs to the step just undone, so applying it now, or retrying it
    // because the undo moved the document, would rename half of the pair again.
    if (e.reason === vscode.TextDocumentChangeReason.Undo || e.reason === vscode.TextDocumentChangeReason.Redo) {
        snap.memory = undefined;
        for (const job of snap.jobs) { job.cancelled = true; }
        return;
    }

    // The memory is kept in the coordinates of the document as it is, with any
    // sync still pending, so a keystroke that gets in before that sync lands
    // (a held Backspace) is planned like any other.
    const plan = planRename(prev, changes, snap.memory);
    snap.memory = plan.memory;
    if (plan.edits.length === 0) { return; }

    // A sync still waiting for the same name is out of date: this one carries
    // the newer text, and applying both would only add an undo step.
    for (const pending of snap.jobs) {
        if (pending.running) { continue; }
        pending.edits = pending.edits.filter((ed) =>
            !plan.edits.some((p) => p.offset === ed.offset && p.length === ed.length));
    }
    const job: Job = { edits: plan.edits, running: false, expectedVersion: -1, cancelled: false };
    snap.jobs.push(job);
    snap.queue = snap.queue.then(() => run(document, snap, job));
}

/**
 * Resolves once every sync planned for `document` so far has landed (or given
 * up). A feature that edits a tag after auto-rename has had its say, such as a
 * completion that closes the tag it just named, waits on this first.
 */
export async function whenSettled(document: vscode.TextDocument): Promise<void> {
    const snap = snapshots.get(document.uri.toString());
    if (!snap) { return; }
    // A sync that lands can be followed by another one queued meanwhile.
    let queue: Promise<void>;
    do {
        queue = snap.queue;
        await queue;
    } while (queue !== snap.queue);
}

/**
 * Whether auto-rename is keeping the name at `offset` in step with a partner:
 * the pair it remembers while a name passes through states that are not valid
 * names (`<c-atoms.`), where no scan can see the pair any more.
 */
export function isPaired(document: vscode.TextDocument, offset: number): boolean {
    const memory = snapshots.get(document.uri.toString())?.memory;
    if (!memory) { return false; }
    return [memory.edited, memory.partner].some(([start, end]) => offset >= start && offset <= end);
}

/** The editor showing `document`, preferring the one the user is typing in. */
function editorFor(document: vscode.TextDocument): vscode.TextEditor | undefined {
    const active = vscode.window.activeTextEditor;
    if (active?.document === document) { return active; }
    return vscode.window.visibleTextEditors.find((ed) => ed.document === document);
}

async function run(document: vscode.TextDocument, snap: Snapshot, job: Job): Promise<void> {
    try {
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            if (job.cancelled) { return; }
            // Anything that changed the text meanwhile has already been folded into
            // `job.edits` by the change handler, so these offsets are current.
            const edits = job.edits.filter((ed) => {
                const range = new vscode.Range(document.positionAt(ed.offset), document.positionAt(ed.offset + ed.length));
                return document.getText(range) !== ed.text;
            });
            const editor = editorFor(document);
            if (edits.length === 0 || !editor || !snapshots.has(document.uri.toString())) { return; }

            job.edits = edits;
            job.running = true;
            job.expectedVersion = document.version + 1;
            let applied = false;
            try {
                applied = await editor.edit(
                    (b) => {
                        for (const ed of edits) {
                            b.replace(new vscode.Range(
                                document.positionAt(ed.offset), document.positionAt(ed.offset + ed.length),
                            ), ed.text);
                        }
                    },
                    // The user's undo stop already covers the keystroke; leaving both
                    // open makes one Ctrl+Z revert the edit and its sync together.
                    { undoStopBefore: false, undoStopAfter: false },
                );
            } finally {
                job.running = false;
            }
            // VS Code refuses an edit made for a version the document has left. The
            // change handler has moved `job.edits` along, so try again with those
            // instead of applying the old offsets.
            if (applied) { return; }
        }
    } catch (err) {
        console.error('[Cotton] Auto-rename edit failed:', err);
    } finally {
        const i = snap.jobs.indexOf(job);
        if (i !== -1) { snap.jobs.splice(i, 1); }
    }
}

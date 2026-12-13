import * as assert from 'assert';
import {
    mapEdits, mapMemory, mayTouchTagName, planRename, PlannedEdit, RenameMemory, TextChange,
} from '../../core/auto-rename-plan';

// Pure tests for the decision of what auto-rename edits. The editor-driven
// behaviour (undo, paste, real cursors) is in auto-rename-tag.test.ts; here the
// documents are strings and the "editor" is `apply`.

function apply(text: string, changes: readonly TextChange[]): string {
    let out = text;
    for (const c of [...changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        out = out.substring(0, c.rangeOffset) + c.text + out.substring(c.rangeOffset + c.rangeLength);
    }
    return out;
}

const asChanges = (edits: readonly PlannedEdit[]): TextChange[] =>
    edits.map((e) => ({ rangeOffset: e.offset, rangeLength: e.length, text: e.text }));

function applyEdits(text: string, edits: readonly PlannedEdit[]): string {
    return apply(text, asChanges(edits));
}

/** Plans one change, returns the document after the change and the sync, and
 *  the memory moved through the sync the way the shell does when it lands. */
function step(
    text: string, change: TextChange, memory?: RenameMemory,
): { text: string; memory: RenameMemory | undefined; scanned: boolean } {
    const plan = planRename({ text }, [change], memory);
    return {
        text: applyEdits(apply(text, [change]), plan.edits),
        memory: mapMemory(plan.memory, asChanges(plan.edits)),
        scanned: plan.tokens !== undefined,
    };
}

const at = (text: string, needle: string, n = 0): number => {
    let i = -1;
    for (let k = 0; k <= n; k++) { i = text.indexOf(needle, i + 1); }
    return i;
};

suite('planRename', () => {

    test('H1: the partner takes the new name, at offsets of the edited document', () => {
        const text = '<c-card>Hola</c-card>';
        const plan = planRename({ text }, [{ rangeOffset: 3, rangeLength: 4, text: 'panel' }], undefined);
        assert.deepStrictEqual(plan.edits, [{ offset: 17, length: 4, text: 'panel' }]);
    });

    test('H2: editing the closing syncs the opening, which lies before it', () => {
        const text = '<c-card>Hola</c-card>';
        const r = step(text, { rangeOffset: at(text, '</c-card>') + 4, rangeLength: 4, text: 'panel' });
        assert.strictEqual(r.text, '<c-panel>Hola</c-panel>');
    });

    test('H8: several changes — each partner is found at its shifted offset', () => {
        const text = '<c-card>1</c-card>\n<c-card>2</c-card>\n<c-card>3</c-card>';
        const changes: TextChange[] = [0, 2, 4].map((n) => ({
            rangeOffset: at(text, 'card', n), rangeLength: 4, text: 'panel-x',
        }));
        const plan = planRename({ text }, changes, undefined);
        assert.strictEqual(
            applyEdits(apply(text, changes), plan.edits),
            '<c-panel-x>1</c-panel-x>\n<c-panel-x>2</c-panel-x>\n<c-panel-x>3</c-panel-x>',
        );
    });

    test('H8: a shrinking change before the partner shifts it the other way', () => {
        const text = '<c-button>1</c-button> <c-card>2</c-card>';
        const changes: TextChange[] = [
            { rangeOffset: at(text, 'button'), rangeLength: 6, text: 'a' },
            { rangeOffset: at(text, 'card', 0), rangeLength: 4, text: 'b' },
        ];
        const plan = planRename({ text }, changes, undefined);
        assert.strictEqual(applyEdits(apply(text, changes), plan.edits), '<c-a>1</c-a> <c-b>2</c-b>');
    });

    test('I2: both cursors in the same pair — nothing is applied twice', () => {
        const text = '<c-card>Hola</c-card>';
        const changes: TextChange[] = [
            { rangeOffset: 3, rangeLength: 4, text: 'panel' },
            { rangeOffset: at(text, 'card', 1), rangeLength: 4, text: 'panel' },
        ];
        const plan = planRename({ text }, changes, undefined);
        assert.deepStrictEqual(plan.edits, []);
        assert.strictEqual(apply(text, changes), '<c-panel>Hola</c-panel>');
    });

    test('H7: a rewrite that keeps the prefix is still a name change', () => {
        const text = '<c-atoms.badge>text</c-atoms.badge>';
        const r = step(text, { rangeOffset: at(text, 'c-atoms.badge', 1), rangeLength: 13, text: 'c-atoms.icon' });
        assert.strictEqual(r.text, '<c-atoms.icon>text</c-atoms.icon>');
    });

    test('H4: no clear partner before the edit — no sync', () => {
        for (const text of ['<c-card><c-row></c-card>', '<c-a><c-b></c-a></c-b>', '{% if a %}<c-x>{% endif %}…</c-x>']) {
            const i = at(text, text.includes('<c-row>') ? 'row' : text.includes('<c-b>') ? 'b>' : '<c-x>') + (text.includes('<c-x>') ? 3 : 0);
            const plan = planRename({ text }, [{ rangeOffset: i, rangeLength: 1, text: 'z' }], undefined);
            assert.deepStrictEqual(plan.edits, [], text);
        }
    });

    test('H5: a pasted block is not a rename', () => {
        const text = '<c-card>\n  \n</c-card>';
        const plan = planRename({ text }, [{ rangeOffset: 11, rangeLength: 0, text: '<c-x>1</c-y>' }], undefined);
        assert.deepStrictEqual(plan.edits, []);
    });

    test('H5: pasting a plain name over the name is a rename', () => {
        const r = step('<c-card>Hola</c-card>', { rangeOffset: 3, rangeLength: 4, text: 'panel' });
        assert.strictEqual(r.text, '<c-panel>Hola</c-panel>');
    });

    test('H7: replacing the c- prefix does not sync', () => {
        const plan = planRename({ text: '<c-card>Hola</c-card>' }, [{ rangeOffset: 1, rangeLength: 6, text: 'div' }], undefined);
        assert.deepStrictEqual(plan.edits, []);
    });

    test('H7: typing in the attributes does not sync', () => {
        const text = '<c-card size="a">Hola</c-card>';
        const plan = planRename({ text }, [{ rangeOffset: at(text, 'a"'), rangeLength: 0, text: 'b' }], undefined);
        assert.deepStrictEqual(plan.edits, []);
    });

    test('D1: typing a new tag inside a parent does not touch the parent', () => {
        let text = '<c-card>\n  \n</c-card>';
        let memory: RenameMemory | undefined;
        let offset = at(text, '  \n') + 2;
        for (const ch of '<c-button>') {
            const r = step(text, { rangeOffset: offset++, rangeLength: 0, text: ch }, memory);
            text = r.text;
            memory = r.memory;
        }
        assert.strictEqual(text, '<c-card>\n  <c-button>\n</c-card>');
    });

    test('I1: emptying the name and typing another keeps syncing', () => {
        let text = '<c-card>Hola</c-card>';
        let memory: RenameMemory | undefined;
        for (let offset = 6; offset >= 3; offset--) {
            const r = step(text, { rangeOffset: offset, rangeLength: 1, text: '' }, memory);
            text = r.text;
            memory = r.memory;
        }
        // `<c->` is not a tag: the closing keeps the last name it had.
        assert.strictEqual(text, '<c->Hola</c-c>');
        let offset = 3;
        for (const ch of 'panel') {
            const r = step(text, { rangeOffset: offset++, rangeLength: 0, text: ch }, memory);
            text = r.text;
            memory = r.memory;
        }
        assert.strictEqual(text, '<c-panel>Hola</c-panel>');
    });

    test('I1: the memory also follows an edit made in the closing', () => {
        let text = '<c-card>Hola</c-card>';
        let memory: RenameMemory | undefined;
        // Backspace from the end of the closing name: `card>` ends the text.
        for (let n = 0; n < 4; n++) {
            const r = step(text, { rangeOffset: text.length - 2, rangeLength: 1, text: '' }, memory);
            text = r.text;
            memory = r.memory;
        }
        assert.strictEqual(text, '<c-c>Hola</c->');
        const r = step(text, { rangeOffset: text.length - 1, rangeLength: 0, text: 'x' }, memory);
        assert.strictEqual(r.text, '<c-x>Hola</c-x>');
    });

    test('I1: deleting back to a dot and accepting a completion over it keeps the pair', () => {
        let text = '<c-molecules.card size="md">x</c-molecules.card>';
        let memory: RenameMemory | undefined;
        const end = '<c-molecules.card'.length;
        for (let n = 1; n <= 'card'.length; n++) {
            const r = step(text, { rangeOffset: end - n, rangeLength: 1, text: '' }, memory);
            text = r.text;
            memory = r.memory;
        }
        // `molecules.` is not a valid name, so only the memory carries the pair.
        assert.strictEqual(text, '<c-molecules. size="md">x</c-molecules.>');
        // A completion replaces the whole `<c-molecules.` it was asked for.
        const r = step(text, { rangeOffset: 0, rangeLength: '<c-molecules.'.length, text: '<c-molecules.sidebar' }, memory);
        assert.strictEqual(r.text, '<c-molecules.sidebar size="md">x</c-molecules.sidebar>');
    });

    test('I1: the memory stays valid while the sync of the previous keystroke has not landed', () => {
        // A held Backspace: the second deletion is planned before the closing
        // has received the first one.
        const text0 = '<c-card>Hola</c-card>';
        const first: TextChange = { rangeOffset: 6, rangeLength: 1, text: '' };
        const p1 = planRename({ text: text0 }, [first], undefined);
        assert.strictEqual(applyEdits(apply(text0, [first]), p1.edits), '<c-car>Hola</c-car>');

        const text1 = apply(text0, [first]);
        const second: TextChange = { rangeOffset: 5, rangeLength: 1, text: '' };
        const p2 = planRename({ text: text1 }, [second], p1.memory);
        // The second sync alone already brings the closing in step, whatever
        // became of the first one.
        assert.strictEqual(applyEdits(apply(text1, [second]), p2.edits), '<c-ca>Hola</c-ca>');
    });

    test('I1: a change anywhere else forgets the remembered pair', () => {
        const text = '<c->Hola</c-c> ';
        const memory: RenameMemory = { edited: [3, 3], partner: [11, 12] };
        const away = planRename({ text }, [{ rangeOffset: text.length, rangeLength: 0, text: 'x' }], memory);
        assert.strictEqual(away.memory, undefined);

        const back = planRename({ text }, [{ rangeOffset: 3, rangeLength: 0, text: 'p' }], away.memory);
        assert.deepStrictEqual(back.edits, []);
    });

    test('I1: a space ends the name, so the remembered pair is dropped', () => {
        const text = '<c->Hola</c-c>';
        const memory: RenameMemory = { edited: [3, 3], partner: [11, 12] };
        const plan = planRename({ text }, [{ rangeOffset: 3, rangeLength: 0, text: ' ' }], memory);
        assert.deepStrictEqual(plan.edits, []);
        assert.strictEqual(plan.memory, undefined);
    });

    test('I23: a keystroke that cannot be in a tag name never scans', () => {
        const text = '<c-card size="a">Hola mundo</c-card>';
        for (const offset of [at(text, 'Hola') + 2, at(text, 'a"'), at(text, 'size') + 1, text.length]) {
            const plan = planRename({ text }, [{ rangeOffset: offset, rangeLength: 0, text: 'x' }], undefined);
            assert.strictEqual(plan.tokens, undefined, `offset ${offset}`);
        }
    });

    test('I23: a keystroke in a name scans once, and reuses the tokens it is given', () => {
        const text = '<c-card>Hola</c-card>';
        const first = planRename({ text }, [{ rangeOffset: 7, rangeLength: 0, text: 'x' }], undefined);
        assert.ok(first.tokens);
        const second = planRename({ text, tokens: first.tokens }, [{ rangeOffset: 7, rangeLength: 0, text: 'x' }], undefined);
        assert.strictEqual(second.tokens, first.tokens);
    });

    test('I23: the look-back accepts only names behind `<c-` or `</c-`', () => {
        const text = 'a<c-card>b</c-card> c-card x-<c-';
        assert.strictEqual(mayTouchTagName(text, at(text, 'card')), true);
        assert.strictEqual(mayTouchTagName(text, at(text, 'card') + 4), true);
        assert.strictEqual(mayTouchTagName(text, at(text, 'card', 1)), true);
        assert.strictEqual(mayTouchTagName(text, at(text, 'card', 2)), false);
        assert.strictEqual(mayTouchTagName(text, at(text, '<c-card') + 2), false);
        assert.strictEqual(mayTouchTagName(text, text.length), true);
    });
});

suite('mapEdits', () => {

    test('an edit after the change moves with it', () => {
        assert.deepStrictEqual(
            mapEdits([{ offset: 10, length: 2, text: 'x' }], [{ rangeOffset: 0, rangeLength: 1, text: 'abc' }]),
            [{ offset: 12, length: 2, text: 'x' }],
        );
    });

    test('an edit before the change stays', () => {
        assert.deepStrictEqual(
            mapEdits([{ offset: 2, length: 2, text: 'x' }], [{ rangeOffset: 4, rangeLength: 0, text: 'abc' }]),
            [{ offset: 2, length: 2, text: 'x' }],
        );
    });

    test('an edit the change lands on is dropped', () => {
        assert.deepStrictEqual(
            mapEdits([{ offset: 2, length: 4, text: 'x' }], [{ rangeOffset: 3, rangeLength: 0, text: 'a' }]),
            [],
        );
    });

    test('an edit over exactly the range our own sync rewrote follows the new text', () => {
        const edits: PlannedEdit[] = [{ offset: 2, length: 4, text: 'ca' }];
        const sync: TextChange[] = [{ rangeOffset: 2, rangeLength: 4, text: 'car' }];
        assert.deepStrictEqual(mapEdits(edits, sync, true), [{ offset: 2, length: 3, text: 'ca' }]);
        // A user's edit over the same range is theirs: nothing follows it.
        assert.deepStrictEqual(mapEdits(edits, sync), []);
    });

    test('I1: two syncs of one held Backspace land one after the other and the newer wins', () => {
        // Both deletions were planned before either sync landed.
        const text0 = '<c-card>Hola</c-card>';
        const first: TextChange = { rangeOffset: 6, rangeLength: 1, text: '' };
        const p1 = planRename({ text: text0 }, [first], undefined);
        const text1 = apply(text0, [first]);
        const second: TextChange = { rangeOffset: 5, rangeLength: 1, text: '' };
        const p2 = planRename({ text: text1 }, [second], p1.memory);
        let text = apply(text1, [second]);

        const sync1 = asChanges(mapEdits(p1.edits, [second]));
        text = apply(text, sync1);
        const sync2 = asChanges(mapEdits(p2.edits, sync1, true));
        text = apply(text, sync2);
        assert.strictEqual(text, '<c-ca>Hola</c-ca>');

        const memory = mapMemory(mapMemory(p2.memory, sync1), sync2);
        assert.deepStrictEqual(memory, { edited: [3, 5], partner: [14, 16] });
    });
});

suite('mapMemory', () => {

    const memory: RenameMemory = { edited: [3, 7], partner: [15, 19] };

    test('a sync that rewrites the partner resizes it and moves nothing before it', () => {
        assert.deepStrictEqual(
            mapMemory(memory, [{ rangeOffset: 15, rangeLength: 4, text: 'panel' }]),
            { edited: [3, 7], partner: [15, 20] },
        );
    });

    test('a sync before the edited name moves it', () => {
        const closing: RenameMemory = { edited: [15, 19], partner: [3, 7] };
        assert.deepStrictEqual(
            mapMemory(closing, [{ rangeOffset: 3, rangeLength: 4, text: 'ab' }]),
            { edited: [13, 17], partner: [3, 5] },
        );
    });

    test('a change straddling either end forgets the pair', () => {
        assert.strictEqual(mapMemory(memory, [{ rangeOffset: 14, rangeLength: 3, text: '' }]), undefined);
    });
});

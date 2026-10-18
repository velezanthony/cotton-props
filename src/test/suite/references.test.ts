import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CottonReferenceProvider } from '../../core/providers/references';
import { UsageIndex } from '../../core/usage-index';

/**
 * CottonReferenceProvider finds where a component is USED. It detects the tag
 * under the cursor, then re-reads the files the UsageIndex recorded for that
 * tag (from disk) to collect exact occurrence locations. We drive it against
 * the real workspace fixtures (pages/valid-usage.html uses atoms.badge).
 *
 * NOTE: the `<c-component is="literal">` dispatch branch of findUsages re-reads
 * files from disk, so a provider-level test would need a fixture containing a
 * LITERAL is="tag" (none exist in the workspace, and adding one would perturb
 * other suites' usage counts). That branch is exercised at the index level by
 * usage-index.test.ts ("c-component is=... counts as direct use").
 */
suite('CottonReferenceProvider', () => {

    let index: UsageIndex;
    let provider: CottonReferenceProvider;

    suiteSetup(async () => {
        index = new UsageIndex();
        await index.ready;
        provider = new CottonReferenceProvider(index);
    });

    teardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    async function referencesAt(content: string, char: number): Promise<vscode.Location[]> {
        const doc = await vscode.workspace.openTextDocument({ content, language: 'html' });
        return provider.provideReferences(doc, new vscode.Position(0, char));
    }

    test('finds usages of a tag under the cursor', async function () {
        this.timeout(10000);
        const locations = await referencesAt('<c-atoms.badge />', 8); // cursor inside "atoms.badge"
        assert.ok(locations.length > 0, 'expected at least one usage location for atoms.badge');
        const paths = locations.map(l => l.uri.fsPath.replace(/\\/g, '/'));
        assert.ok(paths.some(p => p.endsWith('pages/valid-usage.html')),
            `expected a reference in valid-usage.html, got: ${paths.join(', ')}`);
    });

    test('every returned location points at a real file with a position', async function () {
        this.timeout(10000);
        const locations = await referencesAt('<c-atoms.badge />', 8);
        for (const loc of locations) {
            assert.ok(loc.uri.scheme === 'file', 'location should be a file URI');
            assert.ok(loc.range.start.line >= 0 && loc.range.start.character >= 0, 'location needs a valid position');
        }
    });

    test('returns an empty list when the cursor is not on a cotton tag', async () => {
        const locations = await referencesAt('<div>plain html</div>', 6);
        assert.deepStrictEqual(locations, []);
    });

    test('resolves a closing tag on a later line', async function () {
        this.timeout(10000);
        const content = '<div>\n<c-atoms.badge>\n</c-atoms.badge>\n</div>';
        const doc = await vscode.workspace.openTextDocument({ content, language: 'html' });
        const locations = await provider.provideReferences(doc, doc.positionAt(content.lastIndexOf('badge') + 1));
        assert.ok(locations.length > 0, 'expected the usages of atoms.badge');
    });

    test('a c- inside a word, comment, script, value or prose finds nothing', async function () {
        this.timeout(10000);
        const zones = [
            '<music-atoms.ba|dge />',
            '<!-- <c-atoms.ba|dge /> -->',
            '{# old <c-atoms.ba|dge /> #}',
            '<script>const t = "<c-atoms.ba|dge />";</script>',
            '<style>/* <c-atoms.ba|dge /> */</style>',
            '{% verbatim %}<c-atoms.ba|dge />{% endverbatim %}',
            '<div title="c-atoms.ba|dge">x</div>',
            'Use c-atoms.ba|dge for badges.',
        ];
        for (const zone of zones) {
            const doc = await vscode.workspace.openTextDocument({ content: zone.replace('|', ''), language: 'html' });
            const locations = await provider.provideReferences(doc, doc.positionAt(zone.indexOf('|')));
            assert.deepStrictEqual(locations, [], zone);
        }
    });

    test('returns an empty list for a tag that is never used', async function () {
        this.timeout(10000);
        const locations = await referencesAt('<c-atoms.totally-unused-xyz />', 8);
        assert.deepStrictEqual(locations, []);
    });

    // The file lives outside the workspace and is fed to this suite's own index,
    // so the workspace fixtures and every other suite's counts stay untouched.
    test('reports exactly the tags the scanner sees, at their c- prefix', async function () {
        this.timeout(10000);
        const tag = 'probe.refs-scanner';
        const lines = [
            `<c-${tag} x-data="{ ok: a > b }">body</c-${tag}>`,
            `{# @description Wrap it in <c-${tag}> #}`,
            `<!-- <c-${tag} /> -->`,
            `{# old <c-${tag} /> #}`,
            `{% comment %}<c-${tag} />{% endcomment %}`,
            `<script>const t = "<c-${tag} />";</script>`,
            `<style>/* <c-${tag} /> */</style>`,
            `{% verbatim %}<c-${tag} />{% endverbatim %}`,
            `<div title="<c-${tag} />">Use c-${tag} here.</div>`,
            `<c-${tag}x /><c-${tag}.inner />`,
        ];
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cotton-refs-'));
        const file = path.join(dir, 'usages.html');
        fs.writeFileSync(file, lines.join('\n'), 'utf-8');
        const uri = vscode.Uri.file(file);
        index.updateFile(uri, lines.join('\n'));
        try {
            const locations = await referencesAt(`<c-${tag} />`, 8);
            const found = locations
                .filter(l => l.uri.fsPath === uri.fsPath)
                .map(l => `${l.range.start.line}:${l.range.start.character}`);
            const prefix = `c-${tag}`;
            assert.deepStrictEqual(found, [
                `0:${lines[0].indexOf(prefix)}`,
                `0:${lines[0].lastIndexOf(prefix)}`,
                `1:${lines[1].indexOf(prefix)}`,
            ]);
        } finally {
            index.removeFile(uri);
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

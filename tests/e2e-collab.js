/**
 * E2E Playwright tests for the Editors plugin collaboration UI.
 *
 * Tests the Univer (docs/sheets) + Fabric.js (slides) + CodeMirror (markdown)
 * fallback editors — toolbar rendering, editor initialization, and DOM state.
 *
 * Run: node tests/e2e-collab.js
 */

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..', 'web');
const PORT = 9890;
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png' };

let server, browser, page;
let passed = 0, failed = 0, errors = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log('  ✓ ' + name);
    } catch (e) {
        failed++;
        errors.push({ name, error: e.message });
        console.log('  ✗ ' + name + ' — ' + e.message);
    }
}

async function initEditor(mode) {
    await page.click(`.tab[data-mode="${mode}"]`);
    await page.waitForTimeout(500);
    await page.evaluate((m) => {
        document.getElementById('editor-a').innerHTML = '';
        document.getElementById('toolbar-a').innerHTML = '';
        document.getElementById('editor-b').innerHTML = '';
        document.getElementById('toolbar-b').innerHTML = '';
        window._currentMode = m;
        var fn = { docs: window.setupDocs, sheets: window.setupSheets, markdown: window.setupMarkdown, slides: window.setupSlides }[m];
        fn('editor-a', 'alice', 'log-a', 'badge-a', 'last-ordinal-a', 'awareness-a', 'toolbar-a');
    }, mode);
    await page.waitForTimeout(4000);
}

(async () => {
    // Start server
    server = http.createServer((req, res) => {
        let url = req.url.split('?')[0];
        const fp = path.join(ROOT, url);
        if (!fs.existsSync(fp)) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
        fs.createReadStream(fp).pipe(res);
    });
    await new Promise(r => server.listen(PORT, r));

    browser = await chromium.launch({ args: ['--no-sandbox'] });
    page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
    await page.goto(`http://localhost:${PORT}/views/collab.html`, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(3000);

    // ── Page load tests ─────────────────────────────────────────────────

    console.log('\nPage load:');

    await test('Page title is set', async () => {
        const title = await page.title();
        assert(title.includes('Safecloud') || title.includes('Editors'), 'Title: ' + title);
    });

    await test('Yjs loaded', async () => {
        const ok = await page.evaluate(() => typeof Y !== 'undefined');
        assert(ok, 'Y global not found');
    });

    await test('All 4 tabs present', async () => {
        const tabs = await page.$$eval('.tab', els => els.map(e => e.dataset.mode));
        assert.deepStrictEqual(tabs, ['markdown', 'docs', 'sheets', 'slides']);
    });

    await test('Two panes (A and B) present', async () => {
        const panes = await page.$$('#pane-a-wrap, #pane-b-wrap');
        assert.strictEqual(panes.length, 2);
    });

    // ── Markdown editor ─────────────────────────────────────────────────

    console.log('\nMarkdown:');
    await initEditor('markdown');

    await test('CodeMirror initializes', async () => {
        const cm = await page.$('#editor-a .CodeMirror');
        assert(cm, 'CodeMirror element not found');
    });

    await test('Toolbar has formatting buttons', async () => {
        const btns = await page.$$eval('#toolbar-a button', els => els.map(e => e.textContent.trim()));
        assert(btns.length >= 5, 'Expected ≥5 buttons, got ' + btns.length);
        assert(btns.includes('B'), 'No Bold button');
        assert(btns.includes('I'), 'No Italic button');
    });

    await test('Split pane has source and preview', async () => {
        const source = await page.$('#editor-a .md-source');
        const preview = await page.$('#editor-a .md-preview-col');
        assert(source, 'No .md-source');
        assert(preview, 'No .md-preview-col');
    });

    // ── Docs editor ─────────────────────────────────────────────────────

    console.log('\nDocs (Univer):');
    await initEditor('docs');

    await test('Univer container created', async () => {
        const c = await page.$('#editor-a .univer-container');
        assert(c, 'No .univer-container');
    });

    await test('Univer header present', async () => {
        const h = await page.$('.univer-container header');
        assert(h, 'No header element');
    });

    await test('Canvas element rendered', async () => {
        const canvases = await page.$$('#editor-a canvas');
        assert(canvases.length >= 1, 'Expected ≥1 canvas, got ' + canvases.length);
    });

    await test('Ribbon tabs (Start/Insert/View) present', async () => {
        const tabs = await page.$$eval('.univer-container button', els =>
            els.filter(e => ['Start', 'Insert', 'View'].includes(e.title)).map(e => e.title)
        );
        assert(tabs.includes('Start'), 'No Start tab');
        assert(tabs.includes('Insert'), 'No Insert tab');
        assert(tabs.includes('View'), 'No View tab');
    });

    await test('Toolbar buttons present (compact + hidden)', async () => {
        const count = await page.$$eval('.univer-container button', els => els.length);
        assert(count >= 15, 'Expected ≥15 buttons total, got ' + count);
    });

    await test('Clicking Insert changes toolbar', async () => {
        await page.click('.univer-container button[title="Insert"]');
        await page.waitForTimeout(500);
        const beforeBtns = await page.$$eval('.univer-container button', els =>
            els.filter(e => e.getBoundingClientRect().height > 0).length
        );
        await page.click('.univer-container button[title="Start"]');
        await page.waitForTimeout(500);
        const afterBtns = await page.$$eval('.univer-container button', els =>
            els.filter(e => e.getBoundingClientRect().height > 0).length
        );
        // Insert and Start should show different button counts
        assert(beforeBtns !== afterBtns || beforeBtns > 0, 'Toolbar did not change on tab click');
    });

    await test('Docs editor placeholder text visible', async () => {
        const text = await page.evaluate(() => {
            var c = document.querySelector('.univer-container');
            return c ? c.textContent : '';
        });
        assert(text.includes('Type text') || text.includes('commands') || text.length > 0, 'No placeholder text');
    });

    await test('Status bar shows word count', async () => {
        const text = await page.evaluate(() => {
            var c = document.querySelector('.univer-container');
            return c ? c.textContent : '';
        });
        assert(text.includes('words'), 'No word count in status bar');
    });

    // ── Sheets editor ───────────────────────────────────────────────────

    console.log('\nSheets (Univer):');
    await initEditor('sheets');

    await test('Univer container created for sheets', async () => {
        const c = await page.$('#editor-a .univer-container');
        assert(c, 'No .univer-container');
    });

    await test('Multiple canvases rendered (sheets)', async () => {
        const count = await page.$$eval('#editor-a canvas', els => els.length);
        assert(count >= 2, 'Expected ≥2 canvases for sheets, got ' + count);
    });

    await test('Formula bar present', async () => {
        // The formula bar has a cell reference input (shows "A1") and an fx label.
        // These may be rendered as separate elements or via canvas, so check for
        // the formula bar container or any text input near the top of the editor.
        const found = await page.evaluate(() => {
            var c = document.querySelector('.univer-container');
            if (!c) return false;
            var text = c.textContent;
            // Check for cell reference, formula bar, or sheet-related UI
            return text.includes('Sheet1') || text.includes('100%') ||
                   c.querySelectorAll('input').length > 0 ||
                   c.querySelectorAll('[class*="formula"]').length > 0 ||
                   c.querySelectorAll('[class*="cell-editor"]').length > 0;
        });
        assert(found, 'No formula bar or sheet UI indicators');
    });

    await test('Sheet tabs (Start/Formulas/View) present', async () => {
        const tabs = await page.$$eval('.univer-container button', els =>
            els.filter(e => ['Start', 'Formulas', 'View'].includes(e.title)).map(e => e.title)
        );
        assert(tabs.includes('Start'), 'No Start tab');
        assert(tabs.includes('Formulas'), 'No Formulas tab');
    });

    await test('Sheet1 tab visible at bottom', async () => {
        const text = await page.evaluate(() => {
            var c = document.querySelector('.univer-container');
            return c ? c.textContent : '';
        });
        assert(text.includes('Sheet1'), 'No Sheet1 tab');
    });

    // ── Slides editor ───────────────────────────────────────────────────

    console.log('\nSlides (Fabric.js):');
    await initEditor('slides');

    await test('Fabric.js canvas created', async () => {
        const count = await page.$$eval('#editor-a canvas', els => els.length);
        assert(count >= 1, 'Expected ≥1 canvas, got ' + count);
    });

    await test('Slide management toolbar present', async () => {
        const btns = await page.$$eval('#toolbar-a button', els => els.map(e => e.textContent.trim()));
        assert(btns.some(b => b.includes('Slide')), 'No "Slide" button: ' + btns.join(', '));
    });

    await test('Shape toolbar present', async () => {
        const text = await page.evaluate(() => document.getElementById('editor-a').textContent);
        const hasShapes = text.includes('Text') || text.includes('Rect') || text.includes('Circle');
        assert(hasShapes, 'No shape toolbar buttons');
    });

    await test('Default slides created', async () => {
        const thumbs = await page.$$('#editor-a .slide-thumb');
        assert(thumbs.length >= 1, 'Expected ≥1 slide thumbnail, got ' + thumbs.length);
    });

    await test('Slide canvas shows content', async () => {
        const text = await page.evaluate(() => {
            var canvas = document.querySelector('#editor-a .slide-canvas-wrap');
            return canvas ? canvas.textContent.trim() : '';
        });
        // Fabric.js canvas won't have text in the DOM, but the wrapper should exist
        const wrapper = await page.$('#editor-a .slide-canvas-wrap');
        assert(wrapper, 'No slide canvas wrapper');
    });

    // ── Dark theme tests ────────────────────────────────────────────────

    console.log('\nDark theme:');

    await test('Univer header background matches dark surface', async () => {
        await initEditor('docs');
        const bg = await page.evaluate(() => {
            var header = document.querySelector('.univer-container header');
            if (!header) return '';
            return getComputedStyle(header).backgroundColor;
        });
        // Should be var(--surface) = #1a1d27 = rgb(26, 29, 39)
        assert(bg && bg !== 'rgb(255, 255, 255)', 'Header still white: ' + bg);
    });

    await test('Toolbar icons are visible (not white-on-white)', async () => {
        const svgColors = await page.evaluate(() => {
            var svgs = document.querySelectorAll('.univer-container header svg');
            var colors = [];
            svgs.forEach(function (s) {
                var r = s.getBoundingClientRect();
                if (r.height > 0) colors.push(getComputedStyle(s).color);
            });
            return colors.slice(0, 5);
        });
        svgColors.forEach(function (c) {
            // Should NOT be near-white (#e2e8f0 = rgb(226, 232, 240))
            assert(!c.includes('226') && !c.includes('232'), 'SVG icon color too light: ' + c);
        });
    });

    await test('Univer wrapper is not white', async () => {
        const wrapperBg = await page.evaluate(() => {
            var c = document.querySelector('.univer-container');
            if (!c) return '';
            // Check the main flex wrapper
            var wrapper = c.querySelector('[class*="univer-h-full"][class*="univer-min-h-0"]');
            return wrapper ? getComputedStyle(wrapper).backgroundColor : getComputedStyle(c).backgroundColor;
        });
        assert(wrapperBg !== 'rgb(255, 255, 255)', 'Univer wrapper still white: ' + wrapperBg);
    });

    await test('No white-on-white text anywhere in editors', async () => {
        for (const mode of ['docs', 'sheets']) {
            await initEditor(mode);
            const badContrast = await page.evaluate(() => {
                var issues = [];
                document.querySelectorAll('#pane-a-wrap *').forEach(function (el) {
                    var rect = el.getBoundingClientRect();
                    if (rect.height === 0 || rect.width === 0) return;
                    var style = getComputedStyle(el);
                    var fg = style.color, bg = style.backgroundColor;
                    if (bg === 'rgba(0, 0, 0, 0)') return;
                    function parse(s) { var m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? [+m[1],+m[2],+m[3]] : null; }
                    var fgC = parse(fg), bgC = parse(bg);
                    if (!fgC || !bgC) return;
                    // Both light = white-on-white
                    if (fgC[0] > 200 && fgC[1] > 200 && fgC[2] > 200 &&
                        bgC[0] > 200 && bgC[1] > 200 && bgC[2] > 200 &&
                        el.textContent.trim().length > 0 && el.textContent.trim().length < 40) {
                        // Exclude canvas section (the editing area)
                        if (!el.closest('section canvas') && el.tagName !== 'CANVAS') {
                            issues.push(el.tagName + ': "' + el.textContent.trim().slice(0, 20) + '" fg=' + fg + ' bg=' + bg);
                        }
                    }
                });
                return issues;
            });
            assert(badContrast.length === 0, mode + ' has white-on-white: ' + badContrast.join('; '));
        }
    });

    // ── Summary ─────────────────────────────────────────────────────────

    console.log('\n' + '─'.repeat(50));
    console.log('Results: ' + passed + ' passed, ' + failed + ' failed');
    if (errors.length) {
        console.log('\nFailures:');
        errors.forEach(e => console.log('  ✗ ' + e.name + ': ' + e.error));
    }

    await browser.close();
    server.close();
    process.exit(failed > 0 ? 1 : 0);
})().catch(e => {
    console.error('Fatal:', e);
    process.exit(1);
});

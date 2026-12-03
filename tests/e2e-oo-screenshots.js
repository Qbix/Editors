/**
 * OnlyOffice screenshots — waits longer for full toolbar render.
 */
const { chromium } = require('playwright');
const { createServer } = require('./mock-streams-server');
const path = require('path');
const fs = require('fs');

const PORT = 9902;

(async () => {
    const server = await createServer(PORT);
    const browser = await chromium.launch({ args: ['--no-sandbox'] });
    const OUT = path.join(__dirname, '..', 'screenshots', 'onlyoffice');
    fs.mkdirSync(OUT, { recursive: true });

    const fileTypes = {
        docs:   { type: 'docx', title: 'Test Document' },
        sheets: { type: 'xlsx', title: 'Test Spreadsheet' },
        slides: { type: 'pptx', title: 'Test Presentation' },
    };

    // Desktop
    for (const [mode, config] of Object.entries(fileTypes)) {
        console.log(`\n=== ${mode} desktop ===`);
        const page = await (await browser.newContext({
            viewport: { width: 1400, height: 900 },
            deviceScaleFactor: 2,
        })).newPage();

        await page.goto(`http://localhost:${PORT}/views/collab.html`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(3000);

        await page.click(`.tab[data-mode="${mode}"]`);
        await page.waitForTimeout(500);

        await page.evaluate(async (cfg) => {
            document.getElementById('editor-a').innerHTML = '';
            document.getElementById('toolbar-a').innerHTML = '';
            await OnlyOfficeIntegration.createEditor('editor-a', {
                fileType: cfg.type, title: cfg.title, mode: 'edit',
                user: { id: 'alice', name: 'Alice' },
            });
        }, config);

        // Wait longer for the editor to fully load
        console.log('  Waiting for editor to render...');
        await page.waitForTimeout(15000);

        // Check what's in the iframe
        const iframeInfo = await page.evaluate(() => {
            var iframe = document.querySelector('#editor-a iframe');
            if (!iframe) return { error: 'no iframe' };
            try {
                var iDoc = iframe.contentDocument || iframe.contentWindow.document;
                return {
                    title: iDoc.title,
                    bodyLen: iDoc.body ? iDoc.body.innerHTML.length : 0,
                    hasToolbar: !!iDoc.querySelector('#toolbar, [class*="toolbar"], [id*="toolbar"]'),
                    hasCanvas: !!iDoc.querySelector('canvas'),
                    readyState: iDoc.readyState,
                };
            } catch (e) {
                return { crossOrigin: true, src: iframe.src.slice(0, 100) };
            }
        });
        console.log('  Iframe:', JSON.stringify(iframeInfo));

        await page.screenshot({ path: path.join(OUT, `${mode}-desktop.png`) });
        console.log(`  Saved ${mode}-desktop.png`);
        await page.close();
    }

    // Mobile
    for (const [mode, config] of Object.entries(fileTypes)) {
        console.log(`\n=== ${mode} mobile ===`);
        const page = await (await browser.newContext({
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 2,
            isMobile: true,
            hasTouch: true,
        })).newPage();

        await page.goto(`http://localhost:${PORT}/views/collab.html`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(3000);

        await page.click(`.tab[data-mode="${mode}"]`);
        await page.waitForTimeout(500);

        await page.evaluate(async (cfg) => {
            document.getElementById('editor-a').innerHTML = '';
            document.getElementById('toolbar-a').innerHTML = '';
            await OnlyOfficeIntegration.createEditor('editor-a', {
                fileType: cfg.type, title: cfg.title, mode: 'edit',
                user: { id: 'alice', name: 'Alice' },
            });
        }, config);

        await page.waitForTimeout(15000);
        await page.screenshot({ path: path.join(OUT, `${mode}-mobile.png`) });
        console.log(`  Saved ${mode}-mobile.png`);
        await page.close();
    }

    await browser.close();
    server.close();
    console.log('\nDone.');
})().catch(e => { console.error(e); process.exit(1); });

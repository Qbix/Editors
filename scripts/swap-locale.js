#!/usr/bin/env node
/**
 * swap-locale.js — Replace the baked-in Chinese locale in OnlyOffice app.js
 * files with any supported language, using key-matched translation.
 *
 * Usage:
 *   node scripts/swap-locale.js [lang]
 *
 * Default language: en
 *
 * The locale JSON files must exist at:
 *   web/vendor/locales/<editor>/<lang>.json
 *
 * What it does:
 *   1. Reads each editor's app.js
 *   2. Finds the define("EDITOR/main/locale/zh.json", {...}) block
 *   3. Parses the JS object (which uses single quotes and unquoted keys)
 *   4. For each key, replaces the Chinese value with the target language
 *   5. Keys that don't exist in the target locale keep their Chinese value
 *   6. Writes the result back
 */
'use strict';

const fs = require('fs');
const path = require('path');

const lang = process.argv[2] || 'en';
const VENDOR = path.join(__dirname, '..', 'web', 'vendor');
const EDITORS = ['documenteditor', 'spreadsheeteditor', 'presentationeditor'];

console.log(`Swapping locale to: ${lang}`);

for (const editor of EDITORS) {
    const appPath = path.join(VENDOR, 'web-apps', 'apps', editor, 'main', 'app.js');
    const localePath = path.join(VENDOR, 'locales', editor, `${lang}.json`);

    if (!fs.existsSync(localePath)) {
        console.log(`  ${editor}: ${lang}.json not found — skipping`);
        continue;
    }

    const content = fs.readFileSync(appPath, 'utf8');
    const localeData = JSON.parse(fs.readFileSync(localePath, 'utf8'));

    const marker = `define("${editor}/main/locale/zh.json",`;
    const idx = content.indexOf(marker);
    if (idx === -1) {
        console.log(`  ${editor}: locale define block not found`);
        continue;
    }

    const objStart = idx + marker.length;

    // Find the matching closing brace
    let depth = 0, pos = objStart, inStr = false, strChar = '';
    while (pos < content.length) {
        const ch = content[pos];
        if (inStr) {
            if (ch === '\\') { pos += 2; continue; }
            if (ch === strChar) inStr = false;
        } else {
            if (ch === '"' || ch === "'") { inStr = true; strChar = ch; }
            else if (ch === '{') depth++;
            else if (ch === '}') { depth--; if (depth === 0) break; }
        }
        pos++;
    }
    const objEnd = pos + 1;
    const zhStr = content.substring(objStart, objEnd);

    // Parse as JS object literal
    let zhData;
    try {
        zhData = eval('(' + zhStr + ')');
    } catch (e) {
        console.log(`  ${editor}: parse error — ${e.message}`);
        continue;
    }

    const zhKeys = Object.keys(zhData);
    const localeKeys = new Set(Object.keys(localeData));
    let translated = 0, kept = 0;

    const result = {};
    for (const key of zhKeys) {
        if (localeKeys.has(key)) {
            result[key] = localeData[key];
            translated++;
        } else {
            result[key] = zhData[key];
            kept++;
        }
    }

    const resultJson = JSON.stringify(result);
    const newContent = content.substring(0, objStart) + resultJson + content.substring(objEnd);
    fs.writeFileSync(appPath, newContent);

    console.log(`  ${editor}: ${translated}/${zhKeys.length} translated, ${kept} kept zh`);
}

console.log('Done!');

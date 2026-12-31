/**
 * Draws the widget's document.json as HTML and takes screenshots with Chrome:
 *
 *     node scripts/preview-widget.mjs [output directory]
 *
 * Good for looking at the layout and for the gallery picture; it is not an Echo Show (see
 * apl-html.mjs). CHROME sets the browser.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { widgetHtml, widgetStates } from './apl-html.mjs';

const out = resolve(process.argv[2] ?? mkdtempSync(join(tmpdir(), 'widget-')));
mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

for (const [name, content] of Object.entries(widgetStates)) {
    // Headless Chrome has a minimum window width, so the widget sits in a corner of a larger page.
    const page = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font-family:"Amazon Ember","Segoe UI",sans-serif}</style>${widgetHtml(content)}`;
    writeFileSync(join(out, `${name}.html`), page);
    execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=600,700', `--screenshot=${join(out, `${name}.png`)}`, pathToFileURL(join(out, `${name}.html`)).href], { stdio: 'ignore' });
}
console.log(out);

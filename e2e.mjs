/**
 * BILL-GRID v1.1.0 — Headless Chromium E2E, Service Worker & A4 Print PDF Verification
 * Zero npm dependencies: uses Node http, child_process, and built-in WebSocket CDP.
 * Run: node e2e.mjs
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CHROMIUM_PATH = process.env.CHROMIUM_PATH
  || '/home/kenzie/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function startStaticServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      const data = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('Not Found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launchChromium(url) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'billgrid-cdp-'));
  const proc = spawn(CHROMIUM_PATH, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    url,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chromium CDP timeout. stderr:\n${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited early (${code}). stderr:\n${stderr}`));
    });
  });

  return { proc, wsUrl, userDataDir };
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.seq;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  async evalExpr(expression, sessionId) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
}

const server = await startStaticServer();
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

let browser = null;
try {
  browser = await launchChromium(baseUrl);
  const browserWs = new WebSocket(browser.wsUrl);
  await new Promise((r) => browserWs.addEventListener('open', r, { once: true }));
  const cdp = new CDPClient(browserWs);

  const { targetInfos } = await cdp.send('Target.getTargets');
  const pageTarget = targetInfos.find((t) => t.type === 'page');
  assert.ok(pageTarget, 'Expected a page target');

  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId: pageTarget.targetId,
    flatten: true,
  });

  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url: baseUrl }, sessionId);

  // Wait for page load, app boot, fonts, and Service Worker
  for (let i = 0; i < 60; i++) {
    const loaded = cdp.events.some((e) => e.method === 'Page.loadEventFired');
    if (loaded) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  const boot = await cdp.evalExpr(`(async () => {
    for (let i = 0; i < 40 && !document.getElementById('a4-sheet')?.innerHTML; i++) {
      await new Promise(r => setTimeout(r, 50));
    }
    await document.fonts.ready;
    const swReg = await navigator.serviceWorker?.ready;
    for (let i = 0; i < 40 && swReg?.active?.state !== 'activated'; i++) {
      await new Promise(r => setTimeout(r, 25));
    }
    return {
      title: document.title,
      a4Len: document.getElementById('a4-sheet').innerHTML.length,
      fontsLoaded: document.fonts.size,
      swState: swReg?.active?.state || 'none',
    };
  })()`, sessionId);

  assert.ok(boot.a4Len > 200, 'A4 sheet rendered');
  assert.ok(boot.fontsLoaded >= 3, 'Local woff2 fonts loaded');
  assert.equal(boot.swState, 'activated', 'Service Worker activated');

  // Exercise UI workflows end-to-end
  const uiResult = await cdp.evalExpr(`(() => {
    // 1. Create draft invoice
    document.getElementById('btn-new-invoice').click();
    const numEl = document.getElementById('field-number');
    const createdNumber = numEl.value;

    // 2. Apply PPN 11% and PPh 23 2% tax presets
    document.querySelector('[data-action="tax-preset"][data-vat="11"]').click();
    document.querySelector('[data-action="tax-preset"][data-wht="2"]').click();

    // 3. Insert catalog item and reorder lines
    const catSel = document.getElementById('select-insert-catalog');
    catSel.value = catSel.options[1].value;
    catSel.dispatchEvent(new Event('change', { bubbles: true }));
    const moveDownBtn = document.querySelector('[data-action="move-line-down"]');
    moveDownBtn.click();

    // 4. Open Tax Summary modal, verify summary table renders, then close with Escape
    document.getElementById('btn-open-tax-summary').click();
    const summaryText = document.getElementById('tax-summary-body').textContent;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const taxClosed = document.getElementById('modal-tax-summary').classList.contains('hidden');

    // 5. Open Recurring modal & generate draft from template
    document.getElementById('btn-open-recurring').click();
    document.querySelector('[data-run-rec]').click();
    const recurringNum = document.getElementById('field-number').value;

    // 6. Search sidebar for createdNumber, select & delete draft
    const search = document.getElementById('sidebar-search');
    search.value = createdNumber;
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const matchCount = document.querySelectorAll('#doc-list .doc-item').length;
    document.querySelector('#doc-list .doc-item').click();
    const previewHtml = document.getElementById('a4-sheet').innerHTML;
    document.querySelector('[data-action="delete-draft"]').click();
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));

    // 7. Issuer modal Cancel discards unsaved bank account edits
    document.getElementById('btn-open-issuer').click();
    const beforeBanks = document.querySelectorAll('#iss-banks-list .payment-row').length;
    document.getElementById('iss-bank-name').value = 'Temp Unsaved Bank';
    document.getElementById('iss-bank-acc').value = '000111222';
    document.getElementById('btn-add-bank').click();
    const duringBanks = document.querySelectorAll('#iss-banks-list .payment-row').length;
    document.querySelector('[data-close-modal="modal-issuer"]').click();
    document.getElementById('btn-open-issuer').click();
    const afterCancelBanks = document.querySelectorAll('#iss-banks-list .payment-row').length;
    document.querySelector('[data-close-modal="modal-issuer"]').click();

    // 8. Credit Note WHT reversal sign (+) & sidebar Amount ↓ sort places Credit Note last
    const paidItem = [...document.querySelectorAll('#doc-list .doc-item')].find(el => el.textContent.includes('INV-202612-001'));
    paidItem.click();
    document.querySelector('[data-action="create-credit-note"]').click();
    const cnPreview = document.getElementById('a4-sheet').innerHTML;
    const sortSel = document.getElementById('sidebar-sort');
    sortSel.value = 'amount_desc';
    sortSel.dispatchEvent(new Event('change', { bubbles: true }));
    const itemsAfterSort = [...document.querySelectorAll('#doc-list .doc-item .doc-item-number')].map(el => el.textContent);
    const cnIsLast = itemsAfterSort[itemsAfterSort.length - 1].startsWith('CN-');

    return {
      createdNumber,
      recurringNum,
      summaryHasUsd: summaryText.includes('USD'),
      taxClosed,
      matchCount,
      previewHasVat: previewHtml.includes('11%'),
      previewHasWht: previewHtml.includes('2%'),
      issuerRollbackWorked: duringBanks === beforeBanks + 1 && afterCancelBanks === beforeBanks,
      cnHasPositiveWhtReversal: cnPreview.includes('WHT Reversal (2%)') && cnPreview.includes('+$30.00'),
      cnIsLast,
    };
  })()`, sessionId);

  assert.equal(uiResult.summaryHasUsd, true);
  assert.equal(uiResult.taxClosed, true);
  assert.equal(uiResult.matchCount, 1);
  assert.equal(uiResult.previewHasVat, true);
  assert.equal(uiResult.previewHasWht, true);
  assert.equal(uiResult.issuerRollbackWorked, true);
  assert.equal(uiResult.cnHasPositiveWhtReversal, true);
  assert.equal(uiResult.cnIsLast, true);

  // Verify A4 Print-to-PDF pipeline
  const { data: pdfB64 } = await cdp.send('Page.printToPDF', {
    paperWidth: 8.27,
    paperHeight: 11.69,
    printBackground: true,
  }, sessionId);
  const pdfBuf = Buffer.from(pdfB64, 'base64');
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(pdfBuf.length > 5000, `Expected PDF > 5KB, got ${pdfBuf.length}`);

  const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
  assert.equal(exceptions.length, 0, `Unexpected browser exceptions: ${JSON.stringify(exceptions)}`);

  browserWs.close();
  console.log(`PASS: BILL-GRID E2E + SW (${boot.swState}) + A4 PDF (${pdfBuf.length} bytes) checks succeeded`);
} finally {
  if (browser) {
    browser.proc.kill('SIGKILL');
    await fs.rm(browser.userDataDir, { recursive: true, force: true }).catch(() => {});
  }
  server.close();
}

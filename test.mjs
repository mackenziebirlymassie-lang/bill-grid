/**
 * BILL-GRID v1.1.0 — Zero-Dependency Verification Suite
 * Run: node test.mjs
 */

import assert from 'node:assert/strict';
import {
  calculateDocumentTotals,
  computeTaxSummary,
  isDocumentOverdue,
  majorToMinor,
  minorToMajor,
  rescaleDocumentCurrency,
} from './js/calc.js';
import {
  deleteClient,
  generateNextDocumentNumber,
  getDefaultWorkspace,
  getEmptyWorkspace,
  isSafeImageDataUrl,
  localDateISO,
  normalizeWorkspace,
  saveWorkspace,
} from './js/store.js';
import {
  addMonthsISO,
  convertQuotationToInvoice,
  createCreditNoteFromInvoice,
  createDocumentRevision,
  deleteDraftDocument,
  duplicateQuotation,
  recordInvoicePayment,
  runRecurringTemplate,
  transitionDocumentStatus,
  voidAndDuplicateInvoice,
} from './js/state-machine.js';
import { buildAccountingCSV, buildMailtoHref, escapeCsvCell } from './js/export.js';
import { decryptWorkspacePayload, encryptWorkspacePayload, isEncryptedEnvelope } from './js/crypto.js';

// 1. Dual-layer VAT + WHT integer minor-unit math & fractional hours
{
  const doc = {
    currency: 'USD',
    lineItems: [{ quantity: 12.5, unitPriceMinor: majorToMinor(100, 'USD'), discountPercent: 0 }],
    documentDiscountType: 'fixed',
    documentDiscountMinor: 0,
    vatRatePercent: 11,
    whtRatePercent: 2,
    payments: [],
  };
  const t = calculateDocumentTotals(doc);
  assert.equal(t.grossSubtotalMinor, 125000);
  assert.equal(t.vatMinor, 13750);
  assert.equal(t.whtMinor, 2500);
  assert.equal(t.grossTotalMinor, 138750);
  assert.equal(t.netReceivableMinor, 136250);
}

// 2. Currency switch preserves major unit values (no 100x shift between USD and IDR)
{
  const draft = {
    currency: 'USD',
    lineItems: [{ unitPriceMinor: 100000 }],
    documentDiscountMinor: 5000,
  };
  rescaleDocumentCurrency(draft, 'IDR');
  assert.equal(draft.currency, 'IDR');
  assert.equal(draft.lineItems[0].unitPriceMinor, 1000);
  assert.equal(draft.documentDiscountMinor, 50);

  rescaleDocumentCurrency(draft, 'SGD');
  assert.equal(minorToMajor(draft.lineItems[0].unitPriceMinor, 'SGD'), 1000);
  assert.equal(minorToMajor(draft.documentDiscountMinor, 'SGD'), 50);
}

// 3. Local-clock date helper avoids UTC midnight off-by-one
{
  const localMidnightPlus30m = new Date(2026, 11, 12, 0, 30, 0);
  assert.equal(localDateISO(0, localMidnightPlus30m), '2026-12-12');
  assert.equal(localDateISO(14, localMidnightPlus30m), '2026-12-26');
}

// 4. Signature/QRIS URL sanitizer blocks XSS & SVG scripts, allows base64 PNG
{
  assert.equal(isSafeImageDataUrl('" onerror="alert(1)'), false);
  assert.equal(isSafeImageDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeImageDataUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), true);
}

// 5. QuotaExceededError in saveWorkspace returns { ok: false } instead of crashing
{
  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };
  const res = saveWorkspace(getDefaultWorkspace());
  assert.equal(res.ok, false);
  assert.ok(res.bytes > 0);
}

// 6. CSV formula injection guard
{
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-2+3,inc'), "\"'-2+3,inc\"");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell(-150.25), '-150.25');
}

// 7. Deterministic numbering collision avoidance & full document lifecycle
{
  const ws = getDefaultWorkspace();
  assert.equal(generateNextDocumentNumber(ws, 'invoice', '2026-12-11'), 'INV-202612-002');

  const quo = ws.documents.find((d) => d.type === 'quotation');
  const inv = convertQuotationToInvoice(ws, quo);
  assert.equal(inv.sourceQuotationId, quo.id);
  assert.equal(quo.convertedInvoiceId, inv.id);

  transitionDocumentStatus(inv, 'issued');
  const r1 = recordInvoicePayment(ws, inv, { amountMinor: 50000, method: 'Wire' });
  assert.equal(inv.status, 'partially_paid');
  assert.equal(r1.generatedReceipt, null);

  const r2 = recordInvoicePayment(ws, inv, { amountMinor: 97000, method: 'Wire', whtCertificateRef: 'WHT-02' });
  assert.equal(inv.status, 'paid');
  assert.ok(r2.generatedReceipt && r2.generatedReceipt.type === 'receipt');
}

// 8. Revisions (REV-01 -> REV-02) & Void-and-Duplicate clear payments/receipts
{
  const ws = getDefaultWorkspace();
  const paidInv = ws.documents.find((d) => d.id === 'doc_01');
  const rev1 = createDocumentRevision(ws, paidInv);
  assert.equal(rev1.number, 'INV-202612-001-REV-01');
  assert.equal(rev1.status, 'draft');
  assert.equal(rev1.payments.length, 0);
  assert.equal(rev1.receiptId, undefined);

  const rev2 = createDocumentRevision(ws, rev1);
  assert.equal(rev2.number, 'INV-202612-001-REV-02');

  const dup = voidAndDuplicateInvoice(ws, paidInv);
  assert.equal(paidInv.status, 'void');
  assert.equal(dup.status, 'draft');
  assert.equal(dup.payments.length, 0);
  assert.equal(dup.receiptId, undefined);
  assert.equal(dup.number, 'INV-202612-002');
}

// 9. Duplicate quotation, delete draft (and reject locked), & safe client deletion
{
  const ws = getDefaultWorkspace();
  const quo = ws.documents.find((d) => d.type === 'quotation');
  const quoCopy = duplicateQuotation(ws, quo);
  assert.equal(quoCopy.status, 'draft');
  assert.equal(quoCopy.convertedInvoiceId, undefined);

  assert.throws(() => deleteDraftDocument(ws, quo.id), /Draft/);
  assert.equal(deleteDraftDocument(ws, quoCopy.id), true);

  // Client cli_01 is used by issued doc_01 -> blocked; cli_02 linked to recurring -> blocked until unlinked
  ws.recurringTemplates.push({ id: 'rec_tmp', clientId: 'cli_02', nextRunDate: '2027-01-01', lineItems: [] });
  assert.equal(deleteClient(ws, 'cli_02').ok, false);
  ws.recurringTemplates = ws.recurringTemplates.filter((t) => t.id !== 'rec_tmp');
  assert.equal(deleteClient(ws, 'cli_01').ok, false);
  assert.equal(deleteClient(ws, 'cli_02').ok, true);
}

// 10. Overdue detection, Credit Note creation, Tax Summary netting & Filtered CSV
{
  const ws = getDefaultWorkspace();
  const inv = ws.documents.find((d) => d.id === 'doc_01');
  const overdueInv = { ...inv, id: 'doc_od', number: 'INV-202612-099', status: 'issued', dueDate: '2026-12-01', payments: [] };
  ws.documents.push(overdueInv);
  assert.equal(isDocumentOverdue(overdueInv, '2026-12-11'), true);
  assert.equal(isDocumentOverdue(inv, '2026-12-11'), false);

  const cn = createCreditNoteFromInvoice(ws, inv);
  assert.ok(cn.number.startsWith('CN-'));
  transitionDocumentStatus(cn, 'issued');

  const summary = computeTaxSummary(ws, { year: '2026' }, '2026-12-11');
  // doc_01 ($1500 paid) + doc_od ($1500 unpaid) - cn ($1500 credit) = $1500 taxable, $0 balance due!
  assert.equal(summary.byCurrency.USD.taxableBaseMinor, 150000);
  assert.equal(summary.byCurrency.USD.creditNoteCount, 1);
  assert.equal(summary.byCurrency.USD.balanceDueMinor, 0);

  const csv = buildAccountingCSV(ws, { status: 'overdue' }, '2026-12-11');
  assert.ok(csv.includes('INV-202612-099'));
  assert.ok(!csv.includes('INV-202612-001'));
}

// 11. Recurring template calendar-safe month step + FX snapshot + v1.0 normalization
{
  assert.equal(addMonthsISO('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsISO('2024-01-31', 1), '2024-02-29');

  const ws = getDefaultWorkspace();
  const genInv = runRecurringTemplate(ws, 'rec_01', '2027-01-01');
  assert.equal(genInv.status, 'draft');
  assert.equal(ws.recurringTemplates[0].nextRunDate, '2027-02-01');

  genInv.fxTargetCurrency = 'IDR';
  genInv.fxRate = 16000;
  const fxTotals = calculateDocumentTotals(genInv);
  assert.equal(fxTotals.fxSnapshot.taxableBaseMinor, 40000000);

  const v1 = normalizeWorkspace({
    issuer: { brandName: 'X', legalName: 'Y', bankDetails: { bankName: 'BCA', accountNumber: '1' } },
    clients: [],
    documents: [],
  });
  assert.equal(v1.issuer.bankAccounts.length, 1);
  assert.equal(v1.issuer.numbering.credit_note, 'CN-{YYYY}{MM}-{SEQ:03d}');
  assert.equal(getEmptyWorkspace(true, v1).documents.length, 0);
}

// 12. AES-GCM backup encryption round-trip, wrong passphrase failure & mailto builder
{
  const ws = getDefaultWorkspace();
  const enc = await encryptWorkspacePayload(ws, 'secret-pass-42');
  assert.equal(isEncryptedEnvelope(enc), true);

  const dec = await decryptWorkspacePayload(enc, 'secret-pass-42');
  assert.equal(dec.issuer.brandName, ws.issuer.brandName);
  await assert.rejects(() => decryptWorkspacePayload(enc, 'wrong-pass'), /Incorrect passphrase/);
  // Changing envelope.iterations changes derived key -> decryption must fail (proves envelope.iterations is honored)
  await assert.rejects(() => decryptWorkspacePayload({ ...enc, iterations: 50000 }, 'secret-pass-42'), /Incorrect passphrase/);

  const inv = ws.documents.find((d) => d.id === 'doc_01');
  const href = buildMailtoHref(inv, ws.clients[0], ws.issuer);
  assert.ok(href.startsWith('mailto:ap%40acmesystems.example?subject='));
  assert.ok(href.includes('INV-202612-001'));
}

console.log('PASS: 12/12 BILL-GRID checks succeeded');

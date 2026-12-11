/**
 * BILL-GRID v1.1.0 — Main Application Controller
 * (Workspace State, Sidebar Search/Sort, Split-Pane Editor & Live A4 Preview)
 */

import {
  CURRENCY_CONFIG,
  calculateDocumentTotals,
  formatMoney,
  isDocumentOverdue,
  majorToMinor,
  minorToMajor,
  rescaleDocumentCurrency,
} from './calc.js';
import {
  STORAGE_WARN_BYTES,
  generateId,
  generateNextDocumentNumber,
  isSafeImageDataUrl,
  loadWorkspace,
  localDateISO,
  saveWorkspace,
} from './store.js';
import {
  convertQuotationToInvoice,
  createCreditNoteFromInvoice,
  createDocumentRevision,
  deleteDraftDocument,
  duplicateQuotation,
  getDueRecurringTemplates,
  isDocumentLocked,
  transitionDocumentStatus,
  voidAndDuplicateInvoice,
} from './state-machine.js';
import {
  buildMailtoHref,
  exportWorkspaceJSON,
  parseWorkspaceJSON,
  printCurrentDocument,
} from './export.js';
import { initModals } from './modals.js';

let workspace = loadWorkspace();
let activeFilter = 'all';
let searchQuery = '';
let sortMode = 'newest';
let activeDocId = workspace.documents[0]?.id || null;

// DOM references
const docListEl = document.getElementById('doc-list');
const editorPaneEl = document.getElementById('editor-pane');
const a4SheetEl = document.getElementById('a4-sheet');
const a4ScaleWrapperEl = document.getElementById('a4-scale-wrapper');
const renderMsEl = document.getElementById('preview-render-ms');
const storageBannerEl = document.getElementById('storage-banner');
const storageBannerTextEl = document.getElementById('storage-banner-text');
const dueBadgeEl = document.getElementById('recurring-due-badge');
const sidebarSearchEl = document.getElementById('sidebar-search');
const sidebarSortEl = document.getElementById('sidebar-sort');

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getActiveDoc() {
  return workspace.documents.find((d) => d.id === activeDocId) || null;
}

function getSelectedBank(doc) {
  const accounts = workspace.issuer?.bankAccounts || [];
  if (doc?.bankAccountId) {
    const found = accounts.find((b) => b.id === doc.bankAccountId);
    if (found) return found;
  }
  return accounts[0] || workspace.issuer?.bankDetails || {};
}

function persistAndCheckQuota() {
  const { ok, bytes } = saveWorkspace(workspace);
  if (!ok) {
    storageBannerTextEl.textContent = 'STORAGE FULL: Browser quota exceeded — edits not saved. Backup JSON immediately.';
    storageBannerEl.classList.remove('hidden');
  } else if (bytes > STORAGE_WARN_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(2);
    storageBannerTextEl.textContent = `STORAGE WARNING: Workspace is ${mb} MB (> 3.5 MB). Export a JSON backup.`;
    storageBannerEl.classList.remove('hidden');
  } else {
    storageBannerEl.classList.add('hidden');
  }
}

let persistTimer = null;
function schedulePersistAndSidebar() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistAndCheckQuota();
    renderSidebar();
  }, 200);
}

function flushPendingPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
    persistAndCheckQuota();
  }
}
window.addEventListener('pagehide', flushPendingPersist);
window.addEventListener('beforeunload', flushPendingPersist);

/* ==========================================================================
   SIDEBAR DOCUMENT LIST & RECURRING DUE BADGE
   ========================================================================== */
function updateRecurringDueBadge() {
  const dueCount = getDueRecurringTemplates(workspace, localDateISO()).length;
  dueBadgeEl.textContent = String(dueCount);
  dueBadgeEl.classList.toggle('hidden', dueCount === 0);
}

function renderSidebar() {
  updateRecurringDueBadge();
  const today = localDateISO();
  const q = searchQuery.trim().toLowerCase();
  const clientMap = new Map(workspace.clients.map((c) => [c.id, c]));
  const totalsMap = new Map();
  const getTotals = (d) => {
    let t = totalsMap.get(d.id);
    if (!t) {
      t = calculateDocumentTotals(d);
      totalsMap.set(d.id, t);
    }
    return t;
  };

  let list = workspace.documents.filter((d) => {
    if (activeFilter !== 'all' && d.type !== activeFilter) return false;
    if (sortMode === 'overdue' && !isDocumentOverdue(d, today)) return false;
    if (sortMode === 'wht_pending' && !getTotals(d).whtCertPending) return false;
    if (q) {
      const clientName = (clientMap.get(d.clientId)?.name || '').toLowerCase();
      const num = (d.number || '').toLowerCase();
      if (!num.includes(q) && !clientName.includes(q)) return false;
    }
    return true;
  });

  if (sortMode === 'oldest') {
    list = [...list].sort((a, b) => (a.issueDate || '').localeCompare(b.issueDate || ''));
  } else if (sortMode === 'amount_desc') {
    const signedMajor = (d) => (d.type === 'credit_note' ? -1 : 1) * minorToMajor(getTotals(d).netReceivableMinor, d.currency);
    list = [...list].sort((a, b) => signedMajor(b) - signedMajor(a));
  } else {
    list = [...list].sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || ''));
  }

  if (list.length === 0) {
    docListEl.innerHTML = `<li style="padding:16px;color:var(--ink-muted);font-size:12px;">No matching documents.</li>`;
    return;
  }

  docListEl.innerHTML = list
    .map((doc) => {
      const client = clientMap.get(doc.clientId);
      const totals = getTotals(doc);
      const isActive = doc.id === activeDocId;
      const overdue = isDocumentOverdue(doc, today);
      const badgeClass = overdue ? 'overdue' : doc.status;
      const badgeText = overdue ? 'OVERDUE' : doc.status.replace('_', ' ');
      const whtBadge = totals.whtCertPending ? `<span class="wht-flag" title="WHT Certificate Pending">WHT CERT PENDING</span>` : '';
      const prefix = doc.type === 'credit_note' ? '-' : '';
      return `
        <li class="doc-item ${isActive ? 'active' : ''}" data-doc-id="${esc(doc.id)}">
          <div class="doc-item-top">
            <span class="doc-item-number">${esc(doc.number)}</span>
            <span class="badge badge-${esc(badgeClass)}">${esc(badgeText)}</span>
          </div>
          <div class="doc-item-client">${esc(client?.name || 'Unassigned Client')}</div>
          <div class="doc-item-bottom">
            <span class="mono">${esc(doc.issueDate)}</span>
            <span class="mono" style="font-weight:700;color:var(--ink-primary);">${prefix}${esc(formatMoney(totals.netReceivableMinor, doc.currency))}</span>
          </div>
          ${whtBadge ? `<div>${whtBadge}</div>` : ''}
        </li>
      `;
    })
    .join('');
}

/* ==========================================================================
   EDITOR PANE (LEFT 55%)
   ========================================================================== */
function renderEditor() {
  const doc = getActiveDoc();
  if (!doc) {
    editorPaneEl.innerHTML = `<div class="editor-section"><p>Select or create a Quotation or Invoice to begin.</p></div>`;
    return;
  }

  const today = localDateISO();
  const locked = isDocumentLocked(doc);
  const totals = calculateDocumentTotals(doc);
  const overdue = isDocumentOverdue(doc, today);
  const client = workspace.clients.find((c) => c.id === doc.clientId) || {};
  const dis = locked ? 'disabled' : '';

  let lifecycleBtns = '';
  if (doc.type === 'quotation') {
    if (doc.status === 'draft') {
      lifecycleBtns += `<button type="button" class="btn btn-primary btn-sm" data-action="transition" data-target="sent">Mark as Sent</button>`;
    } else if (doc.status === 'sent') {
      lifecycleBtns += `
        <button type="button" class="btn btn-primary btn-sm" data-action="transition" data-target="accepted">Accept</button>
        <button type="button" class="btn btn-sm" data-action="transition" data-target="declined">Decline</button>
        <button type="button" class="btn btn-sm" data-action="transition" data-target="expired">Expire</button>
      `;
    } else if (doc.status === 'accepted') {
      if (doc.convertedInvoiceId) {
        lifecycleBtns += `<button type="button" class="btn btn-sm" data-action="open-doc" data-doc-id="${esc(doc.convertedInvoiceId)}">Open Linked Invoice →</button>`;
      } else {
        lifecycleBtns += `<button type="button" class="btn btn-signal btn-sm" data-action="convert-to-invoice">1-Click Convert → Invoice</button>`;
      }
    }
    lifecycleBtns += `<button type="button" class="btn btn-sm" data-action="duplicate-quotation">Duplicate</button>`;
  } else if (doc.type === 'invoice') {
    if (doc.status === 'draft') {
      lifecycleBtns += `<button type="button" class="btn btn-primary btn-sm" data-action="transition" data-target="issued">Issue Invoice</button>`;
    } else if (doc.status === 'issued' || doc.status === 'partially_paid') {
      lifecycleBtns += `
        <button type="button" class="btn btn-signal btn-sm" data-action="open-payment-modal">Record Payment</button>
        <button type="button" class="btn btn-sm" data-action="void-duplicate">Void &amp; Duplicate</button>
        <button type="button" class="btn btn-sm" data-action="create-credit-note">Credit Note</button>
      `;
    } else if (doc.status === 'paid') {
      if (doc.receiptId) {
        lifecycleBtns += `<button type="button" class="btn btn-primary btn-sm" data-action="open-doc" data-doc-id="${esc(doc.receiptId)}">Open Tax Receipt →</button>`;
      }
      lifecycleBtns += `
        <button type="button" class="btn btn-sm" data-action="open-payment-modal">+ Log Payment / WHT</button>
        <button type="button" class="btn btn-sm" data-action="create-credit-note">Credit Note</button>
      `;
    }
  } else if (doc.type === 'credit_note') {
    if (doc.status === 'draft') {
      lifecycleBtns += `<button type="button" class="btn btn-primary btn-sm" data-action="transition" data-target="issued">Issue Credit Note</button>`;
    }
    if (doc.sourceInvoiceId) {
      lifecycleBtns += `<button type="button" class="btn btn-sm" data-action="open-doc" data-doc-id="${esc(doc.sourceInvoiceId)}">← Source Invoice</button>`;
    }
  } else if (doc.type === 'receipt' && doc.sourceInvoiceId) {
    lifecycleBtns += `<button type="button" class="btn btn-sm" data-action="open-doc" data-doc-id="${esc(doc.sourceInvoiceId)}">← Source Invoice</button>`;
  }

  if (locked && (doc.type === 'quotation' || doc.type === 'invoice')) {
    lifecycleBtns += `<button type="button" class="btn btn-sm" data-action="create-revision">Create Revision</button>`;
  }

  lifecycleBtns += `<a class="btn btn-sm" style="text-decoration:none;" href="${esc(buildMailtoHref(doc, client, workspace.issuer, totals))}">Email</a>`;

  if (!locked) {
    lifecycleBtns += `<button type="button" class="btn btn-sm" style="color:var(--accent-signal);border-color:var(--accent-signal);" data-action="delete-draft">Delete Draft</button>`;
  }

  const parentId = doc.revisedFromId || doc.duplicatedFromId;
  const parentDoc = parentId ? workspace.documents.find((d) => d.id === parentId) : null;
  const childRevs = workspace.documents.filter((d) => d.revisedFromId === doc.id);
  let lineageHtml = '';
  if (parentDoc || childRevs.length > 0) {
    const links = [];
    if (parentDoc) {
      links.push(`<button type="button" class="btn btn-sm" data-action="open-doc" data-doc-id="${esc(parentDoc.id)}">← Parent: ${esc(parentDoc.number)}</button>`);
    }
    for (const cr of childRevs) {
      links.push(`<button type="button" class="btn btn-sm" data-action="open-doc" data-doc-id="${esc(cr.id)}">→ ${esc(cr.number)}</button>`);
    }
    lineageHtml = `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">${links.join('')}</div>`;
  }

  const clientOptions = [
    `<option value="">— Select Client —</option>`,
    ...workspace.clients.map(
      (c) => `<option value="${esc(c.id)}" ${c.id === doc.clientId ? 'selected' : ''}>${esc(c.name)} (${esc(c.defaultCurrency)})</option>`
    ),
  ].join('');

  const currencyOptions = Object.keys(CURRENCY_CONFIG)
    .map((code) => `<option value="${code}" ${code === doc.currency ? 'selected' : ''}>${code}</option>`)
    .join('');

  const bankOptions = (workspace.issuer?.bankAccounts || [])
    .map((b) => `<option value="${esc(b.id)}" ${(doc.bankAccountId || workspace.issuer.bankAccounts[0]?.id) === b.id ? 'selected' : ''}>${esc(b.label || b.bankName)} (${esc(b.currency || '')})</option>`)
    .join('');

  const fxOptions = [
    `<option value="">None</option>`,
    ...Object.keys(CURRENCY_CONFIG)
      .filter((c) => c !== doc.currency)
      .map((c) => `<option value="${c}" ${doc.fxTargetCurrency === c ? 'selected' : ''}>${c}</option>`),
  ].join('');

  const catalogOptions = [
    `<option value="">+ Insert Catalog Item…</option>`,
    ...(workspace.catalog || []).map(
      (item) => `<option value="${esc(item.id)}">${esc(item.description)} (${esc(formatMoney(item.unitPriceMinor, item.currency))}/${esc(item.unit)})</option>`
    ),
  ].join('');

  const lineRowsHtml = doc.lineItems
    .map((li, idx) => {
      const sub = totals.computedLines[idx]?.lineSubtotalMinor ?? 0;
      const majorPrice = minorToMajor(li.unitPriceMinor, doc.currency);
      return `
        <tr data-line-id="${esc(li.id)}">
          <td><input type="text" data-line-field="description" value="${esc(li.description)}" placeholder="Service description" ${dis} /></td>
          <td style="width:62px;"><input type="number" step="any" min="0" class="num-input" data-line-field="quantity" value="${li.quantity}" ${dis} /></td>
          <td style="width:64px;"><input type="text" data-line-field="unit" value="${esc(li.unit || 'hrs')}" ${dis} /></td>
          <td style="width:96px;"><input type="number" step="any" min="0" class="num-input" data-line-field="unitPriceMajor" value="${majorPrice}" ${dis} /></td>
          <td style="width:54px;"><input type="number" step="any" min="0" max="100" class="num-input" data-line-field="discountPercent" value="${li.discountPercent || 0}" ${dis} /></td>
          <td class="num mono" style="width:92px;font-weight:600;">${esc(formatMoney(sub, doc.currency))}</td>
          <td style="width:76px;text-align:right;white-space:nowrap;">
            ${
              !locked
                ? `<span class="line-order-btns">
                    <button type="button" class="btn btn-icon btn-sm" data-action="move-line-up" data-line-id="${esc(li.id)}" ${idx === 0 ? 'disabled' : ''} title="Move up">↑</button>
                    <button type="button" class="btn btn-icon btn-sm" data-action="move-line-down" data-line-id="${esc(li.id)}" ${idx === doc.lineItems.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
                    <button type="button" class="btn btn-icon btn-sm" data-action="remove-line" data-line-id="${esc(li.id)}" title="Remove">×</button>
                  </span>`
                : ''
            }
          </td>
        </tr>
      `;
    })
    .join('');

  let paymentsHtml = '';
  if (doc.type === 'invoice' || doc.type === 'receipt') {
    const payRows = (doc.payments || [])
      .map(
        (p) => `
        <div class="payment-row">
          <div>
            <strong class="mono">${esc(p.date)}</strong> — ${esc(p.method)} ${p.reference ? `(<span class="mono">${esc(p.reference)}</span>)` : ''}
            <div style="color:var(--ink-secondary);margin-top:2px;">
              WHT Cert: ${
                p.whtCertificateRef
                  ? `<strong class="mono">${esc(p.whtCertificateRef)}</strong> (${esc(p.whtCertificateDate || 'logged')})`
                  : `<span style="color:var(--accent-signal);">Not logged</span>`
              }
            </div>
          </div>
          <div style="text-align:right;">
            <div class="mono" style="font-weight:700;">${esc(formatMoney(p.amountMinor, doc.currency))}</div>
            ${
              doc.type === 'invoice' && !p.whtCertificateRef && totals.hasWht
                ? `<button type="button" class="btn btn-sm" style="margin-top:4px;" data-action="log-wht-cert" data-payment-id="${esc(p.id)}">Log WHT Cert</button>`
                : ''
            }
          </div>
        </div>
      `
      )
      .join('');

    paymentsHtml = `
      <div class="editor-section">
        <div class="section-header">
          <span class="section-title">Settlements &amp; Withholding Certificates</span>
          <span class="mono" style="font-size:11px;">Paid: ${esc(formatMoney(totals.amountPaidMinor, doc.currency))} | Due: ${esc(formatMoney(totals.balanceDueMinor, doc.currency))}</span>
        </div>
        ${payRows || '<p style="font-size:12px;color:var(--ink-muted);">No payments recorded yet.</p>'}
      </div>
    `;
  }

  editorPaneEl.innerHTML = `
    <div class="lifecycle-bar">
      <div>
        <span class="mono" style="font-weight:800;font-size:15px;">${esc(doc.number)}</span>
        <span class="badge badge-${esc(overdue ? 'overdue' : doc.status)}" style="margin-left:8px;">${esc(overdue ? 'OVERDUE' : doc.status.replace('_', ' '))}</span>
      </div>
      <div class="lifecycle-actions">${lifecycleBtns}</div>
    </div>
    ${lineageHtml}
    ${
      locked
        ? `<div class="lock-notice">
            <span><strong>IMMUTABLE RECORD:</strong> Line items and tax rates are locked after issue. Create a revision or void &amp; duplicate to make changes.</span>
          </div>`
        : ''
    }

    <div class="editor-section">
      <div class="section-header"><span class="section-title">Document Metadata</span></div>
      <div class="form-grid-3" style="margin-bottom:12px;">
        <div>
          <label class="field-label">Client</label>
          <select id="field-clientId" ${dis}>${clientOptions}</select>
        </div>
        <div>
          <label class="field-label">Currency</label>
          <select id="field-currency" ${dis}>${currencyOptions}</select>
        </div>
        <div>
          <label class="field-label">Payment Account</label>
          <select id="field-bankAccountId" ${dis}>${bankOptions}</select>
        </div>
      </div>
      <div class="form-grid-3">
        <div>
          <label class="field-label">Document Number</label>
          <input type="text" id="field-number" class="mono" value="${esc(doc.number)}" ${dis} />
        </div>
        <div>
          <label class="field-label">Issue Date</label>
          <input type="date" id="field-issueDate" value="${esc(doc.issueDate)}" ${dis} />
        </div>
        <div>
          <label class="field-label">${doc.type === 'quotation' ? 'Valid Until' : 'Due Date'}</label>
          <input type="date" id="field-dueDate" value="${esc(doc.dueDate)}" ${dis} />
        </div>
      </div>
    </div>

    <div class="editor-section">
      <div class="section-header">
        <span class="section-title">Line Items</span>
        <div style="display:flex;gap:8px;align-items:center;">
          ${!locked && (workspace.catalog || []).length ? `<select id="select-insert-catalog" style="width:auto;padding:3px 6px;font-size:11px;">${catalogOptions}</select>` : ''}
          ${!locked ? `<button type="button" class="btn btn-sm" data-action="add-line">+ Add Line</button>` : ''}
        </div>
      </div>
      <table class="line-items-table">
        <thead>
          <tr>
            <th>Description</th>
            <th class="num">Qty</th>
            <th>Unit</th>
            <th class="num">Unit Price</th>
            <th class="num">Disc %</th>
            <th class="num">Subtotal</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${lineRowsHtml}</tbody>
      </table>
    </div>

    <div class="editor-section">
      <div class="section-header"><span class="section-title">Discount, Dual-Layer Tax &amp; FX Snapshot</span></div>
      ${
        !locked
          ? `<div class="preset-bar">
              <span class="mono" style="font-size:10px;color:var(--ink-secondary);">TAX PRESETS:</span>
              <button type="button" class="btn btn-sm" data-action="tax-preset" data-vat="11">PPN 11%</button>
              <button type="button" class="btn btn-sm" data-action="tax-preset" data-vat="12">PPN 12%</button>
              <button type="button" class="btn btn-sm" data-action="tax-preset" data-wht="2">PPh 23 2%</button>
              <button type="button" class="btn btn-sm" data-action="tax-preset" data-vat="9">GST 9%</button>
              <button type="button" class="btn btn-sm" data-action="tax-preset" data-vat="0" data-wht="0">Exempt 0%</button>
            </div>`
          : ''
      }
      <div class="form-grid-4">
        <div>
          <label class="field-label">Discount Mode</label>
          <select id="field-docDiscountType" ${dis}>
            <option value="fixed" ${doc.documentDiscountType !== 'percent' ? 'selected' : ''}>Fixed (${esc(doc.currency)})</option>
            <option value="percent" ${doc.documentDiscountType === 'percent' ? 'selected' : ''}>Percent (%)</option>
          </select>
        </div>
        <div>
          <label class="field-label">Discount Value</label>
          <input type="number" step="any" min="0" class="num-input" id="field-docDiscountVal"
            value="${doc.documentDiscountType === 'percent' ? (doc.documentDiscountRatePercent || 0) : minorToMajor(doc.documentDiscountMinor || 0, doc.currency)}" ${dis} />
        </div>
        <div>
          <label class="field-label">Output VAT / PPN (%)</label>
          <input type="number" step="any" min="0" max="100" class="num-input" id="field-vatRate" value="${doc.vatRatePercent || 0}" ${dis} />
        </div>
        <div>
          <label class="field-label">Withholding / PPh (%)</label>
          <input type="number" step="any" min="0" max="100" class="num-input" id="field-whtRate" value="${doc.whtRatePercent || 0}" ${dis} />
        </div>
      </div>
      <div class="form-grid-2" style="margin-top:12px;">
        <div>
          <label class="field-label">FX Reporting Equivalent</label>
          <select id="field-fxTargetCurrency" ${dis}>${fxOptions}</select>
        </div>
        <div>
          <label class="field-label">Exchange Rate (1 ${esc(doc.currency)} = ?)</label>
          <input type="number" step="any" min="0" class="num-input" id="field-fxRate" value="${doc.fxRate || ''}" placeholder="e.g. 16000" ${dis} />
        </div>
      </div>
      <div style="margin-top:12px;">
        <label class="field-label">Notes / Terms</label>
        <textarea id="field-notes" rows="2" ${dis}>${esc(doc.notes || '')}</textarea>
      </div>
    </div>

    ${paymentsHtml}
  `;
}

/* ==========================================================================
   LIVE A4 PAPER PREVIEW (RIGHT 45%, < 16ms)
   ========================================================================== */
function renderA4Preview() {
  const t0 = performance.now();
  const doc = getActiveDoc();
  if (!doc) {
    a4SheetEl.innerHTML = '';
    return;
  }

  const issuer = workspace.issuer;
  const bank = getSelectedBank(doc);
  const client = workspace.clients.find((c) => c.id === doc.clientId) || {};
  const totals = calculateDocumentTotals(doc);
  const overdue = isDocumentOverdue(doc, localDateISO());
  const typeTitles = {
    quotation: 'QUOTATION',
    invoice: 'INVOICE',
    receipt: 'TAX & PAYMENT RECEIPT',
    credit_note: 'CREDIT NOTE',
  };
  const neg = totals.isCreditNote ? '-' : '';
  const deductionSign = totals.isCreditNote ? '+' : '-';

  const linesHtml = totals.computedLines
    .map(
      (li, idx) => `
      <tr>
        <td class="mono" style="width:24px;color:#555;">${String(idx + 1).padStart(2, '0')}</td>
        <td>${esc(li.description)}</td>
        <td class="num">${li.quantity} ${esc(li.unit || '')}</td>
        <td class="num">${esc(formatMoney(li.unitPriceMinor, doc.currency))}</td>
        <td class="num">${li.discountPercent ? `${li.discountPercent}%` : '—'}</td>
        <td class="num" style="font-weight:600;">${neg}${esc(formatMoney(li.lineSubtotalMinor, doc.currency))}</td>
      </tr>
    `
    )
    .join('');

  const taxScheduleHtml = totals.hasTax
    ? `
      <div class="tax-schedule-box">
        <h5>Tax Reconciliation Schedule</h5>
        <table class="totals-table">
          <tr><td>Taxable Base (DPP)</td><td>${neg}${esc(formatMoney(totals.taxableBaseMinor, doc.currency))}</td></tr>
          ${totals.vatMinor > 0 ? `<tr><td>Output Tax / VAT (${totals.vatRatePercent}%)</td><td>${totals.isCreditNote ? '-' : '+'}${esc(formatMoney(totals.vatMinor, doc.currency))}</td></tr>` : ''}
          ${totals.whtMinor > 0 ? `<tr><td>${totals.isCreditNote ? 'WHT Reversal' : 'Withholding Tax / WHT'} (${totals.whtRatePercent}%)</td><td>${deductionSign}${esc(formatMoney(totals.whtMinor, doc.currency))}</td></tr>` : ''}
        </table>
      </div>
    `
    : `
      <div class="tax-schedule-box" style="border-style:dashed;color:#444;">
        <h5>Notes &amp; Remarks</h5>
        <p>${esc(doc.notes || 'No additional remarks.')}</p>
      </div>
    `;

  const fxHtml = totals.fxSnapshot
    ? `
      <div class="fx-box">
        <strong>FX REPORTING EQUIVALENT (${esc(totals.fxSnapshot.targetCurrency)} @ ${totals.fxSnapshot.rate})</strong><br/>
        Taxable: ${neg}${esc(formatMoney(totals.fxSnapshot.taxableBaseMinor, totals.fxSnapshot.targetCurrency))}
        ${totals.fxSnapshot.vatMinor > 0 ? ` • VAT: ${neg}${esc(formatMoney(totals.fxSnapshot.vatMinor, totals.fxSnapshot.targetCurrency))}` : ''}
        • Net: ${neg}${esc(formatMoney(totals.fxSnapshot.netReceivableMinor, totals.fxSnapshot.targetCurrency))}
      </div>
    `
    : '';

  let paymentSummaryRows = '';
  if (doc.type === 'invoice' && totals.amountPaidMinor > 0) {
    paymentSummaryRows = `
      <tr><td>Amount Paid</td><td>-${esc(formatMoney(totals.amountPaidMinor, doc.currency))}</td></tr>
      <tr class="total-row"><td>Balance Due</td><td>${esc(formatMoney(totals.balanceDueMinor, doc.currency))}</td></tr>
    `;
  } else if (doc.type === 'receipt') {
    const lastPay = (doc.payments || [])[doc.payments.length - 1];
    paymentSummaryRows = `
      <tr><td>Total Settled (${esc(lastPay?.method || 'Transfer')})</td><td>${esc(formatMoney(totals.amountPaidMinor, doc.currency))}</td></tr>
    `;
  }

  const qrisHtml = isSafeImageDataUrl(issuer.qrisDataUrl)
    ? `
      <div class="qris-box">
        <img src="${esc(issuer.qrisDataUrl)}" alt="Payment QR" class="qris-img" />
        <div>SCAN TO PAY</div>
      </div>
    `
    : '<div></div>';

  a4SheetEl.innerHTML = `
    <div class="doc-header">
      <div>
        <div class="doc-brand-name">${esc(issuer.brandName)}</div>
        <div class="doc-issuer-meta">
          <div>${esc(issuer.legalName)}</div>
          ${issuer.taxId ? `<div class="mono">TAX ID: ${esc(issuer.taxId)}</div>` : ''}
          <div>${esc(issuer.address)}</div>
          <div>${esc(issuer.email)}</div>
        </div>
      </div>
      <div class="doc-type-block">
        <div class="doc-type-label">${typeTitles[doc.type] || 'DOCUMENT'}</div>
        <div class="doc-number-print">${esc(doc.number)}</div>
        <div class="doc-status-stamp">${esc(overdue ? 'OVERDUE' : doc.status.replace('_', ' '))}</div>
      </div>
    </div>

    <div class="doc-meta-grid">
      <div class="doc-meta-box">
        <h4>Bill To</h4>
        <div style="font-weight:700;font-size:10pt;">${esc(client.name || '—')}</div>
        ${client.contact ? `<div>Attn: ${esc(client.contact)}</div>` : ''}
        ${client.taxId ? `<div class="mono" style="font-size:8pt;">TAX ID: ${esc(client.taxId)}</div>` : ''}
        <div style="font-size:8.5pt;color:#333;">${esc(client.address || '')}</div>
        <div style="font-size:8.5pt;color:#333;">${esc(client.email || '')}</div>
      </div>
      <div class="doc-meta-box">
        <h4>Document Details</h4>
        <table class="doc-dates-table">
          <tr><td>Issue Date</td><td>${esc(doc.issueDate)}</td></tr>
          <tr><td>${doc.type === 'quotation' ? 'Valid Until' : doc.type === 'receipt' ? 'Settlement Date' : 'Due Date'}</td><td>${esc(doc.dueDate)}</td></tr>
          <tr><td>Currency</td><td>${esc(doc.currency)}</td></tr>
          ${doc.sourceQuotationId ? `<tr><td>Ref Quotation</td><td>${esc(workspace.documents.find((d) => d.id === doc.sourceQuotationId)?.number || '')}</td></tr>` : ''}
          ${doc.sourceInvoiceId ? `<tr><td>Ref Invoice</td><td>${esc(workspace.documents.find((d) => d.id === doc.sourceInvoiceId)?.number || '')}</td></tr>` : ''}
          ${doc.revisedFromId ? `<tr><td>Revised From</td><td>${esc(workspace.documents.find((d) => d.id === doc.revisedFromId)?.number || '')}</td></tr>` : ''}
        </table>
      </div>
    </div>

    <table class="print-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Description</th>
          <th class="num">Qty</th>
          <th class="num">Unit Price</th>
          <th class="num">Disc</th>
          <th class="num">Amount</th>
        </tr>
      </thead>
      <tbody>${linesHtml}</tbody>
    </table>

    <div class="doc-summary-grid">
      <div>${taxScheduleHtml}${fxHtml}</div>
      <div>
        <table class="totals-table">
          <tr><td>Gross Subtotal</td><td>${neg}${esc(formatMoney(totals.grossSubtotalMinor, doc.currency))}</td></tr>
          ${totals.documentDiscountMinor > 0 ? `<tr><td>Document Discount</td><td>${deductionSign}${esc(formatMoney(totals.documentDiscountMinor, doc.currency))}</td></tr>` : ''}
          ${totals.hasTax ? `<tr><td>Taxable Base</td><td>${neg}${esc(formatMoney(totals.taxableBaseMinor, doc.currency))}</td></tr>` : ''}
          ${totals.vatMinor > 0 ? `<tr><td>Output Tax / VAT (${totals.vatRatePercent}%)</td><td>${totals.isCreditNote ? '-' : '+'}${esc(formatMoney(totals.vatMinor, doc.currency))}</td></tr>` : ''}
          <tr class="total-row"><td>${totals.isCreditNote ? 'Gross Credit Total' : 'Gross Total'}</td><td>${neg}${esc(formatMoney(totals.grossTotalMinor, doc.currency))}</td></tr>
          ${totals.whtMinor > 0 ? `<tr><td>${totals.isCreditNote ? 'WHT Reversal' : 'Less: Withholding Tax'} (${totals.whtRatePercent}%)</td><td>${deductionSign}${esc(formatMoney(totals.whtMinor, doc.currency))}</td></tr>` : ''}
          <tr class="net-row"><td>${totals.isCreditNote ? 'Net Credit Adjustment' : 'Net Cash Receivable'}</td><td>${neg}${esc(formatMoney(totals.netReceivableMinor, doc.currency))}</td></tr>
          ${paymentSummaryRows}
        </table>
      </div>
    </div>

    ${totals.hasTax && doc.notes ? `<div style="margin-top:12px;font-size:8pt;color:#333;"><strong>Notes:</strong> ${esc(doc.notes)}</div>` : ''}

    <div class="doc-footer-grid">
      <div class="bank-box">
        <h5>Payment Instructions</h5>
        <div><strong>Bank:</strong> ${esc(bank.bankName || '')}</div>
        <div><strong>Account No:</strong> <span class="mono">${esc(bank.accountNumber || '')}</span></div>
        <div><strong>Account Holder:</strong> ${esc(bank.accountHolder || '')}</div>
        ${bank.swiftCode ? `<div><strong>SWIFT / BI-FAST:</strong> <span class="mono">${esc(bank.swiftCode)}</span></div>` : ''}
      </div>
      ${qrisHtml}
      <div class="signature-box">
        <div>Authorized Signature</div>
        ${isSafeImageDataUrl(issuer.signatureDataUrl) ? `<img src="${esc(issuer.signatureDataUrl)}" alt="Signature" class="signature-img" />` : `<div class="signature-line"></div>`}
        <div style="font-weight:700;">${esc(issuer.legalName)}</div>
        <div style="color:#555;">${esc(issuer.brandName)}</div>
      </div>
    </div>
  `;

  scaleA4Preview();
  const elapsed = (performance.now() - t0).toFixed(1);
  renderMsEl.textContent = `${elapsed} ms`;
}

function scaleA4Preview() {
  const containerWidth = a4ScaleWrapperEl.clientWidth;
  const a4PxWidth = 794;
  const scale = Math.min(1, (containerWidth - 8) / a4PxWidth);
  a4SheetEl.style.transform = `scale(${scale})`;
  a4SheetEl.style.marginBottom = `${-(a4SheetEl.offsetHeight * (1 - scale))}px`;
}

function renderAll() {
  renderSidebar();
  renderEditor();
  renderA4Preview();
}

const modals = initModals({
  getWorkspace: () => workspace,
  setWorkspace: (ws) => { workspace = ws; },
  getActiveDoc,
  setActiveDocId: (id) => { activeDocId = id; },
  esc,
  persistAndCheckQuota,
  renderAll,
  renderEditor,
  updateRecurringDueBadge,
});

/* ==========================================================================
   DOCUMENT CREATION
   ========================================================================== */
function createNewDocument(type) {
  const defaultClient = workspace.clients[0];
  const currency = defaultClient?.defaultCurrency || 'USD';
  const termsDays = defaultClient?.defaultPaymentTermsDays ?? 14;
  const today = localDateISO();
  const due = localDateISO(termsDays);
  const matchingBank = (workspace.issuer?.bankAccounts || []).find((b) => b.currency === currency)
    || workspace.issuer?.bankAccounts?.[0];

  const doc = {
    id: generateId('doc'),
    type,
    number: generateNextDocumentNumber(workspace, type, today),
    status: 'draft',
    clientId: defaultClient?.id || '',
    currency,
    bankAccountId: matchingBank?.id || '',
    fxTargetCurrency: '',
    fxRate: 0,
    issueDate: today,
    dueDate: due,
    lineItems: [
      {
        id: generateId('li'),
        description: 'Software Engineering Consulting',
        quantity: 1,
        unit: 'project',
        unitPriceMinor: majorToMinor(1000, currency),
        discountPercent: 0,
      },
    ],
    documentDiscountType: 'fixed',
    documentDiscountMinor: 0,
    documentDiscountRatePercent: 0,
    vatRatePercent: 0,
    whtRatePercent: 0,
    payments: [],
    notes: type === 'quotation' ? 'Valid for 14 days from issue date.' : 'Thank you for your business.',
  };

  workspace.documents.unshift(doc);
  activeDocId = doc.id;
  persistAndCheckQuota();
  renderAll();
}

/* ==========================================================================
   TOPBAR, SIDEBAR & KEYBOARD LISTENERS
   ========================================================================== */
window.addEventListener('resize', scaleA4Preview);

document.getElementById('btn-new-quotation').addEventListener('click', () => createNewDocument('quotation'));
document.getElementById('btn-new-invoice').addEventListener('click', () => createNewDocument('invoice'));
document.getElementById('btn-print-doc').addEventListener('click', () => {
  printCurrentDocument(getActiveDoc()?.number || 'BILL-GRID');
});

async function handleEncryptedBackup() {
  const pass = prompt('Optional encryption passphrase (leave blank for plain JSON backup):');
  if (pass === null) return;
  try {
    await exportWorkspaceJSON(workspace, pass);
  } catch (err) {
    alert(`Backup failed: ${err.message}`);
  }
}
document.getElementById('btn-export-json').addEventListener('click', handleEncryptedBackup);
document.getElementById('btn-banner-backup').addEventListener('click', handleEncryptedBackup);

document.getElementById('input-import-json').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const imported = await parseWorkspaceJSON(file, () => prompt('This backup is encrypted. Enter passphrase:'));
    workspace = imported;
    activeDocId = workspace.documents[0]?.id || null;
    persistAndCheckQuota();
    renderAll();
  } catch (err) {
    alert(`Restore failed: ${err.message}`);
  }
  e.target.value = '';
});

sidebarSearchEl.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderSidebar();
});
sidebarSortEl.addEventListener('change', (e) => {
  sortMode = e.target.value;
  renderSidebar();
});

document.querySelectorAll('.filter-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    activeFilter = tab.dataset.filter;
    renderSidebar();
  });
});

docListEl.addEventListener('click', (e) => {
  const item = e.target.closest('.doc-item');
  if (!item) return;
  flushPendingPersist();
  activeDocId = item.dataset.docId;
  renderAll();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    modals.closeAllModals();
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    printCurrentDocument(getActiveDoc()?.number || 'BILL-GRID');
  } else if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    sidebarSearchEl.focus();
    sidebarSearchEl.select();
  } else if (e.altKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    createNewDocument('invoice');
  } else if (e.altKey && e.key.toLowerCase() === 'q') {
    e.preventDefault();
    createNewDocument('quotation');
  }
});

/* ==========================================================================
   EDITOR INPUT, CHANGE & ACTION DELEGATION
   ========================================================================== */
editorPaneEl.addEventListener('input', (e) => {
  const doc = getActiveDoc();
  if (!doc || isDocumentLocked(doc)) return;

  const target = e.target;
  const lineRow = target.closest('tr[data-line-id]');
  if (lineRow) {
    const li = doc.lineItems.find((x) => x.id === lineRow.dataset.lineId);
    if (!li) return;
    const field = target.dataset.lineField;
    if (field === 'description' || field === 'unit') {
      li[field] = target.value;
    } else if (field === 'quantity' || field === 'discountPercent') {
      li[field] = Number(target.value) || 0;
    } else if (field === 'unitPriceMajor') {
      li.unitPriceMinor = majorToMinor(target.value, doc.currency);
    }
    const totals = calculateDocumentTotals(doc);
    const idx = doc.lineItems.indexOf(li);
    const subCell = lineRow.querySelector('td.num.mono');
    if (subCell && totals.computedLines[idx]) {
      subCell.textContent = formatMoney(totals.computedLines[idx].lineSubtotalMinor, doc.currency);
    }
  } else {
    switch (target.id) {
      case 'field-number': doc.number = target.value; break;
      case 'field-issueDate': doc.issueDate = target.value; break;
      case 'field-dueDate': doc.dueDate = target.value; break;
      case 'field-notes': doc.notes = target.value; break;
      case 'field-vatRate': doc.vatRatePercent = Number(target.value) || 0; break;
      case 'field-whtRate': doc.whtRatePercent = Number(target.value) || 0; break;
      case 'field-fxRate': doc.fxRate = Number(target.value) || 0; break;
      case 'field-docDiscountVal':
        if (doc.documentDiscountType === 'percent') {
          doc.documentDiscountRatePercent = Number(target.value) || 0;
        } else {
          doc.documentDiscountMinor = majorToMinor(target.value, doc.currency);
        }
        break;
      default: return;
    }
  }

  renderA4Preview();
  schedulePersistAndSidebar();
});

editorPaneEl.addEventListener('change', (e) => {
  const doc = getActiveDoc();
  if (!doc || isDocumentLocked(doc)) return;
  const target = e.target;

  if (target.id === 'field-clientId') {
    doc.clientId = target.value;
    const client = workspace.clients.find((c) => c.id === doc.clientId);
    if (client) rescaleDocumentCurrency(doc, client.defaultCurrency);
  } else if (target.id === 'field-currency') {
    rescaleDocumentCurrency(doc, target.value);
  } else if (target.id === 'field-bankAccountId') {
    doc.bankAccountId = target.value;
  } else if (target.id === 'field-docDiscountType') {
    doc.documentDiscountType = target.value;
  } else if (target.id === 'field-fxTargetCurrency') {
    doc.fxTargetCurrency = target.value;
  } else if (target.id === 'select-insert-catalog') {
    const catItem = (workspace.catalog || []).find((c) => c.id === target.value);
    if (catItem) {
      const priceMinor = catItem.currency === doc.currency
        ? catItem.unitPriceMinor
        : majorToMinor(minorToMajor(catItem.unitPriceMinor, catItem.currency), doc.currency);
      doc.lineItems.push({
        id: generateId('li'),
        description: catItem.description,
        quantity: 1,
        unit: catItem.unit || 'hrs',
        unitPriceMinor: priceMinor,
        discountPercent: catItem.discountPercent || 0,
      });
    }
  } else {
    return;
  }

  persistAndCheckQuota();
  renderAll();
});

editorPaneEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const doc = getActiveDoc();
  if (!doc) return;

  const action = btn.dataset.action;
  try {
    if (action === 'add-line') {
      doc.lineItems.push({
        id: generateId('li'),
        description: '',
        quantity: 1,
        unit: 'hrs',
        unitPriceMinor: 0,
        discountPercent: 0,
      });
    } else if (action === 'remove-line') {
      doc.lineItems = doc.lineItems.filter((li) => li.id !== btn.dataset.lineId);
    } else if (action === 'move-line-up' || action === 'move-line-down') {
      const idx = doc.lineItems.findIndex((li) => li.id === btn.dataset.lineId);
      const swap = action === 'move-line-up' ? idx - 1 : idx + 1;
      if (idx >= 0 && swap >= 0 && swap < doc.lineItems.length) {
        [doc.lineItems[idx], doc.lineItems[swap]] = [doc.lineItems[swap], doc.lineItems[idx]];
      }
    } else if (action === 'tax-preset') {
      if (btn.dataset.vat !== undefined) doc.vatRatePercent = Number(btn.dataset.vat);
      if (btn.dataset.wht !== undefined) doc.whtRatePercent = Number(btn.dataset.wht);
    } else if (action === 'transition') {
      transitionDocumentStatus(doc, btn.dataset.target);
    } else if (action === 'convert-to-invoice') {
      activeDocId = convertQuotationToInvoice(workspace, doc).id;
    } else if (action === 'duplicate-quotation') {
      activeDocId = duplicateQuotation(workspace, doc).id;
    } else if (action === 'create-credit-note') {
      activeDocId = createCreditNoteFromInvoice(workspace, doc).id;
    } else if (action === 'create-revision') {
      activeDocId = createDocumentRevision(workspace, doc).id;
    } else if (action === 'void-duplicate') {
      activeDocId = voidAndDuplicateInvoice(workspace, doc).id;
    } else if (action === 'delete-draft') {
      deleteDraftDocument(workspace, doc.id);
      activeDocId = workspace.documents[0]?.id || null;
    } else if (action === 'open-doc') {
      activeDocId = btn.dataset.docId;
    } else if (action === 'open-payment-modal') {
      modals.openPaymentModal(doc);
      return;
    } else if (action === 'log-wht-cert') {
      const pay = (doc.payments || []).find((p) => p.id === btn.dataset.paymentId);
      if (pay) {
        const ref = prompt('Enter WHT Certificate Reference (e.g. Bukti Potong / Form 1099):');
        if (ref && ref.trim()) {
          pay.whtCertificateRef = ref.trim();
          pay.whtCertificateDate = localDateISO();
          if (doc.receiptId) {
            const rct = workspace.documents.find((d) => d.id === doc.receiptId);
            if (rct) rct.payments = JSON.parse(JSON.stringify(doc.payments));
          }
        }
      }
    }
    persistAndCheckQuota();
    renderAll();
  } catch (err) {
    alert(err.message);
  }
});

// Register Service Worker for offline PWA support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Initial render
persistAndCheckQuota();
renderAll();

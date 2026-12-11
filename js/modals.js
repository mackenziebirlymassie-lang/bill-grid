/**
 * BILL-GRID v1.1.0 — Modal Controllers
 * (Issuer Profile, Client Directory, Service Catalog, Recurring Templates, Tax Summary/CSV, Payments)
 */

import {
  calculateDocumentTotals,
  computeTaxSummary,
  formatMoney,
  majorToMinor,
  minorToMajor,
} from './calc.js';
import {
  compressSignatureImage,
  deleteClient,
  generateId,
  getEmptyWorkspace,
  isSafeImageDataUrl,
  localDateISO,
} from './store.js';
import {
  getDueRecurringTemplates,
  recordInvoicePayment,
  runRecurringTemplate,
} from './state-machine.js';
import { exportAccountingCSV } from './export.js';

export function initModals(ctx) {
  const {
    getWorkspace,
    setWorkspace,
    getActiveDoc,
    setActiveDocId,
    esc,
    persistAndCheckQuota,
    renderAll,
    renderEditor,
    updateRecurringDueBadge,
  } = ctx;

  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }
  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }
  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  /* ========================================================================
     1. ISSUER PROFILE, BANK ACCOUNTS, QRIS & RESET (Isolated Draft on Open)
     ======================================================================== */
  let issuerDraft = null;

  function renderBankAccountsList() {
    const listEl = document.getElementById('iss-banks-list');
    const banks = issuerDraft?.bankAccounts || [];
    listEl.innerHTML = banks
      .map(
        (b) => `
        <div class="payment-row">
          <div>
            <strong>${esc(b.label || b.bankName)}</strong> <span class="badge badge-draft">${esc(b.currency || '')}</span>
            <div class="mono" style="font-size:11px;color:var(--ink-secondary);">${esc(b.bankName)} • ${esc(b.accountNumber)} (${esc(b.swiftCode || 'Local')})</div>
          </div>
          ${banks.length > 1 ? `<button type="button" class="btn btn-sm" data-del-bank="${esc(b.id)}">Remove</button>` : ''}
        </div>
      `
      )
      .join('');
  }

  function renderIssuerMediaPreviews() {
    const sigBox = document.getElementById('iss-sig-preview');
    const sigUrl = issuerDraft?.signatureDataUrl || '';
    sigBox.innerHTML = isSafeImageDataUrl(sigUrl)
      ? `<img src="${esc(sigUrl)}" alt="Signature preview" class="signature-img" style="margin:4px 0;" />`
      : '';

    const qrisBox = document.getElementById('iss-qris-preview');
    const qrisUrl = issuerDraft?.qrisDataUrl || '';
    qrisBox.innerHTML = isSafeImageDataUrl(qrisUrl)
      ? `<img src="${esc(qrisUrl)}" alt="QRIS preview" class="qris-img" style="margin:4px 0;" />`
      : '';
  }

  document.getElementById('btn-open-issuer').addEventListener('click', () => {
    issuerDraft = JSON.parse(JSON.stringify(getWorkspace().issuer));
    document.getElementById('iss-brand').value = issuerDraft.brandName || '';
    document.getElementById('iss-legal').value = issuerDraft.legalName || '';
    document.getElementById('iss-taxid').value = issuerDraft.taxId || '';
    document.getElementById('iss-email').value = issuerDraft.email || '';
    document.getElementById('iss-address').value = issuerDraft.address || '';
    document.getElementById('iss-num-quo').value = issuerDraft.numbering?.quotation || 'QUO-{YYYY}{MM}-{SEQ:03d}';
    document.getElementById('iss-num-inv').value = issuerDraft.numbering?.invoice || 'INV-{YYYY}{MM}-{SEQ:03d}';
    document.getElementById('iss-num-rct').value = issuerDraft.numbering?.receipt || 'RCT-{YYYY}{MM}-{SEQ:03d}';
    document.getElementById('iss-num-cn').value = issuerDraft.numbering?.credit_note || 'CN-{YYYY}{MM}-{SEQ:03d}';
    renderBankAccountsList();
    renderIssuerMediaPreviews();
    openModal('modal-issuer');
  });

  document.getElementById('btn-add-bank').addEventListener('click', () => {
    if (!issuerDraft) return;
    const bankName = document.getElementById('iss-bank-name').value.trim();
    const accountNumber = document.getElementById('iss-bank-acc').value.trim();
    if (!bankName || !accountNumber) {
      alert('Bank Name and Account Number are required.');
      return;
    }
    if (!Array.isArray(issuerDraft.bankAccounts)) issuerDraft.bankAccounts = [];
    issuerDraft.bankAccounts.push({
      id: generateId('bank'),
      label: document.getElementById('iss-bank-label').value.trim() || bankName,
      currency: document.getElementById('iss-bank-currency').value,
      bankName,
      accountNumber,
      accountHolder: document.getElementById('iss-bank-holder').value.trim() || document.getElementById('iss-legal').value.trim(),
      swiftCode: document.getElementById('iss-bank-swift').value.trim(),
    });
    issuerDraft.bankDetails = { ...issuerDraft.bankAccounts[0] };
    ['iss-bank-label', 'iss-bank-name', 'iss-bank-acc', 'iss-bank-holder', 'iss-bank-swift'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    renderBankAccountsList();
  });

  document.getElementById('iss-banks-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-bank]');
    if (!btn || !issuerDraft) return;
    issuerDraft.bankAccounts = issuerDraft.bankAccounts.filter((b) => b.id !== btn.dataset.delBank);
    if (issuerDraft.bankAccounts[0]) {
      issuerDraft.bankDetails = { ...issuerDraft.bankAccounts[0] };
    }
    renderBankAccountsList();
  });

  document.getElementById('iss-sig-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !issuerDraft) return;
    try {
      issuerDraft.signatureDataUrl = await compressSignatureImage(file, 420, 140);
      renderIssuerMediaPreviews();
    } catch (err) {
      alert(err.message);
    }
  });
  document.getElementById('btn-clear-sig').addEventListener('click', () => {
    if (!issuerDraft) return;
    issuerDraft.signatureDataUrl = '';
    renderIssuerMediaPreviews();
  });

  document.getElementById('iss-qris-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !issuerDraft) return;
    try {
      issuerDraft.qrisDataUrl = await compressSignatureImage(file, 220, 220);
      renderIssuerMediaPreviews();
    } catch (err) {
      alert(err.message);
    }
  });
  document.getElementById('btn-clear-qris').addEventListener('click', () => {
    if (!issuerDraft) return;
    issuerDraft.qrisDataUrl = '';
    renderIssuerMediaPreviews();
  });

  document.getElementById('form-issuer').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!issuerDraft) return;
    const ws = getWorkspace();
    issuerDraft.brandName = document.getElementById('iss-brand').value.trim();
    issuerDraft.legalName = document.getElementById('iss-legal').value.trim();
    issuerDraft.taxId = document.getElementById('iss-taxid').value.trim();
    issuerDraft.email = document.getElementById('iss-email').value.trim();
    issuerDraft.address = document.getElementById('iss-address').value.trim();
    issuerDraft.numbering = {
      quotation: document.getElementById('iss-num-quo').value.trim(),
      invoice: document.getElementById('iss-num-inv').value.trim(),
      receipt: document.getElementById('iss-num-rct').value.trim(),
      credit_note: document.getElementById('iss-num-cn').value.trim(),
    };
    if (issuerDraft.bankAccounts?.[0]) {
      issuerDraft.bankDetails = { ...issuerDraft.bankAccounts[0] };
    }
    ws.issuer = issuerDraft;
    issuerDraft = null;
    persistAndCheckQuota();
    closeModal('modal-issuer');
    renderAll();
  });

  document.getElementById('btn-reset-workspace').addEventListener('click', () => {
    if (!confirm('Clear all demo clients, documents, catalog items, and recurring templates? Your Issuer Profile is kept.')) return;
    setWorkspace(getEmptyWorkspace(true, getWorkspace()));
    setActiveDocId(null);
    issuerDraft = null;
    persistAndCheckQuota();
    closeModal('modal-issuer');
    renderAll();
  });

  /* ========================================================================
     2. CLIENTS (ADD / EDIT / DELETE)
     ======================================================================== */
  function resetClientForm() {
    document.getElementById('cli-edit-id').value = '';
    document.getElementById('cli-form-heading').textContent = 'Add New Client';
    document.getElementById('btn-cli-submit').textContent = 'Add Client';
    document.getElementById('btn-cancel-cli-edit').classList.add('hidden');
    document.getElementById('form-add-client').reset();
  }

  function renderClientsList() {
    const ws = getWorkspace();
    const container = document.getElementById('clients-list');
    if (!ws.clients.length) {
      container.innerHTML = `<p style="font-size:12px;color:var(--ink-muted);">No clients added yet.</p>`;
      return;
    }
    container.innerHTML = ws.clients
      .map(
        (c) => `
        <div class="payment-row">
          <div>
            <strong>${esc(c.name)}</strong> <span class="badge badge-draft">${esc(c.defaultCurrency)}</span>
            <div style="color:var(--ink-secondary);font-size:11px;">${esc(c.email || '')} ${c.taxId ? `• TAX: ${esc(c.taxId)}` : ''} • Net ${c.defaultPaymentTermsDays}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" data-edit-client="${esc(c.id)}">Edit</button>
            <button type="button" class="btn btn-sm" data-del-client="${esc(c.id)}">Delete</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  document.getElementById('btn-open-clients').addEventListener('click', () => {
    resetClientForm();
    renderClientsList();
    openModal('modal-clients');
  });

  document.getElementById('btn-cancel-cli-edit').addEventListener('click', resetClientForm);

  document.getElementById('clients-list').addEventListener('click', (e) => {
    const ws = getWorkspace();
    const editBtn = e.target.closest('[data-edit-client]');
    if (editBtn) {
      const c = ws.clients.find((x) => x.id === editBtn.dataset.editClient);
      if (!c) return;
      document.getElementById('cli-edit-id').value = c.id;
      document.getElementById('cli-name').value = c.name || '';
      document.getElementById('cli-taxid').value = c.taxId || '';
      document.getElementById('cli-email').value = c.email || '';
      document.getElementById('cli-contact').value = c.contact || '';
      document.getElementById('cli-address').value = c.address || '';
      document.getElementById('cli-currency').value = c.defaultCurrency || 'USD';
      document.getElementById('cli-terms').value = String(c.defaultPaymentTermsDays ?? 14);
      document.getElementById('cli-form-heading').textContent = `Edit Client: ${c.name}`;
      document.getElementById('btn-cli-submit').textContent = 'Save Client Changes';
      document.getElementById('btn-cancel-cli-edit').classList.remove('hidden');
      return;
    }

    const delBtn = e.target.closest('[data-del-client]');
    if (delBtn) {
      const res = deleteClient(ws, delBtn.dataset.delClient);
      if (!res.ok) {
        alert(res.reason);
        return;
      }
      persistAndCheckQuota();
      renderClientsList();
      renderAll();
    }
  });

  document.getElementById('form-add-client').addEventListener('submit', (e) => {
    e.preventDefault();
    const ws = getWorkspace();
    const editId = document.getElementById('cli-edit-id').value;
    const payload = {
      name: document.getElementById('cli-name').value.trim(),
      taxId: document.getElementById('cli-taxid').value.trim(),
      email: document.getElementById('cli-email').value.trim(),
      contact: document.getElementById('cli-contact').value.trim(),
      address: document.getElementById('cli-address').value.trim(),
      defaultCurrency: document.getElementById('cli-currency').value,
      defaultPaymentTermsDays: Number(document.getElementById('cli-terms').value) || 14,
    };
    if (editId) {
      const existing = ws.clients.find((c) => c.id === editId);
      if (existing) Object.assign(existing, payload);
    } else {
      ws.clients.push({ id: generateId('cli'), ...payload });
    }
    resetClientForm();
    persistAndCheckQuota();
    renderClientsList();
    renderAll();
  });

  /* ========================================================================
     3. REUSABLE ITEM CATALOG
     ======================================================================== */
  function renderCatalogList() {
    const ws = getWorkspace();
    const container = document.getElementById('catalog-list');
    const items = ws.catalog || [];
    if (!items.length) {
      container.innerHTML = `<p style="font-size:12px;color:var(--ink-muted);">No catalog presets yet.</p>`;
      return;
    }
    container.innerHTML = items
      .map(
        (item) => `
        <div class="payment-row">
          <div>
            <strong>${esc(item.description)}</strong>
            <div class="mono" style="font-size:11px;color:var(--ink-secondary);">${esc(formatMoney(item.unitPriceMinor, item.currency))} / ${esc(item.unit)} ${item.discountPercent ? `(-${item.discountPercent}%)` : ''}</div>
          </div>
          <button type="button" class="btn btn-sm" data-del-cat="${esc(item.id)}">Delete</button>
        </div>
      `
      )
      .join('');
  }

  document.getElementById('btn-open-catalog').addEventListener('click', () => {
    renderCatalogList();
    openModal('modal-catalog');
  });

  document.getElementById('catalog-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-cat]');
    if (!btn) return;
    const ws = getWorkspace();
    ws.catalog = ws.catalog.filter((c) => c.id !== btn.dataset.delCat);
    persistAndCheckQuota();
    renderCatalogList();
    renderEditor();
  });

  document.getElementById('form-add-catalog').addEventListener('submit', (e) => {
    e.preventDefault();
    const ws = getWorkspace();
    const currency = document.getElementById('cat-currency').value;
    if (!Array.isArray(ws.catalog)) ws.catalog = [];
    ws.catalog.push({
      id: generateId('cat'),
      description: document.getElementById('cat-desc').value.trim(),
      unit: document.getElementById('cat-unit').value.trim() || 'hrs',
      currency,
      unitPriceMinor: majorToMinor(document.getElementById('cat-price').value, currency),
      discountPercent: Number(document.getElementById('cat-disc').value) || 0,
    });
    e.target.reset();
    persistAndCheckQuota();
    renderCatalogList();
    renderEditor();
  });

  /* ========================================================================
     4. RECURRING INVOICE TEMPLATES
     ======================================================================== */
  function renderRecurringList() {
    const ws = getWorkspace();
    const container = document.getElementById('recurring-list');
    const today = localDateISO();
    const clientMap = new Map(ws.clients.map((c) => [c.id, c]));
    const items = ws.recurringTemplates || [];

    document.getElementById('rec-client').innerHTML = ws.clients
      .map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.defaultCurrency)})</option>`)
      .join('');

    if (!items.length) {
      container.innerHTML = `<p style="font-size:12px;color:var(--ink-muted);">No recurring templates configured.</p>`;
      return;
    }
    container.innerHTML = items
      .map((t) => {
        const due = t.nextRunDate <= today;
        const clientName = clientMap.get(t.clientId)?.name || 'Unassigned';
        return `
          <div class="payment-row">
            <div>
              <strong>${esc(t.name)}</strong> <span class="badge ${due ? 'badge-overdue' : 'badge-draft'}">${esc(t.frequency)}</span>
              <div class="mono" style="font-size:11px;color:var(--ink-secondary);">${esc(clientName)} • Next: ${esc(t.nextRunDate)}</div>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-primary btn-sm" data-run-rec="${esc(t.id)}">Generate Draft</button>
              <button type="button" class="btn btn-sm" data-del-rec="${esc(t.id)}">Delete</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  document.getElementById('btn-open-recurring').addEventListener('click', () => {
    document.getElementById('rec-next').value = localDateISO();
    renderRecurringList();
    openModal('modal-recurring');
  });

  document.getElementById('btn-run-all-due').addEventListener('click', () => {
    const ws = getWorkspace();
    const today = localDateISO();
    const due = getDueRecurringTemplates(ws, today);
    if (!due.length) {
      alert('No recurring templates are currently due.');
      return;
    }
    let lastInv = null;
    for (const tpl of due) {
      lastInv = runRecurringTemplate(ws, tpl.id, today);
    }
    if (lastInv) setActiveDocId(lastInv.id);
    persistAndCheckQuota();
    renderRecurringList();
    renderAll();
  });

  document.getElementById('recurring-list').addEventListener('click', (e) => {
    const ws = getWorkspace();
    const runBtn = e.target.closest('[data-run-rec]');
    if (runBtn) {
      const inv = runRecurringTemplate(ws, runBtn.dataset.runRec, localDateISO());
      setActiveDocId(inv.id);
      persistAndCheckQuota();
      closeModal('modal-recurring');
      renderAll();
      return;
    }
    const delBtn = e.target.closest('[data-del-rec]');
    if (delBtn) {
      ws.recurringTemplates = ws.recurringTemplates.filter((t) => t.id !== delBtn.dataset.delRec);
      persistAndCheckQuota();
      renderRecurringList();
      updateRecurringDueBadge();
    }
  });

  document.getElementById('form-add-recurring').addEventListener('submit', (e) => {
    e.preventDefault();
    const ws = getWorkspace();
    const clientId = document.getElementById('rec-client').value;
    const client = ws.clients.find((c) => c.id === clientId);
    const currency = client?.defaultCurrency || 'USD';
    if (!Array.isArray(ws.recurringTemplates)) ws.recurringTemplates = [];
    ws.recurringTemplates.push({
      id: generateId('rec'),
      name: document.getElementById('rec-name').value.trim(),
      clientId,
      currency,
      frequency: document.getElementById('rec-freq').value,
      nextRunDate: document.getElementById('rec-next').value,
      vatRatePercent: Number(document.getElementById('rec-vat').value) || 0,
      whtRatePercent: Number(document.getElementById('rec-wht').value) || 0,
      notes: 'Thank you for your business.',
      lineItems: [
        {
          description: document.getElementById('rec-desc').value.trim(),
          quantity: 1,
          unit: 'month',
          unitPriceMinor: majorToMinor(document.getElementById('rec-amount').value, currency),
          discountPercent: 0,
        },
      ],
    });
    e.target.reset();
    document.getElementById('rec-next').value = localDateISO();
    persistAndCheckQuota();
    renderRecurringList();
    updateRecurringDueBadge();
  });

  /* ========================================================================
     5. ANNUAL TAX SUMMARY & FILTERED CSV EXPORT
     ======================================================================== */
  function getTaxSummaryFilters() {
    return {
      year: document.getElementById('tax-filter-year').value.trim(),
      quarter: document.getElementById('tax-filter-quarter').value,
      clientId: document.getElementById('tax-filter-client').value,
      status: document.getElementById('tax-filter-status').value,
      fromDate: document.getElementById('tax-filter-from').value,
      toDate: document.getElementById('tax-filter-to').value,
    };
  }

  function renderTaxSummaryModal() {
    const summary = computeTaxSummary(getWorkspace(), getTaxSummaryFilters(), localDateISO());
    const currencies = Object.values(summary.byCurrency);
    const bodyEl = document.getElementById('tax-summary-body');

    const tableHtml = currencies.length
      ? `
        <table class="summary-table">
          <thead>
            <tr>
              <th>Currency</th>
              <th class="num">Docs (INV / CN)</th>
              <th class="num">Taxable Base</th>
              <th class="num">Output VAT</th>
              <th class="num">WHT Withheld</th>
              <th class="num">Net Receivable</th>
              <th class="num">Balance Due</th>
            </tr>
          </thead>
          <tbody>
            ${currencies
              .map(
                (b) => `
                <tr>
                  <td class="mono" style="font-weight:700;">${esc(b.currency)}</td>
                  <td class="num">${b.invoiceCount} / ${b.creditNoteCount}</td>
                  <td class="num">${esc(formatMoney(b.taxableBaseMinor, b.currency))}</td>
                  <td class="num">${esc(formatMoney(b.vatMinor, b.currency))}</td>
                  <td class="num">${esc(formatMoney(b.whtMinor, b.currency))}</td>
                  <td class="num" style="font-weight:700;">${esc(formatMoney(b.netReceivableMinor, b.currency))}</td>
                  <td class="num">${esc(formatMoney(b.balanceDueMinor, b.currency))}</td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      `
      : `<p style="font-size:12px;color:var(--ink-muted);margin-top:8px;">No issued invoices or credit notes match the current filter.</p>`;

    const pendingHtml = summary.pendingWhtDocs.length
      ? `
        <div class="section-header" style="margin-top:14px;"><span class="section-title">Pending WHT Certificates (${summary.pendingWhtDocs.length})</span></div>
        ${summary.pendingWhtDocs
          .map(
            (p) => `
            <div class="payment-row">
              <span><strong class="mono">${esc(p.number)}</strong> — ${esc(p.clientName)} (${esc(p.issueDate)})</span>
              <span class="mono" style="color:var(--accent-signal);font-weight:700;">${esc(formatMoney(p.whtMinor, p.currency))}</span>
            </div>
          `
          )
          .join('')}
      `
      : '';

    bodyEl.innerHTML = tableHtml + pendingHtml;
  }

  document.getElementById('btn-open-tax-summary').addEventListener('click', () => {
    const ws = getWorkspace();
    document.getElementById('tax-filter-client').innerHTML = [
      `<option value="">All Clients</option>`,
      ...ws.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`),
    ].join('');
    renderTaxSummaryModal();
    openModal('modal-tax-summary');
  });

  ['tax-filter-year', 'tax-filter-quarter', 'tax-filter-client', 'tax-filter-status', 'tax-filter-from', 'tax-filter-to'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('input', renderTaxSummaryModal);
    el.addEventListener('change', renderTaxSummaryModal);
  });

  document.getElementById('btn-export-filtered-csv').addEventListener('click', () => {
    exportAccountingCSV(getWorkspace(), getTaxSummaryFilters());
  });

  /* ========================================================================
     6. RECORD PAYMENT & WHT CERTIFICATE
     ======================================================================== */
  function openPaymentModal(doc) {
    const totals = calculateDocumentTotals(doc);
    document.getElementById('pay-date').value = localDateISO();
    document.getElementById('pay-currency-label').textContent = doc.currency;
    document.getElementById('pay-amount').value = minorToMajor(totals.balanceDueMinor, doc.currency);
    document.getElementById('pay-ref').value = '';
    document.getElementById('pay-wht-ref').value = '';
    document.getElementById('pay-wht-date').value = '';
    openModal('modal-payment');
  }

  document.getElementById('form-payment').addEventListener('submit', (e) => {
    e.preventDefault();
    const doc = getActiveDoc();
    if (!doc) return;
    try {
      const amountMajor = document.getElementById('pay-amount').value;
      recordInvoicePayment(getWorkspace(), doc, {
        date: document.getElementById('pay-date').value,
        amountMinor: majorToMinor(amountMajor, doc.currency),
        method: document.getElementById('pay-method').value,
        reference: document.getElementById('pay-ref').value,
        whtCertificateRef: document.getElementById('pay-wht-ref').value,
        whtCertificateDate: document.getElementById('pay-wht-date').value,
      });
      persistAndCheckQuota();
      closeModal('modal-payment');
      renderAll();
    } catch (err) {
      alert(err.message);
    }
  });

  return { openPaymentModal, closeAllModals };
}

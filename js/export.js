/**
 * BILL-GRID v1.0.0 — Print Pipeline, JSON Snapshot Backup/Restore & CSV Tax Ledger Export
 */

import { calculateDocumentTotals, computeTaxSummary, formatMoney, minorToMajor } from './calc.js';
import { decryptWorkspacePayload, encryptWorkspacePayload, isEncryptedEnvelope } from './crypto.js';
import { localDateISO, normalizeWorkspace } from './store.js';

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Trigger native browser A4 print pipeline.
 */
export function printCurrentDocument(docNumber = 'BILL-GRID') {
  const prevTitle = document.title;
  document.title = docNumber;
  window.print();
  setTimeout(() => {
    document.title = prevTitle;
  }, 500);
}

/**
 * Export full workspace as a timestamped .json archive (optionally AES-GCM encrypted).
 */
export async function exportWorkspaceJSON(workspace, passphrase = '') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const payload = passphrase ? await encryptWorkspacePayload(workspace, passphrase) : workspace;
  const suffix = passphrase ? '-encrypted' : '';
  const filename = `bill-grid-backup-${stamp}${suffix}.json`;
  triggerDownload(filename, JSON.stringify(payload, null, 2), 'application/json');
}

/**
 * Parse, optionally decrypt, and validate an imported .json workspace snapshot.
 */
export function parseWorkspaceJSON(file, getPassphraseFn = null) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read JSON file.'));
    reader.onload = async () => {
      try {
        let parsed = JSON.parse(reader.result);
        if (isEncryptedEnvelope(parsed)) {
          const passphrase = typeof getPassphraseFn === 'function' ? await getPassphraseFn() : '';
          if (!passphrase) throw new Error('Decryption cancelled: passphrase required.');
          parsed = await decryptWorkspacePayload(parsed, passphrase);
        }
        resolve(normalizeWorkspace(parsed));
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsText(file);
  });
}

export function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build filterable .csv accounting & tax ledger of issued invoices and credit notes.
 */
export function buildAccountingCSV(workspace, filters = {}, todayStr = localDateISO()) {
  const headers = [
    'Document Type',
    'Document Number',
    'Status',
    'Issue Date',
    'Due Date',
    'Client Name',
    'Client Tax ID',
    'Currency',
    'Gross Subtotal',
    'Document Discount',
    'Taxable Base',
    'VAT Rate (%)',
    'Output Tax / VAT',
    'WHT Rate (%)',
    'Withholding Tax (WHT)',
    'Gross Invoice Total',
    'Net Cash Receivable',
    'Amount Paid',
    'Balance Due',
    'WHT Certificate Ref',
    'WHT Cert Status',
  ];

  const clientMap = new Map((workspace.clients || []).map((c) => [c.id, c]));
  const { matchingDocs } = computeTaxSummary(workspace, filters, todayStr);

  const rows = matchingDocs.map((doc) => {
    const client = clientMap.get(doc.clientId) || {};
    const t = calculateDocumentTotals(doc);
    const sign = doc.type === 'credit_note' ? -1 : 1;
    const whtRefs = (doc.payments || [])
      .map((p) => p.whtCertificateRef)
      .filter(Boolean)
      .join('; ');
    const whtStatus = doc.type === 'credit_note'
      ? 'CREDIT NOTE'
      : !t.hasWht
        ? 'N/A'
        : t.whtCertPending
          ? 'PENDING'
          : whtRefs
            ? 'RECEIVED'
            : 'UNPAID';

    return [
      doc.type.toUpperCase().replace('_', ' '),
      doc.number,
      doc.status.toUpperCase(),
      doc.issueDate,
      doc.dueDate,
      client.name || '',
      client.taxId || '',
      doc.currency,
      sign * minorToMajor(t.grossSubtotalMinor, doc.currency),
      sign * minorToMajor(t.documentDiscountMinor, doc.currency),
      sign * minorToMajor(t.taxableBaseMinor, doc.currency),
      t.vatRatePercent,
      sign * minorToMajor(t.vatMinor, doc.currency),
      t.whtRatePercent,
      sign * minorToMajor(t.whtMinor, doc.currency),
      sign * minorToMajor(t.grossTotalMinor, doc.currency),
      sign * minorToMajor(t.netReceivableMinor, doc.currency),
      doc.type === 'credit_note' ? 0 : minorToMajor(t.amountPaidMinor, doc.currency),
      doc.type === 'credit_note' ? 0 : minorToMajor(t.balanceDueMinor, doc.currency),
      whtRefs,
      whtStatus,
    ].map(escapeCsvCell).join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function exportAccountingCSV(workspace, filters = {}) {
  const csvContent = buildAccountingCSV(workspace, filters, localDateISO());
  const stamp = localDateISO();
  triggerDownload(`bill-grid-tax-ledger-${stamp}.csv`, csvContent, 'text/csv;charset=utf-8');
}

/**
 * Build a prefilled mailto: link for sending a Quotation, Invoice, Credit Note, or Receipt.
 */
export function buildMailtoHref(doc, client = {}, issuer = {}, totals = null) {
  const t = totals || calculateDocumentTotals(doc);
  const labelMap = {
    quotation: 'Quotation',
    invoice: 'Invoice',
    receipt: 'Tax & Payment Receipt',
    credit_note: 'Credit Note',
  };
  const label = labelMap[doc.type] || 'Document';
  const amountStr = formatMoney(t.netReceivableMinor, doc.currency);
  const subject = `[${issuer.brandName || 'BILL-GRID'}] ${label} ${doc.number} (${amountStr})`;
  const body = [
    `Hello ${client.contact || client.name || 'Team'},`,
    '',
    `Please find attached ${label} ${doc.number}.`,
    `Net Amount: ${amountStr}`,
    doc.type === 'quotation'
      ? `Valid Until: ${doc.dueDate}`
      : doc.type === 'invoice'
        ? `Due Date: ${doc.dueDate}`
        : `Date: ${doc.issueDate}`,
    '',
    `Best regards,`,
    `${issuer.legalName || issuer.brandName || ''}`,
  ].join('\n');

  const to = encodeURIComponent(client.email || '');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

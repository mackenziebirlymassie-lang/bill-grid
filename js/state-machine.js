/**
 * BILL-GRID v1.0.0 — Document Lifecycle State Machine & Invariants
 *
 * [QUOTATION]: draft -> sent -> accepted (1-Click Convert -> Invoice) | expired | declined
 * [INVOICE]:   draft -> issued -> partially_paid -> paid (Auto-Generate -> Receipt) | void
 * [RECEIPT]:   issued (immutable settlement & tax record)
 */

import { calculateDocumentTotals } from './calc.js';
import { generateId, generateNextDocumentNumber, localDateISO } from './store.js';

export const ALLOWED_TRANSITIONS = {
  quotation: {
    draft: ['sent'],
    sent: ['accepted', 'declined', 'expired'],
    accepted: [],
    declined: [],
    expired: [],
  },
  invoice: {
    draft: ['issued'],
    issued: ['void'],
    partially_paid: ['void'],
    paid: ['void'],
    void: [],
  },
  receipt: {
    issued: [],
  },
  credit_note: {
    draft: ['issued'],
    issued: [],
  },
};

/**
 * Immutability Invariant:
 * Once a Quotation moves to Sent (or beyond) or an Invoice moves to Issued (or beyond),
 * line items and tax rates lock. Receipts are always locked.
 */
export function isDocumentLocked(doc) {
  if (!doc) return true;
  if (doc.type === 'receipt') return true;
  return doc.status !== 'draft';
}

export function canTransition(doc, targetStatus) {
  const allowed = ALLOWED_TRANSITIONS[doc.type]?.[doc.status] || [];
  return allowed.includes(targetStatus);
}

export function transitionDocumentStatus(doc, targetStatus) {
  if (!canTransition(doc, targetStatus)) {
    throw new Error(`Invalid transition: ${doc.type} cannot move from "${doc.status}" to "${targetStatus}".`);
  }
  doc.status = targetStatus;
  return doc;
}

/**
 * 1-Click Conversion: Accepted Quotation -> Draft Invoice
 * Clones client metadata, line items, discounts, tax rates, and currency settings,
 * recording bidirectional sourceQuotationId / convertedInvoiceId references.
 */
export function convertQuotationToInvoice(workspace, quotationDoc) {
  if (quotationDoc.type !== 'quotation' || quotationDoc.status !== 'accepted') {
    throw new Error('Only an Accepted Quotation can be converted to an Invoice.');
  }

  const client = workspace.clients.find((c) => c.id === quotationDoc.clientId);
  const termsDays = client?.defaultPaymentTermsDays ?? 14;
  const today = localDateISO();
  const due = localDateISO(termsDays);

  const invoice = {
    id: generateId('doc'),
    type: 'invoice',
    number: generateNextDocumentNumber(workspace, 'invoice', today),
    status: 'draft',
    sourceQuotationId: quotationDoc.id,
    clientId: quotationDoc.clientId,
    currency: quotationDoc.currency,
    issueDate: today,
    dueDate: due,
    lineItems: quotationDoc.lineItems.map((li) => ({ ...li, id: generateId('li') })),
    documentDiscountType: quotationDoc.documentDiscountType || 'fixed',
    documentDiscountMinor: quotationDoc.documentDiscountMinor || 0,
    documentDiscountRatePercent: quotationDoc.documentDiscountRatePercent || 0,
    vatRatePercent: quotationDoc.vatRatePercent || 0,
    whtRatePercent: quotationDoc.whtRatePercent || 0,
    payments: [],
    notes: quotationDoc.notes || 'Thank you for your business.',
  };

  quotationDoc.convertedInvoiceId = invoice.id;
  workspace.documents.unshift(invoice);
  return invoice;
}

/**
 * Create a Revision (REV-01, REV-02, ...) of a locked Quotation or Invoice.
 */
export function createDocumentRevision(workspace, sourceDoc) {
  const baseNumber = sourceDoc.number.replace(/-REV-\d+$/i, '');
  let maxRev = 0;
  for (const d of workspace.documents) {
    if (d.number && d.number.startsWith(baseNumber + '-REV-')) {
      const m = d.number.match(/-REV-(\d+)$/i);
      if (m) maxRev = Math.max(maxRev, parseInt(m[1], 10));
    }
  }
  const revNum = `${baseNumber}-REV-${String(maxRev + 1).padStart(2, '0')}`;
  const today = localDateISO();

  const revision = {
    ...JSON.parse(JSON.stringify(sourceDoc)),
    id: generateId('doc'),
    number: revNum,
    status: 'draft',
    issueDate: today,
    payments: [],
    receiptId: undefined,
    convertedInvoiceId: undefined,
    revisedFromId: sourceDoc.id,
  };
  revision.lineItems = revision.lineItems.map((li) => ({ ...li, id: generateId('li') }));

  workspace.documents.unshift(revision);
  return revision;
}

/**
 * Void an Invoice and Duplicate it as a fresh Draft Invoice with a new sequence number.
 */
export function voidAndDuplicateInvoice(workspace, invoiceDoc) {
  if (invoiceDoc.type !== 'invoice') {
    throw new Error('Only invoices can be voided and duplicated.');
  }
  if (invoiceDoc.status !== 'void' && invoiceDoc.status !== 'draft') {
    invoiceDoc.status = 'void';
  }
  const today = localDateISO();
  const dup = {
    ...JSON.parse(JSON.stringify(invoiceDoc)),
    id: generateId('doc'),
    number: generateNextDocumentNumber(workspace, 'invoice', today),
    status: 'draft',
    issueDate: today,
    payments: [],
    receiptId: undefined,
    duplicatedFromId: invoiceDoc.id,
  };
  dup.lineItems = dup.lineItems.map((li) => ({ ...li, id: generateId('li') }));
  workspace.documents.unshift(dup);
  return dup;
}

/**
 * Record a payment on an Issued / Partially Paid Invoice.
 * Automatically transitions status to `partially_paid` or `paid`,
 * and auto-generates the Tax & Payment Receipt once balance hits zero.
 */
export function recordInvoicePayment(workspace, invoiceDoc, paymentInput) {
  if (invoiceDoc.type !== 'invoice') {
    throw new Error('Payments can only be recorded on invoices.');
  }
  if (!['issued', 'partially_paid', 'paid'].includes(invoiceDoc.status)) {
    throw new Error('Invoice must be Issued before recording payments.');
  }

  const payment = {
    id: generateId('pay'),
    date: paymentInput.date || localDateISO(),
    amountMinor: Math.max(0, Math.round(Number(paymentInput.amountMinor) || 0)),
    method: paymentInput.method || 'Wire Transfer',
    reference: (paymentInput.reference || '').trim(),
    whtCertificateRef: (paymentInput.whtCertificateRef || '').trim(),
    whtCertificateDate: paymentInput.whtCertificateDate || '',
  };

  if (!Array.isArray(invoiceDoc.payments)) invoiceDoc.payments = [];
  invoiceDoc.payments.push(payment);

  const totals = calculateDocumentTotals(invoiceDoc);
  let generatedReceipt = null;

  if (totals.balanceDueMinor === 0 && totals.netReceivableMinor >= 0) {
    invoiceDoc.status = 'paid';
    // Auto-generate Tax & Payment Receipt if not yet created
    if (!invoiceDoc.receiptId) {
      generatedReceipt = generateReceiptForInvoice(workspace, invoiceDoc, payment.date);
    } else {
      // Keep existing receipt payments in sync
      const existing = workspace.documents.find((d) => d.id === invoiceDoc.receiptId);
      if (existing) existing.payments = JSON.parse(JSON.stringify(invoiceDoc.payments));
    }
  } else if (totals.amountPaidMinor > 0) {
    invoiceDoc.status = 'partially_paid';
  }

  return { payment, generatedReceipt, totals };
}

/**
 * Auto-generate a Tax & Payment Receipt from a Paid Invoice.
 */
export function generateReceiptForInvoice(workspace, invoiceDoc, settlementDate) {
  const dateStr = settlementDate || localDateISO();
  const receipt = {
    id: generateId('doc'),
    type: 'receipt',
    number: generateNextDocumentNumber(workspace, 'receipt', dateStr),
    status: 'issued',
    sourceInvoiceId: invoiceDoc.id,
    clientId: invoiceDoc.clientId,
    currency: invoiceDoc.currency,
    issueDate: dateStr,
    dueDate: dateStr,
    lineItems: JSON.parse(JSON.stringify(invoiceDoc.lineItems)),
    documentDiscountType: invoiceDoc.documentDiscountType || 'fixed',
    documentDiscountMinor: invoiceDoc.documentDiscountMinor || 0,
    documentDiscountRatePercent: invoiceDoc.documentDiscountRatePercent || 0,
    vatRatePercent: invoiceDoc.vatRatePercent || 0,
    whtRatePercent: invoiceDoc.whtRatePercent || 0,
    payments: JSON.parse(JSON.stringify(invoiceDoc.payments || [])),
    notes: `Official Tax & Payment Receipt for Invoice ${invoiceDoc.number}.`,
  };
  invoiceDoc.receiptId = receipt.id;
  workspace.documents.unshift(receipt);
  return receipt;
}

/**
 * Delete an unissued Draft document (locked documents remain immutable).
 */
export function deleteDraftDocument(workspace, docId) {
  const idx = (workspace.documents || []).findIndex((d) => d.id === docId);
  if (idx === -1) throw new Error('Document not found.');
  const doc = workspace.documents[idx];
  if (isDocumentLocked(doc)) {
    throw new Error('Only unissued Draft documents can be deleted.');
  }
  if (doc.sourceQuotationId) {
    const srcQuo = workspace.documents.find((d) => d.id === doc.sourceQuotationId);
    if (srcQuo && srcQuo.convertedInvoiceId === doc.id) {
      delete srcQuo.convertedInvoiceId;
    }
  }
  workspace.documents.splice(idx, 1);
  return true;
}

/**
 * Duplicate a Quotation as a fresh Draft with a new sequence number.
 */
export function duplicateQuotation(workspace, quotationDoc) {
  if (!quotationDoc || quotationDoc.type !== 'quotation') {
    throw new Error('Only quotations can be duplicated as quotations.');
  }
  const today = localDateISO();
  const dup = {
    ...JSON.parse(JSON.stringify(quotationDoc)),
    id: generateId('doc'),
    number: generateNextDocumentNumber(workspace, 'quotation', today),
    status: 'draft',
    issueDate: today,
    dueDate: localDateISO(14),
    payments: [],
    convertedInvoiceId: undefined,
    duplicatedFromId: quotationDoc.id,
  };
  dup.lineItems = (dup.lineItems || []).map((li) => ({ ...li, id: generateId('li') }));
  workspace.documents.unshift(dup);
  return dup;
}

/**
 * Create a Draft Credit Note linked to an Issued / Partially Paid / Paid Invoice.
 */
export function createCreditNoteFromInvoice(workspace, invoiceDoc) {
  if (!invoiceDoc || invoiceDoc.type !== 'invoice' || !['issued', 'partially_paid', 'paid'].includes(invoiceDoc.status)) {
    throw new Error('Credit Notes can only be created from Issued or Paid invoices.');
  }
  const today = localDateISO();
  const cn = {
    id: generateId('doc'),
    type: 'credit_note',
    number: generateNextDocumentNumber(workspace, 'credit_note', today),
    status: 'draft',
    sourceInvoiceId: invoiceDoc.id,
    clientId: invoiceDoc.clientId,
    currency: invoiceDoc.currency,
    bankAccountId: invoiceDoc.bankAccountId,
    fxTargetCurrency: invoiceDoc.fxTargetCurrency || '',
    fxRate: invoiceDoc.fxRate || 0,
    issueDate: today,
    dueDate: today,
    lineItems: (invoiceDoc.lineItems || []).map((li) => ({ ...li, id: generateId('li') })),
    documentDiscountType: invoiceDoc.documentDiscountType || 'fixed',
    documentDiscountMinor: invoiceDoc.documentDiscountMinor || 0,
    documentDiscountRatePercent: invoiceDoc.documentDiscountRatePercent || 0,
    vatRatePercent: invoiceDoc.vatRatePercent || 0,
    whtRatePercent: invoiceDoc.whtRatePercent || 0,
    payments: [],
    notes: `Credit Note reversing/adjusting Invoice ${invoiceDoc.number}.`,
  };
  workspace.documents.unshift(cn);
  return cn;
}

/**
 * Calendar-safe month addition (clamps day to target month's last day).
 */
export function addMonthsISO(dateStr, months) {
  const [y, m, d] = String(dateStr || localDateISO()).split('-').map(Number);
  const targetMonthIndex = (m - 1) + months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const clampedDay = Math.min(d || 1, lastDayOfTargetMonth);
  return localDateISO(0, new Date(targetYear, normalizedMonth, clampedDay));
}

export function getDueRecurringTemplates(workspace, todayStr = localDateISO()) {
  return (workspace.recurringTemplates || []).filter((t) => t.nextRunDate && t.nextRunDate <= todayStr);
}

/**
 * Generate a Draft Invoice from a Recurring Template and advance its nextRunDate.
 */
export function runRecurringTemplate(workspace, templateId, todayStr = localDateISO()) {
  const tpl = (workspace.recurringTemplates || []).find((t) => t.id === templateId);
  if (!tpl) throw new Error('Recurring template not found.');

  const client = (workspace.clients || []).find((c) => c.id === tpl.clientId);
  const termsDays = client?.defaultPaymentTermsDays ?? 14;
  const [y, m, d] = todayStr.split('-').map(Number);
  const dueDate = localDateISO(termsDays, new Date(y, m - 1, d));

  const invoice = {
    id: generateId('doc'),
    type: 'invoice',
    number: generateNextDocumentNumber(workspace, 'invoice', todayStr),
    status: 'draft',
    recurringTemplateId: tpl.id,
    clientId: tpl.clientId || '',
    currency: tpl.currency || client?.defaultCurrency || 'USD',
    issueDate: todayStr,
    dueDate,
    lineItems: (tpl.lineItems || []).map((li) => ({ ...li, id: generateId('li') })),
    documentDiscountType: 'fixed',
    documentDiscountMinor: 0,
    documentDiscountRatePercent: 0,
    vatRatePercent: Number(tpl.vatRatePercent) || 0,
    whtRatePercent: Number(tpl.whtRatePercent) || 0,
    payments: [],
    notes: tpl.notes || 'Thank you for your business.',
  };

  const stepMonths = tpl.frequency === 'quarterly' ? 3 : 1;
  tpl.nextRunDate = addMonthsISO(tpl.nextRunDate || todayStr, stepMonths);
  workspace.documents.unshift(invoice);
  return invoice;
}

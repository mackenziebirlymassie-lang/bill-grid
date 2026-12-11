/**
 * BILL-GRID v1.0.0 — Pure Functional Integer Minor-Unit Calculation Engine
 * All arithmetic executes in integer minor units (e.g. cents for USD/EUR/SGD,
 * whole units for IDR/JPY) to eliminate IEEE-754 floating-point drift.
 */

export const CURRENCY_CONFIG = {
  IDR: { code: 'IDR', symbol: 'Rp', decimals: 0, locale: 'id-ID' },
  JPY: { code: 'JPY', symbol: '¥', decimals: 0, locale: 'ja-JP' },
  USD: { code: 'USD', symbol: '$', decimals: 2, locale: 'en-US' },
  EUR: { code: 'EUR', symbol: '€', decimals: 2, locale: 'de-DE' },
  SGD: { code: 'SGD', symbol: 'S$', decimals: 2, locale: 'en-SG' },
};

export function getCurrencyMeta(currencyCode = 'USD') {
  return CURRENCY_CONFIG[currencyCode] || CURRENCY_CONFIG.USD;
}

/**
 * Convert a human-entered major unit number/string (e.g. 1500.00) into integer minor units (150000).
 */
export function majorToMinor(majorValue, currencyCode = 'USD') {
  const { decimals } = getCurrencyMeta(currencyCode);
  const num = Number(majorValue);
  if (!Number.isFinite(num)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor);
}

/**
 * Convert integer minor units (e.g. 150000) into major unit number (1500.00).
 */
export function minorToMajor(minorValue, currencyCode = 'USD') {
  const { decimals } = getCurrencyMeta(currencyCode);
  const factor = Math.pow(10, decimals);
  return (Number(minorValue) || 0) / factor;
}

/**
 * Rescale line items and fixed discount minor units when switching currency
 * so human-entered major amounts do not shift by 100x between 0- and 2-decimal currencies.
 */
export function rescaleDocumentCurrency(doc, nextCurrency) {
  const prev = doc.currency || 'USD';
  if (prev === nextCurrency) return doc;
  for (const li of doc.lineItems || []) {
    li.unitPriceMinor = majorToMinor(minorToMajor(li.unitPriceMinor, prev), nextCurrency);
  }
  if (doc.documentDiscountMinor) {
    doc.documentDiscountMinor = majorToMinor(minorToMajor(doc.documentDiscountMinor, prev), nextCurrency);
  }
  doc.currency = nextCurrency;
  return doc;
}

/**
 * Format integer minor units for display respecting currency decimal rules.
 */
export function formatMoney(minorValue, currencyCode = 'USD') {
  const { code, decimals, locale } = getCurrencyMeta(currencyCode);
  const major = minorToMajor(minorValue, code);
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

/**
 * Calculate a single line item subtotal in integer minor units.
 * Formula: round(Quantity * UnitPriceMinor * (1 - DiscountPercent / 100))
 */
export function calcLineSubtotalMinor(item) {
  const qty = Math.max(0, Number(item.quantity) || 0);
  const unitPrice = Math.round(Number(item.unitPriceMinor) || 0);
  const discountPct = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
  return Math.round(qty * unitPrice * (1 - discountPct / 100));
}

export function isDocumentOverdue(doc, todayStr) {
  if (!doc || doc.type !== 'invoice') return false;
  if (doc.status !== 'issued' && doc.status !== 'partially_paid') return false;
  return Boolean(doc.dueDate && todayStr && doc.dueDate < todayStr);
}

/**
 * Calculate complete financial summary for any document (Quotation, Invoice, Credit Note, or Receipt).
 * Pure function — does not mutate input.
 */
export function calculateDocumentTotals(doc) {
  const lineItems = Array.isArray(doc.lineItems) ? doc.lineItems : [];

  const computedLines = lineItems.map((item) => {
    const lineSubtotalMinor = calcLineSubtotalMinor(item);
    return { ...item, lineSubtotalMinor };
  });

  // Gross Subtotal (S)
  const grossSubtotalMinor = computedLines.reduce((acc, l) => acc + l.lineSubtotalMinor, 0);

  // Document Discount (D): Fixed amount OR percentage of S
  let documentDiscountMinor = 0;
  if (doc.documentDiscountType === 'percent') {
    const rate = Math.min(100, Math.max(0, Number(doc.documentDiscountRatePercent) || 0));
    documentDiscountMinor = Math.round(grossSubtotalMinor * (rate / 100));
  } else {
    documentDiscountMinor = Math.max(0, Math.round(Number(doc.documentDiscountMinor) || 0));
  }

  // Taxable Base (B) = max(0, S - D)
  const taxableBaseMinor = Math.max(0, grossSubtotalMinor - documentDiscountMinor);

  // Output Tax / VAT (T_add) = round(B * VATRate)
  const vatRatePercent = Math.max(0, Number(doc.vatRatePercent) || 0);
  const vatMinor = Math.round(taxableBaseMinor * (vatRatePercent / 100));

  // Withholding Tax (T_wht) = round(B * WHTRate)
  const whtRatePercent = Math.max(0, Number(doc.whtRatePercent) || 0);
  const whtMinor = Math.round(taxableBaseMinor * (whtRatePercent / 100));

  // Gross Invoice Total (G) = B + T_add
  const grossTotalMinor = taxableBaseMinor + vatMinor;

  // Net Cash Receivable (N) = B + T_add - T_wht
  const netReceivableMinor = taxableBaseMinor + vatMinor - whtMinor;

  // Payments & Balance Due
  const payments = Array.isArray(doc.payments) ? doc.payments : [];
  const amountPaidMinor = payments.reduce((acc, p) => acc + Math.max(0, Math.round(Number(p.amountMinor) || 0)), 0);
  const balanceDueMinor = Math.max(0, netReceivableMinor - amountPaidMinor);

  // WHT Certificate status check: payment arrived net of WHT, but no certificate logged
  const hasWht = whtMinor > 0;
  const hasAnyWhtCert = payments.some((p) => Boolean(p.whtCertificateRef && p.whtCertificateRef.trim()));
  const whtCertPending = hasWht && amountPaidMinor > 0 && !hasAnyWhtCert;

  // Optional FX reporting snapshot (does not alter settlement currency)
  let fxSnapshot = null;
  const fxRate = Number(doc.fxRate) || 0;
  if (doc.fxTargetCurrency && fxRate > 0 && doc.fxTargetCurrency !== (doc.currency || 'USD')) {
    const conv = (minor) => majorToMinor(minorToMajor(minor, doc.currency) * fxRate, doc.fxTargetCurrency);
    fxSnapshot = {
      targetCurrency: doc.fxTargetCurrency,
      rate: fxRate,
      taxableBaseMinor: conv(taxableBaseMinor),
      vatMinor: conv(vatMinor),
      whtMinor: conv(whtMinor),
      grossTotalMinor: conv(grossTotalMinor),
      netReceivableMinor: conv(netReceivableMinor),
    };
  }

  return {
    computedLines,
    grossSubtotalMinor,
    documentDiscountMinor,
    taxableBaseMinor,
    vatRatePercent,
    vatMinor,
    whtRatePercent,
    whtMinor,
    grossTotalMinor,
    netReceivableMinor,
    amountPaidMinor,
    balanceDueMinor,
    hasTax: vatMinor > 0 || whtMinor > 0,
    hasWht,
    whtCertPending,
    isCreditNote: doc.type === 'credit_note',
    fxSnapshot,
  };
}

/**
 * Aggregate Tax & Ledger summary across issued Invoices and issued Credit Notes.
 * Filters: { year, quarter, fromDate, toDate, clientId, status, includeCreditNotes }.
 */
export function computeTaxSummary(workspace, filters = {}, todayStr = '') {
  const clientMap = new Map((workspace.clients || []).map((c) => [c.id, c]));
  const includeCN = filters.includeCreditNotes !== false;
  const docs = (workspace.documents || []).filter((doc) => {
    if (doc.status === 'draft' || doc.status === 'void') return false;
    if (doc.type !== 'invoice' && !(includeCN && doc.type === 'credit_note')) return false;
    if (filters.year && !String(doc.issueDate || '').startsWith(`${filters.year}-`)) return false;
    if (filters.quarter) {
      const m = Number(String(doc.issueDate || '').slice(5, 7));
      const q = Math.ceil(m / 3);
      if (String(q) !== String(filters.quarter)) return false;
    }
    if (filters.fromDate && (doc.issueDate || '') < filters.fromDate) return false;
    if (filters.toDate && (doc.issueDate || '') > filters.toDate) return false;
    if (filters.clientId && doc.clientId !== filters.clientId) return false;
    if (filters.status) {
      if (filters.status === 'overdue') {
        if (!isDocumentOverdue(doc, todayStr)) return false;
      } else if (filters.status === 'wht_pending') {
        if (!calculateDocumentTotals(doc).whtCertPending) return false;
      } else if (doc.status !== filters.status) {
        return false;
      }
    }
    return true;
  });

  const byCurrency = {};
  const pendingWhtDocs = [];

  for (const doc of docs) {
    const code = doc.currency || 'USD';
    if (!byCurrency[code]) {
      byCurrency[code] = {
        currency: code,
        invoiceCount: 0,
        creditNoteCount: 0,
        grossSubtotalMinor: 0,
        taxableBaseMinor: 0,
        vatMinor: 0,
        whtMinor: 0,
        grossTotalMinor: 0,
        netReceivableMinor: 0,
        amountPaidMinor: 0,
        balanceDueMinor: 0,
      };
    }
    const bucket = byCurrency[code];
    const t = calculateDocumentTotals(doc);
    const sign = doc.type === 'credit_note' ? -1 : 1;

    if (doc.type === 'credit_note') bucket.creditNoteCount += 1;
    else bucket.invoiceCount += 1;

    bucket.grossSubtotalMinor += sign * t.grossSubtotalMinor;
    bucket.taxableBaseMinor += sign * t.taxableBaseMinor;
    bucket.vatMinor += sign * t.vatMinor;
    bucket.whtMinor += sign * t.whtMinor;
    bucket.grossTotalMinor += sign * t.grossTotalMinor;
    bucket.netReceivableMinor += sign * t.netReceivableMinor;
    if (doc.type === 'invoice') {
      bucket.amountPaidMinor += t.amountPaidMinor;
      if (t.whtCertPending) {
        pendingWhtDocs.push({
          id: doc.id,
          number: doc.number,
          clientName: clientMap.get(doc.clientId)?.name || 'Unassigned',
          currency: code,
          whtMinor: t.whtMinor,
          issueDate: doc.issueDate,
        });
      }
    }
  }

  for (const bucket of Object.values(byCurrency)) {
    bucket.balanceDueMinor = Math.max(0, bucket.netReceivableMinor - bucket.amountPaidMinor);
  }

  return { byCurrency, pendingWhtDocs, matchingDocs: docs };
}

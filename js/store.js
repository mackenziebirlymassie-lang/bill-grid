/**
 * BILL-GRID v1.0.0 — localStorage Persistence, Deterministic Numbering & Quota Guard
 */

export const STORAGE_KEY = 'bill_grid_workspace_v1';
export const SCHEMA_VERSION = '1.1.0';
export const STORAGE_WARN_BYTES = 3.5 * 1024 * 1024; // 3.5 MB warning threshold
export const MAX_SIGNATURE_BYTES = 50 * 1024; // 50 KB monochrome PNG cap

export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function localDateISO(offsetDays = 0, baseDate = new Date()) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isSafeImageDataUrl(url) {
  return typeof url === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url.trim());
}

export function getDefaultWorkspace() {
  return {
    schemaVersion: SCHEMA_VERSION,
    issuer: {
      brandName: 'MASSIE 2.0',
      legalName: 'Mackenzie Birly Massie',
      taxId: '00.000.000.0-000.000',
      email: 'billing@example.dev',
      address: 'Bekasi, West Java, Indonesia',
      signatureDataUrl: '',
      qrisDataUrl: '',
      bankDetails: {
        bankName: 'Bank Central Asia (BCA)',
        accountNumber: '1234567890',
        accountHolder: 'Mackenzie Birly Massie',
        swiftCode: 'CENAIDJA',
      },
      bankAccounts: [
        {
          id: 'bank_idr',
          label: 'BCA (IDR Local)',
          currency: 'IDR',
          bankName: 'Bank Central Asia (BCA)',
          accountNumber: '1234567890',
          accountHolder: 'Mackenzie Birly Massie',
          swiftCode: 'CENAIDJA',
        },
        {
          id: 'bank_usd',
          label: 'BCA (USD SWIFT)',
          currency: 'USD',
          bankName: 'Bank Central Asia (BCA)',
          accountNumber: '9876543210',
          accountHolder: 'Mackenzie Birly Massie',
          swiftCode: 'CENAIDJA',
        },
      ],
      numbering: {
        quotation: 'QUO-{YYYY}{MM}-{SEQ:03d}',
        invoice: 'INV-{YYYY}{MM}-{SEQ:03d}',
        receipt: 'RCT-{YYYY}{MM}-{SEQ:03d}',
        credit_note: 'CN-{YYYY}{MM}-{SEQ:03d}',
      },
    },
    catalog: [
      {
        id: 'cat_01',
        description: 'Systems Architecture & Engineering Consulting',
        unit: 'hrs',
        currency: 'USD',
        unitPriceMinor: 12000,
        discountPercent: 0,
      },
      {
        id: 'cat_02',
        description: 'Full-Stack Implementation & Security Audit',
        unit: 'project',
        currency: 'IDR',
        unitPriceMinor: 15000000,
        discountPercent: 0,
      },
    ],
    recurringTemplates: [
      {
        id: 'rec_01',
        name: 'Monthly Architecture Retainer',
        clientId: 'cli_01',
        currency: 'USD',
        frequency: 'monthly',
        nextRunDate: '2027-01-01',
        vatRatePercent: 0,
        whtRatePercent: 2,
        notes: 'Monthly engineering retainer.',
        lineItems: [
          {
            description: 'Monthly Systems Retainer',
            quantity: 1,
            unit: 'month',
            unitPriceMinor: 250000,
            discountPercent: 0,
          },
        ],
      },
    ],
    clients: [
      {
        id: 'cli_01',
        name: 'Acme Systems Pte. Ltd.',
        contact: 'Accounts Payable',
        taxId: '202612345K',
        email: 'ap@acmesystems.example',
        address: '1 Raffles Place, Singapore',
        defaultCurrency: 'USD',
        defaultPaymentTermsDays: 14,
      },
      {
        id: 'cli_02',
        name: 'PT Nusantara Digital Kreatif',
        contact: 'Finance Dept',
        taxId: '01.234.567.8-091.000',
        email: 'finance@nusantaradigital.example',
        address: 'Jl. Jend. Sudirman Kav. 52-53, Jakarta Selatan',
        defaultCurrency: 'IDR',
        defaultPaymentTermsDays: 30,
      },
    ],
    documents: [
      {
        id: 'doc_00',
        type: 'quotation',
        number: 'QUO-202612-001',
        status: 'accepted',
        convertedInvoiceId: 'doc_01',
        clientId: 'cli_01',
        currency: 'USD',
        issueDate: '2026-12-05',
        dueDate: '2026-12-19',
        lineItems: [
          {
            id: 'li_00',
            description: 'Distributed Consensus Engine Architecture & PRD',
            quantity: 1,
            unit: 'project',
            unitPriceMinor: 150000,
            discountPercent: 0,
          },
        ],
        documentDiscountType: 'fixed',
        documentDiscountMinor: 0,
        documentDiscountRatePercent: 0,
        vatRatePercent: 0,
        whtRatePercent: 2,
        payments: [],
        notes: 'Valid for 14 days from issue date.',
      },
      {
        id: 'doc_01',
        type: 'invoice',
        number: 'INV-202612-001',
        status: 'paid',
        sourceQuotationId: 'doc_00',
        receiptId: 'doc_02',
        clientId: 'cli_01',
        currency: 'USD',
        issueDate: '2026-12-11',
        dueDate: '2026-12-25',
        lineItems: [
          {
            id: 'li_01',
            description: 'Distributed Consensus Engine Architecture & PRD',
            quantity: 1,
            unit: 'project',
            unitPriceMinor: 150000,
            discountPercent: 0,
          },
        ],
        documentDiscountType: 'fixed',
        documentDiscountMinor: 0,
        documentDiscountRatePercent: 0,
        vatRatePercent: 0,
        whtRatePercent: 2,
        payments: [
          {
            id: 'pay_01',
            date: '2026-12-18',
            amountMinor: 147000,
            method: 'Wire Transfer',
            reference: 'TRX-998120',
            whtCertificateRef: 'WHT-2026-884',
            whtCertificateDate: '2026-12-19',
          },
        ],
        notes: 'Thank you for your business.',
      },
      {
        id: 'doc_02',
        type: 'receipt',
        number: 'RCT-202612-001',
        status: 'issued',
        sourceInvoiceId: 'doc_01',
        clientId: 'cli_01',
        currency: 'USD',
        issueDate: '2026-12-18',
        dueDate: '2026-12-18',
        lineItems: [
          {
            id: 'li_02',
            description: 'Distributed Consensus Engine Architecture & PRD',
            quantity: 1,
            unit: 'project',
            unitPriceMinor: 150000,
            discountPercent: 0,
          },
        ],
        documentDiscountType: 'fixed',
        documentDiscountMinor: 0,
        documentDiscountRatePercent: 0,
        vatRatePercent: 0,
        whtRatePercent: 2,
        payments: [
          {
            id: 'pay_01',
            date: '2026-12-18',
            amountMinor: 147000,
            method: 'Wire Transfer',
            reference: 'TRX-998120',
            whtCertificateRef: 'WHT-2026-884',
            whtCertificateDate: '2026-12-19',
          },
        ],
        notes: 'Official Tax & Payment Receipt for INV-202612-001.',
      },
    ],
  };
}

export function normalizeWorkspace(ws) {
  if (!ws || !ws.issuer || !Array.isArray(ws.clients) || !Array.isArray(ws.documents)) {
    throw new Error('Invalid workspace schema');
  }
  ws.schemaVersion = SCHEMA_VERSION;
  if (!ws.issuer.numbering) ws.issuer.numbering = {};
  if (!ws.issuer.numbering.quotation) ws.issuer.numbering.quotation = 'QUO-{YYYY}{MM}-{SEQ:03d}';
  if (!ws.issuer.numbering.invoice) ws.issuer.numbering.invoice = 'INV-{YYYY}{MM}-{SEQ:03d}';
  if (!ws.issuer.numbering.receipt) ws.issuer.numbering.receipt = 'RCT-{YYYY}{MM}-{SEQ:03d}';
  if (!ws.issuer.numbering.credit_note) ws.issuer.numbering.credit_note = 'CN-{YYYY}{MM}-{SEQ:03d}';

  if (!Array.isArray(ws.issuer.bankAccounts) || ws.issuer.bankAccounts.length === 0) {
    const legacy = ws.issuer.bankDetails || {};
    ws.issuer.bankAccounts = [
      {
        id: 'bank_default',
        label: legacy.bankName || 'Primary Account',
        currency: 'IDR',
        bankName: legacy.bankName || '',
        accountNumber: legacy.accountNumber || '',
        accountHolder: legacy.accountHolder || '',
        swiftCode: legacy.swiftCode || '',
      },
    ];
  }
  ws.issuer.bankDetails = { ...ws.issuer.bankAccounts[0] };
  if (!isSafeImageDataUrl(ws.issuer.signatureDataUrl)) ws.issuer.signatureDataUrl = '';
  if (!isSafeImageDataUrl(ws.issuer.qrisDataUrl)) ws.issuer.qrisDataUrl = '';
  if (!Array.isArray(ws.catalog)) ws.catalog = [];
  if (!Array.isArray(ws.recurringTemplates)) ws.recurringTemplates = [];
  return ws;
}

export function getEmptyWorkspace(keepIssuer = true, currentWorkspace = null) {
  const base = getDefaultWorkspace();
  const issuer = keepIssuer && currentWorkspace?.issuer
    ? JSON.parse(JSON.stringify(currentWorkspace.issuer))
    : base.issuer;
  return normalizeWorkspace({
    schemaVersion: SCHEMA_VERSION,
    issuer,
    clients: [],
    catalog: [],
    recurringTemplates: [],
    documents: [],
  });
}

export function deleteClient(workspace, clientId) {
  const lockedRef = (workspace.documents || []).some(
    (d) => d.clientId === clientId && d.status !== 'draft'
  );
  if (lockedRef) {
    return { ok: false, reason: 'Client is referenced by issued documents and cannot be deleted.' };
  }
  const recurringRef = (workspace.recurringTemplates || []).some((t) => t.clientId === clientId);
  if (recurringRef) {
    return { ok: false, reason: 'Client is referenced by a recurring invoice template and cannot be deleted.' };
  }
  workspace.clients = (workspace.clients || []).filter((c) => c.id !== clientId);
  for (const d of workspace.documents || []) {
    if (d.clientId === clientId && d.status === 'draft') d.clientId = '';
  }
  return { ok: true };
}

export function loadWorkspace() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = getDefaultWorkspace();
      saveWorkspace(seed);
      return seed;
    }
    return normalizeWorkspace(JSON.parse(raw));
  } catch (err) {
    console.warn('[BILL-GRID] Failed to load workspace, using default seed:', err);
    return getDefaultWorkspace();
  }
}

export function saveWorkspace(workspace) {
  const payload = JSON.stringify(workspace);
  const bytes = getStorageUsageBytes(payload);
  try {
    localStorage.setItem(STORAGE_KEY, payload);
    return { ok: true, bytes };
  } catch (error) {
    return { ok: false, bytes, error };
  }
}

export function getStorageUsageBytes(serializedStr = null) {
  const raw = serializedStr ?? (localStorage.getItem(STORAGE_KEY) || '');
  return new Blob([raw]).size;
}

/**
 * Deterministic Document Numbering with Collision Prevention.
 * Supports tokens: {TYPE}, {YYYY}, {MM}, {SEQ:03d} / {SEQ:04d}.
 */
export function generateNextDocumentNumber(workspace, type, issueDateStr = null) {
  const defaultTemplates = {
    quotation: 'QUO-{YYYY}{MM}-{SEQ:03d}',
    invoice: 'INV-{YYYY}{MM}-{SEQ:03d}',
    receipt: 'RCT-{YYYY}{MM}-{SEQ:03d}',
    credit_note: 'CN-{YYYY}{MM}-{SEQ:03d}',
  };
  const typeCodes = { quotation: 'QUO', invoice: 'INV', receipt: 'RCT', credit_note: 'CN' };

  const template = (workspace.issuer?.numbering?.[type]) || defaultTemplates[type] || 'DOC-{YYYY}{MM}-{SEQ:03d}';
  const dateObj = issueDateStr ? new Date(issueDateStr + 'T00:00:00') : new Date();
  const yyyy = String(dateObj.getFullYear());
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');

  // Inspect existing records of the same type to find highest sequence number
  let maxSeq = 0;
  const existingNumbers = new Set();
  for (const doc of workspace.documents || []) {
    if (doc.number) existingNumbers.add(doc.number);
    if (doc.type === type && doc.number) {
      // Extract trailing sequence digits (ignoring -REV-XX suffix if present)
      const baseNum = doc.number.replace(/-REV-\d+$/i, '');
      const match = baseNum.match(/(\d+)$/);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (parsed > maxSeq) maxSeq = parsed;
      }
    }
  }

  let nextSeq = maxSeq + 1;
  let candidate = '';
  do {
    candidate = template
      .replace(/\{TYPE\}/g, typeCodes[type] || type.toUpperCase().slice(0, 3))
      .replace(/\{YYYY\}/g, yyyy)
      .replace(/\{MM\}/g, mm)
      .replace(/\{SEQ:0?(\d+)d\}/g, (_, pad) => String(nextSeq).padStart(Number(pad), '0'))
      .replace(/\{SEQ\}/g, String(nextSeq));
    nextSeq += 1;
  } while (existingNumbers.has(candidate));

  return candidate;
}

/**
 * Compress an uploaded signature/stamp image into a < 50 KB monochrome PNG data URL.
 */
export function compressSignatureImage(file, maxWidth = 420, maxHeight = 140) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format'));
      img.onload = () => {
        let { width, height } = img;
        const scale = Math.min(1, maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const renderMonochrome = (w, h) => {
          canvas.width = w;
          canvas.height = h;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const data = imgData.data;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 20) {
              data[i + 3] = 0;
              continue;
            }
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum > 225) {
              data[i + 3] = 0;
            } else {
              const ink = lum < 128 ? 17 : Math.round(lum * 0.6);
              data[i] = ink;
              data[i + 1] = ink;
              data[i + 2] = ink;
            }
          }
          ctx.putImageData(imgData, 0, 0);
          return canvas.toDataURL('image/png');
        };

        let dataUrl = renderMonochrome(width, height);
        while (dataUrl.length * 0.75 > MAX_SIGNATURE_BYTES && width > 40 && height > 16) {
          width = Math.max(40, Math.round(width * 0.75));
          height = Math.max(16, Math.round(height * 0.75));
          dataUrl = renderMonochrome(width, height);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

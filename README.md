# BILL-GRID

Offline-first, zero-backend billing and tax documentation PWA for freelancers and solo engineers. Manages Quotations, Invoices, Credit Notes, Recurring Templates, and Tax & Payment Receipts with integer minor-unit arithmetic, dual-layer VAT + Withholding Tax (WHT), and A4 print-ready output.

## Run locally

Serve the repository with any static HTTP server so ES modules and the Service Worker load cleanly:

```bash
python3 -m http.server 8080
# or: npx serve .
```

Open `http://localhost:8080`. All fonts (`fonts/*.woff2`), icons (`icon.svg`), and scripts are bundled locally with zero external CDN requests.

## Core capabilities

- **Document lifecycle:** `Quotation (Draft → Sent → Accepted)` → 1-click convert → `Invoice (Draft → Issued → Partially Paid → Paid / Void)` → auto-generated `Tax & Payment Receipt`, plus `Credit Notes (CN-...)`, `REV-01` revisions, and `Void & Duplicate`.
- **Integer minor-unit math:** All line-item, discount, Output VAT (PPN/GST), Withholding Tax (PPh/WHT), and multi-currency (`IDR`, `JPY`, `USD`, `EUR`, `SGD`) calculations run in integer minor units.
- **Tax & ledger tooling:** 1-click tax presets, `OVERDUE` auto-detection, WHT certificate tracking, manual FX reporting snapshots, Annual Tax Summary, and formula-safe filtered `.csv` export.
- **Portability & security:** `localStorage` persistence with 3.5 MB quota guard, optional PBKDF2 + AES-256-GCM encrypted `.json` backups, and `< 50 KB` monochrome PNG auto-compression for signatures and QRIS codes.

## Layout

| Path | Role |
|---|---|
| `index.html`, `manifest.json`, `sw.js` | PWA shell, manifest, and offline cache |
| `css/tokens.css`, `css/layout.css` | Swiss-Japanese brutalist UI & `@media print` A4 rules |
| `js/calc.js` | Pure integer minor-unit math, FX snapshot, and tax summary |
| `js/store.js` | `localStorage` persistence, schema migration, deterministic numbering |
| `js/state-machine.js` | Lifecycle transitions, conversions, credit notes, recurring templates |
| `js/export.js`, `js/crypto.js` | Print pipeline, filtered CSV, `mailto:`, AES-GCM backup encryption |
| `js/app.js`, `js/modals.js` | Split-pane editor, live A4 preview, and modal controllers |

## Verify

Requires Node.js 22+ (zero npm dependencies):

```bash
node test.mjs    # 12 unit & invariant checks
node e2e.mjs     # Headless Chromium E2E, Service Worker, and A4 PDF check
```

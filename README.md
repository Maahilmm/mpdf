# mpdf

Free PDF tools that run entirely in the browser — no files are uploaded anywhere.

- **Invoice sets** (`#invoices`) — split a stack of invoices, delivery notes and POs into one PDF per invoice, named by invoice number
- **Split PDF** (`#split`) — custom ranges, fixed ranges (every N pages), extract all pages or selected pages; separate files or merged
- **JPG to PDF** (`#images`) — JPG/PNG/WebP to PDF with reorder, rotate, page size (A4 / Letter / same as image), orientation, margin, merge or one PDF per image. Phone-photo rotation (EXIF) is respected; untouched JPG/PNG files are embedded without re-compressing.

- **Weekly report** (`/weekly/`, password-protected) — builds the IGMH weekly pendings report from four Excel files (Pending items, Cleared items, Bill Entry, last week's report): the weekly report with real MVR/USD pivot tables, plus the worked Pending and Clearing files. Asks for missing vendor names, exchange rates and Bill Entry gaps before building.
- **Invoice check** (`#check`) — upload one invoice PDF (invoice + delivery note + PO) and the SAP screenshots. Checks invoice quantities against the delivery note (flags partial deliveries and whether the unit price matches the PO), invoice prices against the PO, and the SAP lines against the invoice: missing items, wrong quantities and wrong unit prices, with the SAP item number. Scanned pages and screenshots are read with Tesseract OCR in the browser; nothing is uploaded.
- **Fine calculator** (`/fines/`, open to everyone; the saved list needs the password) — late-delivery fine from the mailing date, received date, delivery period and invoice total: days late × 0.005 × invoice total, adjusted to 15% of the invoice total from 31 days late. Writes the delivery-extension email (copies into Outlook with the bold parts) for one or more POs. Saved POs sync between devices and it warns when the same PO, AGR, mailing and received dates are entered again.
- **Agreements** (`/agreements/`, open page; the details need the password) — search by agreement number (`2026/66` finds AGR-PR/2026/066) or vendor: end date, delivery period and, for rate contracts, the Annex rates. Imported from a `.json` file (Import agreements, when unlocked). The Fine calculator's AGR box searches the same list and fills in the delivery period.

The PDF tools have a thumbnail grid and a zoomable preview, and accepts files dropped anywhere on the page.

## Invoice sets — how it works
1. Add PDFs (any of three arrangements):
   - **Separate files, in order** — Invoice 1, DN 1, PO 1, Invoice 2… (groups every N files)
   - **One file per type** — all invoices, all DNs, all POs (set N = page N of each file)
   - **One combined PDF** — every N pages is a set
2. Names come from the first page of each set:
   - **Auto-detect** — "Invoice No: …", "Invoice #…", table headers, etc.
   - **Point to it** — click the invoice number on the first invoice; mpdf finds the same spot on the rest
   - **Pattern** — custom regular expression
3. Edit any name, then download a ZIP (or individual files).

Scanned PDFs without selectable text can't be read automatically — type the names in the table.

## Deploy (Cloudflare Pages)
Static site, no build step. In Cloudflare: **Workers & Pages → Create → Pages → Connect to Git** → pick `mpdf` →
- Framework preset: **None**
- Build command: *(empty)*
- Build output directory: `/`

## Local
```
python3 -m http.server 8000
```
then open http://localhost:8000

Code: `js/shared.js` (viewer, downloads, tabs), `js/core.js` (pure logic, tested in Node), `js/app.js` / `js/split.js` / `js/images.js` / `js/invcheck.js` (one per tool); the weekly report has its own page in `weekly/` (`weekly/weekly.js`). The weekly report's Excel reading and writing (including the pivot tables) is in `weekly/weekly-core.js`. The invoice check's parsing and matching is in `js/invcheck-core.js`; OCR runs in `js/ocr-worker.js` using the Tesseract build in `vendor/tesseract/`.

Libraries (bundled in `vendor/`): pdf-lib 1.17.1, pdf.js 6.2, JSZip 3.10.

## Password and sync

`/weekly/`, the Fine calculator's saved list (`/fines/api/*`) and the agreements data (`/agreements/api/*`) are behind one password gate (`functions/_middleware.js`, a Cloudflare Pages Function; `_routes.json` makes it run only for those paths). The Fine calculator page itself is open; it shows an Unlock box when the browser isn't signed in, and saves on the device until then. Set the password in Cloudflare: Pages project → Settings → Variables and Secrets → add an encrypted secret `WEEKLY_PASSWORD` (Production and Preview), then redeploy. Until it is set the page stays locked. A browser stays unlocked for 30 days or until **Lock** (footer) is pressed; changing the password signs out every browser.

Saved fines are stored in Cloudflare D1 (`functions/fines/api/entries.js`). Create a D1 database (Storage & Databases → D1) and bind it to the Pages project as `FINES_DB` (Settings → Bindings → D1 database), for Production and Preview. The table is created on first use. Without it the calculator still works, saving on that device only.

Agreements are stored in the same D1 database (`FINES_DB`, table `agreements`) by `functions/agreements/api/agreements.js`. Import file: `{ "agreements": [ { number, vendor, title, type: "rate"|"other", start, end, period: { n, unit, text }, rates: [ { code, item, unit, rate, currency, note } ], file, pages, flags, notes } ] }` (dates as YYYY-MM-DD).

# mpdf

Free PDF tools that run entirely in the browser — no files are uploaded anywhere.

- **Invoice sets** (`#invoices`) — split a stack of invoices, delivery notes and POs into one PDF per invoice, named by invoice number
- **Split PDF** (`#split`) — custom ranges, fixed ranges (every N pages), extract all pages or selected pages; separate files or merged
- **JPG to PDF** (`#images`) — JPG/PNG/WebP to PDF with reorder, rotate, page size (A4 / Letter / same as image), orientation, margin, merge or one PDF per image. Phone-photo rotation (EXIF) is respected; untouched JPG/PNG files are embedded without re-compressing.

- **Weekly report** (`/weekly/`, password-protected) — builds the IGMH weekly pendings report from four Excel files (Pending items, Cleared items, Bill Entry, last week's report): the weekly report with real MVR/USD pivot tables, plus the worked Pending and Clearing files. Asks for missing vendor names, exchange rates and Bill Entry gaps before building.
- **Invoice check** (`#check`) — upload one invoice PDF (invoice + delivery note + PO) and the SAP screenshots. Checks invoice quantities against the delivery note (flags partial deliveries and whether the unit price matches the PO), invoice prices against the PO, and the SAP lines against the invoice: missing items, wrong quantities and wrong unit prices, with the SAP item number. Scanned pages and screenshots are read with Tesseract OCR in the browser; nothing is uploaded.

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

## Weekly report password

`/weekly/` is behind a password gate (`functions/weekly/_middleware.js`, a Cloudflare Pages Function). Set the password in Cloudflare: Pages project → Settings → Variables and Secrets → add an encrypted secret `WEEKLY_PASSWORD` (Production and Preview), then redeploy. Until it is set the page stays locked. A browser stays unlocked for 30 days or until **Lock** (footer) is pressed; changing the password signs out every browser.

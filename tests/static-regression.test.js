const fs = require('node:fs');
const assert = require('node:assert/strict');

const backend = fs.readFileSync('code.gs', 'utf8');
const frontend = fs.readFileSync('app.js', 'utf8');
const config = fs.readFileSync('config.js', 'utf8');
const styles = fs.readFileSync('styles.css', 'utf8');

// Operational tab data must not remain persisted in the browser for 24 hours.
// All live financial/operational loaders must use the short memory-only cache.
for (const action of ['getHariEfektif', 'rekapPayroll', 'getPayrollHistory', 'getAnalisisPerforma', 'getLaporan', 'getSaldoSupplier']) {
  const calls = frontend.split('\n').filter(line => line.includes("apiCached('" + action + "'"));
  assert.ok(calls.length > 0, 'Expected cached loader for ' + action);
  for (const line of calls) {
    assert.match(line, /60 \* 1000/, action + ' must use a 60-second cache');
    assert.match(line, /persist: false/, action + ' must not persist operational data');
  }
}

has(frontend, /PREFIX: 'mem_v2_'/, 'New cache namespace must invalidate legacy long-lived browser cache');
has(frontend, /const cacheTtl = 60 \* 1000;/, 'Operational tab cache must be short-lived');
const autoLoginCode = frontend.slice(frontend.indexOf('async function tryAutoLogin()'), frontend.indexOf('async function bootstrap()'));
assert.match(autoLoginCode, /Promise\.allSettled\(\s*\[\s*api\('bootstrap'[\s\S]*?api\('getMe'/,
  'Auto-login must request bootstrap data and session identity concurrently');
assert.match(autoLoginCode, /if \(meResult\.status === 'rejected'\)[\s\S]*?S\.user = meResult\.value[\s\S]*?if \(bootstrapResult\.status === 'rejected'\)/,
  'Auto-login must preserve identity and offline fallback handling when bootstrap fails');
has(frontend, /persist: false/, 'Operational tab cache must not persist across browser sessions');
has(frontend, /inflight: \\{\\}/, 'API cache must track concurrent requests by cache key');
has(frontend, /inflightSignal: \\{\\}/, 'API cache must track the AbortSignal controlling each in-flight request');
has(frontend, /pendingSignal === requestSignal && !\\(requestSignal && requestSignal\\.aborted\\)/, 'Only requests with the same non-aborted signal may share an in-flight request');
has(frontend, /MEM\\.inflightSignal\\[key\\] = opts\\.signal \\|\\| null/, 'API cache must associate each request with its AbortSignal');
has(frontend, /if \\(MEM\\.inflight\\[key\\] === shared\\) \\{[\\s\\S]*?delete MEM\\.inflightSignal\\[key\\]/, 'Only the active request may clear its in-flight signal metadata');
has(frontend, /Object\\.keys\\(this\\.inflight\\)\\.filter\\(k => k\\.startsWith\\(p\\)\\)/, 'Invalidating a cache key must detach matching in-flight requests and signal metadata');


function has(text, pattern, message) {
  assert.match(text, pattern, message);
}

const indexHtml = fs.readFileSync('index.html', 'utf8');
const testingHtml = fs.readFileSync('index.testing.html', 'utf8');
const serviceWorker = fs.readFileSync('sw.js', 'utf8');

function readHtmlAssetVersion(html, tagName, attribute, assetName, label, tagFilter = () => true) {
  const tags = html.match(new RegExp('<' + tagName + '\\b[^>]*>', 'gi')) || [];
  const tag = tags.find(candidate => tagFilter(candidate) && candidate.includes(assetName + '?v='));
  assert.ok(tag, label + ' must reference ' + assetName + ' in its ' + tagName + ' tag');
  const attributeMatch = tag.match(new RegExp('\\b' + attribute + '="([^"]+)"', 'i'));
  assert.ok(attributeMatch, label + ' must use a quoted ' + attribute + ' attribute');
  const versionMatch = attributeMatch[1].match(/[?&]v=([^&#]+)/);
  assert.ok(versionMatch && versionMatch[1], label + ' must provide a non-empty ' + assetName + ' version');
  return versionMatch[1];
}

function readStaticAssetVersion(assetList, assetName, label) {
  const matchingLines = assetList.split(/\r?\n/).filter(line => line.includes(assetName + '?v='));
  const versions = matchingLines
    .map(line => {
      const assetOffset = line.indexOf(assetName + '?v=');
      return line.slice(assetOffset + assetName.length).match(/^\?v=([^'"\s,]+)/);
    })
    .filter(Boolean)
    .map(match => match[1]);
  assert.ok(versions.length > 0, label + ' must preload ' + assetName + ' in STATIC_ASSETS');
  assert.ok(versions.every(version => version === versions[0]), label + ' must not preload mixed versions of ' + assetName);
  return versions[0];
}

// Asset numbers may change on every release. The check verifies that the
// production page, testing page, and service-worker precache all agree.
for (const assetName of ['app.js', 'styles.css']) {
  const mainVersion = assetName === 'app.js'
    ? readHtmlAssetVersion(indexHtml, 'script', 'src', assetName, 'index.html')
    : readHtmlAssetVersion(indexHtml, 'link', 'href', assetName, 'index.html');
  const testingVersion = assetName === 'app.js'
    ? readHtmlAssetVersion(testingHtml, 'script', 'src', assetName, 'index.testing.html')
    : readHtmlAssetVersion(testingHtml, 'link', 'href', assetName, 'index.testing.html');

  if (assetName === 'app.js') {
    const mainPreload = readHtmlAssetVersion(indexHtml, 'link', 'href', assetName, 'index.html preload', tag => /\brel="preload"/i.test(tag));
    const testingPreload = readHtmlAssetVersion(testingHtml, 'link', 'href', assetName, 'index.testing.html preload', tag => /\brel="preload"/i.test(tag));
    assert.equal(mainPreload, mainVersion, 'Main app preload and executable script must use the same version');
    assert.equal(testingPreload, testingVersion, 'Testing app preload and executable script must use the same version');
  }

  const staticAssetsMatch = serviceWorker.match(/const STATIC_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(staticAssetsMatch, 'Service worker must define a STATIC_ASSETS list');
  const serviceWorkerVersion = readStaticAssetVersion(staticAssetsMatch[1], assetName, 'Service worker');
  assert.equal(serviceWorkerVersion, mainVersion, 'Service worker and production page must use the same ' + assetName + ' version');
  assert.equal(testingVersion, mainVersion, 'Testing and production pages must use the same ' + assetName + ' version');
}

const cacheVersionMatch = serviceWorker.match(/const CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/);
assert.ok(cacheVersionMatch && /^kueassyifa-v\d+$/.test(cacheVersionMatch[1]),
  'Service worker cache version must use the kueassyifa-v<number> release format');
assert.match(serviceWorker, /const CACHE_STATIC = CACHE_VERSION \+ '-static'/,
  'Static cache name must derive from CACHE_VERSION');
assert.match(serviceWorker, /const CACHE_DYNAMIC = CACHE_VERSION \+ '-dynamic'/,
  'Dynamic cache name must derive from CACHE_VERSION');

has(backend, /function apiSaveRekapDraft\s*\(/, 'Draft preparation API must exist');
has(backend, /function apiSubmitRekap\s*\(/, 'Final rekap API must exist');
has(backend, /function apiKaryawanBayarSupplier\s*\(/, 'Supplier payment API must exist');
has(backend, /function apiGetTitipanKaryawan\s*\(/, 'Employee consignment summary API must exist');
has(backend, /getMyPayrollSummary: p => apiGetMyPayrollSummary\(p\.token, p\.bulan\)/, 'Employee income route must be registered');
has(backend, /function apiGetMyPayrollSummary\(token, bulan\)[\s\S]*?requireRole\(token, \['karyawan'\]\)[\s\S]*?String\(b\.userId\) === String\(sess\.id\)/, 'Employee income API must be scoped to the authenticated employee');
has(backend, /addColumnIfMissing\('Kas', 'userId', ''\)/, 'Cash ledger must support employee-linked expense entries');
has(backend, /Bonus antar harus berupa pengeluaran dan memiliki penerima karyawan/, 'Delivery bonus must require an employee and be an expense');
has(backend, /bonusAntarKas = getSheetData\('Kas'\)/, 'Payroll must include employee-linked delivery bonus expenses');
has(frontend, /Penerima bonus antar \(pilih jika kategori Bonus Antar\)/, 'Additional cash expense form must support a bonus recipient');
if (/id:'bonus-antar', label:'Bonus Antar'/.test(frontend)) throw new Error('Standalone delivery bonus menu must be removed');

has(frontend, /Pendapatan Saya/, 'Employee home must show monthly income summary');
has(frontend, /api\('getMyPayrollSummary'/, 'Employee home must load its own payroll summary');

has(backend, /const recentKas = kas\.slice\(-10\)\.reverse\(\)/, 'Dashboard must map recent cash transactions');
has(frontend, /'kas': \(\) => cached\('getKas', \{ token: S\.token \}, 'kas'\)/, 'Buku Kas tab must load the full ledger independently from dashboard recent transactions');
has(frontend, /const all = S\.kas \|\| \[\]/, 'Buku Kas pagination must use the full cash ledger, not dashboard recentKas');

has(backend, /metode:k\.metode \|\|/, 'Dashboard recent cash transactions must expose payment method with legacy fallback');
assert.ok(backend.includes("match(/\\\\[(Tunai|QRIS|Transfer)\\\\]\\\\s*$/i)"), 'Dashboard legacy payment method parser must match bracketed methods');
has(backend, /DRAFT_REKAP\|/, 'Draft marker must be present in backend');
has(frontend, /data-act="submit-rekap"/, 'Main recap submit remains available alongside optional supplier preparation');
has(frontend, /data-drop-search/, 'Frontend must include product search');
assert.ok(styles.includes('.list-item[hidden]{display:none!important}'), 'Filtered catalog rows must be hidden even when list-item uses display:flex');
// Catalog live-search regression guards.
has(frontend, /data-katalog-search/, 'Catalog must expose a product search input');
has(frontend, /data-katalog-row/, 'Catalog products must expose searchable rows');
has(frontend, /data-supplier-id=/, 'Catalog rows must expose supplier IDs for filtering');
has(frontend, /katalog-supplier-toggle/, 'Catalog must support selecting multiple suppliers');
const supplierChipSelector = "Array.from(document.querySelectorAll('[data-act=\"katalog-supplier-toggle\"]')).forEach";
assert.ok(frontend.indexOf(supplierChipSelector) >= 0 && frontend.lastIndexOf(supplierChipSelector) > frontend.indexOf(supplierChipSelector), 'Both supplier chip handlers must update all selected chips');
assert.ok(frontend.includes('function applyKatalogFilter()'), 'Catalog search and supplier filters must share one filter function');
assert.ok(frontend.includes("row.style.setProperty('display', 'none', 'important')"), 'Non-matching catalog rows must be hidden inline even when stale CSS is cached');
assert.ok(frontend.includes("Array.from(document.querySelectorAll('[data-katalog-row]'))"), 'Catalog search must query all product rows');
has(frontend, /data-katalog-count/, 'Catalog search must update visible result count');
has(frontend, /data-katalog-empty/, 'Catalog search must show an empty state when no products match');

has(config, /API_URL\s*:/, 'Frontend API URL must be configurable');

// Transaction-safety regression guards for the fixes in this PR.
has(backend, /function beginWriteJournal\s*\(/, 'Write journal helper must exist');
has(backend, /function rollbackWriteJournal\s*\(/, 'Rollback helper must exist');
has(backend, /const journal = beginWriteJournal\(\['Konsinyasi'\]\)/, 'Draft writes must use rollback journal');
has(backend, /appendObjectsByHeaders\(pengSheet,\s*pRows\)/, 'Expense rows must be written by header name');
has(backend, /appendObjectsByHeaders\(konsinyasiSheet,\s*kRows\)/, 'Consignment rows must be written by header name');
has(backend, /Notifikasi setoran gagal, transaksi tetap tersimpan/, 'Submit notification failure must not mask a saved transaction');

has(backend, /seenItems\s*=\s*\{\}/, 'Draft must reject duplicate catalog IDs');
has(backend, /Number\.isFinite\(rawSisa\).*Math\.floor\(rawSisa\)!==rawSisa/, 'Draft must validate integer remaining quantities');
has(backend, /Ditemukan draft ganda untuk item/, 'Duplicate existing draft records must be detected');
has(backend, /const row=i\+1, changes=\{\}, journal=beginWriteJournal\(\['Setoran'\]\)/, 'Setoran edits must use rollback journal');
has(backend, /appendObjectsByHeaders\(sheet, \[\{id:'KS'/, 'Stock card entries must be written by header name');
has(backend, /Notifikasi persetujuan gagal, transaksi tetap disetujui/, 'Approval notification failure must not mask an approved transaction');


const requiredSheets = [
  'Konsinyasi',
  'BayarTitipanKaryawan',
  'Setoran',
  'SetoranDetail',
  'Distribusi',
  'Katalog',
  'Suppliers'
];
for (const sheet of requiredSheets) {
  assert.ok(backend.includes("name: '" + sheet + "'"), 'Missing database schema for sheet: ' + sheet);
}

has(backend, /const sampai = filter\.sampai \? new Date\(filter\.sampai \+ 'T00:00:00'\) : new Date\(\)/, 'Report end date must be normalized to local midnight before the inclusive range is applied');
has(backend, /perHari: Object\.keys\(perHari\)\.sort\(\)\.map/, 'Reports must expose exact daily sales, cost, and operating expense totals');
has(backend, /perHari\[tanggalSetoran\]\.profit \+= profit/, 'Daily profit must be calculated from each sold item and its actual cost price');
has(frontend, /\(laporan\.perHari \|\| \[\]\)\.forEach/, 'Profit dashboard must use exact daily profit data from the report');
assert.doesNotMatch(frontend, /avgMargin/, 'Profit dashboard must not estimate each day using the whole-period average margin');


const mapperStart = backend.indexOf('function mapSetoran(');
const mapperEnd = backend.indexOf('\n}', mapperStart);
assert.ok(mapperStart >= 0 && mapperEnd > mapperStart, 'Setoran mapper must exist');
assert.ok(!backend.slice(mapperStart, mapperEnd).includes("getSheetData('BayarTitipanKaryawan')"), 'Setoran mapper must not reread supplier payments for every row');
has(backend, /function buildTitipanTotalsBySetoran\s*\(/, 'Supplier payment totals must be aggregated once per setoran response');
has(backend, /function _clearSheetCache\(name\)[\s\S]*?delete __sheetCache\[name\]/, 'Sheet cache must support targeted invalidation');
const submitLockPos = backend.indexOf('function apiSubmitRekap(');
const submitRefreshPos = backend.indexOf("_clearSheetCache('BayarTitipanKaryawan')", submitLockPos);
const submitPaymentReadPos = backend.indexOf("const bayarTitipanData = getSheetData('BayarTitipanKaryawan')", submitRefreshPos);
assert.ok(submitLockPos >= 0 && submitRefreshPos > submitLockPos && submitPaymentReadPos > submitRefreshPos, 'Supplier payment cache must be invalidated after lock and before refreshed read');
has(backend, /pending\.map\(s => mapSetoran\(s, titipanTotals\)\)/, 'Admin dashboard must reuse the aggregated supplier payment totals');
has(backend, /getSheetData\('Setoran'\)\.map\(s => mapSetoran\(s, titipanTotals\)\)/, 'Setoran list must reuse the aggregated supplier payment totals');


// Accounting regression guards: supplier payment methods are metadata only.
 // Supplier payments must not be deducted again from employee handover or QRIS/transfer receipts.
has(backend, /const totalTitipanTunai = allRelevantPayments\.filter\(b => String\(b\.metode \|\| 'Tunai'\) === 'Tunai'\)\.reduce/, 'Daily submit must include supplier payments linked to individual supplier reports exactly once');
has(backend, /const uangDisetor = totalTunai;/, 'Setoran must preserve the actual cash amount entered by the employee');
has(backend, /!\['Tunai','QRIS','Transfer'\]\.includes\(metode\)/, 'Supplier payments must support Tunai, QRIS and Transfer');
has(backend, /if \(iTotalSistem < 0 \|\| iPengeluaran < 0\)/, 'Approval must require system sales and operating expense fields');
has(backend, /const tunaiDiserahkan=nt;/, 'Admin edits must preserve actual cash and not subtract operating expenses again');
has(backend, /ns-totalTitipanDibayar-\(nt\+nq\+ntr\+np\)/, 'Admin-edited setoran variance must include supplier payments and operating expenses');
has(backend, /const uangDisetor = totalTunai;/, 'Employee cash handover must not deduct operating expenses a second time');
has(backend, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Main cash must record actual reported receipts after supplier payments and operating expenses');

has(backend, /kategori:'Setoran Lapak Bersih'/, 'Approval must post net settlement cash as a single inflow');
if (/kategori:'Pembayaran Titipan Supplier'/.test(backend)) throw new Error('Supplier payments must not create main-cash outflow entries');
has(backend, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Operating expenses must already be reflected in actual reported receipts and not deducted twice');
has(frontend, /data-f="metode"/, 'Supplier payment form must allow choosing the actual payment method');
has(frontend, /QRIS/, 'Frontend must display QRIS as a payment method');
has(frontend, /Tunai yang diserahkan karyawan/, 'Frontend must show net cash handed over by employee');
has(frontend, /Titipan dibayar Tunai \(informasi\)/, 'Supplier payment must be shown as informational, not a deduction');

has(backend, /\['id','status','totalSistem','totalTunai','totalQris','pengeluaran','lapakId'/, 'Approval preflight must require system sales, gross cash and operating expense fields');
if (/data-f="uangDisetor"/.test(frontend)) throw new Error('Admin edit form must not expose legacy net-deposit field when ledger uses gross cash and separate expenses');

// Carry-over visibility must match the backend's all-unlinked-payment calculation.
has(backend, /formatDate\(b\.tanggal\) === tgl \|\| !b\.setoranId/, 'Employee summary must include older unlinked supplier payments');
has(backend, /tanggal: formatDate\(b\.tanggal\)/, 'Supplier payment history must expose payment date');
has(frontend, /filter\(x => !x\.setoranId \|\| supplierReportIds\.has\(String\(x\.setoranId\)\)\)/, 'Employee summary must include unlinked and newly submitted supplier payments without double counting');
has(frontend, /const tunaiDiserahkan = tunai;/, 'Cash handover preview must preserve the actual cash amount entered by the employee');
has(frontend, /Belum tertaut ke laporan setoran/, 'Unlinked supplier payments must be labeled as informational history, not a future deduction');

has(backend, /const nominalBayar=Number\(payload\.nominalBayar\)/, 'Employee supplier payment must accept an editable partial payment amount');
has(backend, /JSON\.stringify\(allocations\.map\(x=>\(\{id:x\.id,amount:x\.amount\}\)\)\)/, 'Partial supplier payment must persist exact per-invoice allocations');
has(backend, /journalSetValue\(journal,ks,item\.row,iUtang\+1,item\.remaining\)/, 'Partial supplier payment must preserve remaining supplier debt');
has(backend, /item\.current\+allocationMap\[item\.id\]/, 'Cancelling a partial payment must restore only its recorded allocation amount');
has(frontend, /data-f="nominalBayar"/, 'Employee supplier payment form must allow editing payment amount');
has(frontend, /__PARTIAL_PAYMENT_REQUIRES_UPDATED_BACKEND__/, 'Legacy backend must safely reject partial payments rather than charge the full supplier debt');

has(frontend, /data-titipan-qty/, 'Supplier payment form must allow editing remaining cake quantity for each product');
has(frontend, /Sisa kue/, 'Supplier payment form must label editable quantity as remaining cakes');
has(frontend, /qtyDrop.*qtySisa|qtySisa.*qtyDrop/, 'Supplier payment form must calculate payable quantity from received minus remaining cakes');
has(frontend, /data-titipan-total/, 'Supplier payment form must show recalculated payable total from product quantities');
has(frontend, /adjustments/, 'Supplier payment request must submit per-product quantity adjustments');
has(backend, /payload\.adjustments/, 'Backend must validate supplier invoice quantity adjustments');
has(backend, /qtyDrop.*adjustmentMap\[id\]|adjustmentMap\[id\].*qtyDrop/, 'Backend must reject remaining quantities that exceed received quantity');
has(backend, /diSisa/, 'Backend must persist remaining cake quantities to SetoranDetail');
has(backend, /row\.qtyLaku\*row\.hargaTitip/, 'Backend must recalculate payable debt from adjusted sold quantity and supplier price');
has(backend, /paidIds\[id\]/, 'Backend must prevent changing quantities on invoices with previous payments');
has(backend, /const paidSibling = draftKey && data\.some/, 'Employee adjustment must stop when a duplicate sibling invoice already has a payment');
has(backend, /Ajukan koreksi kepada admin agar pembayaran lama tetap diperhitungkan/, 'Duplicate paid invoice correction must be routed to admin');

has(frontend, /totalTitipanQris/, 'Employee settlement preview must separate supplier QRIS payments');
has(frontend, /totalTitipanTransfer/, 'Employee settlement preview must separate supplier transfer payments');
has(backend, /const qrisBersih = totalQris/, 'QRIS receipts are not reduced by supplier payment metadata');
has(backend, /const transferBersih = totalTransfer/, 'Transfer receipts are not reduced by supplier payment metadata');
has(frontend, /api\('getKaryawanDashboard'/, 'Employee reload should use the combined dashboard response');
if (/api\('getTitipanKaryawan'/.test(frontend.slice(frontend.indexOf('async function reloadKaryawan'), frontend.indexOf('async function karyawanSaveDrop')))) throw new Error('Employee reload must not fetch titipan a second time');

has(frontend, /data-locked-total/, 'Live supplier invoice total must include locked rows after previous partial payments');
has(frontend, /let total = Number\(wrap\.dataset\.lockedTotal\) \|\| 0/, 'Editing supplier quantities must preserve locked outstanding balances in the live total');


// Supplier invoice reconciliation regressions: active payment allocations must
// reduce the displayed balance exactly once and fully paid invoices must disappear.
has(backend, /const paidAmountById = \{\}/, 'Employee supplier summary must aggregate active payments by invoice ID');
has(backend, /originalUtang - \(paidAmountById\[id\] \|\| 0\)/, 'Supplier invoice balance must reconcile against exact payment allocations');
has(backend, /Math\.min\(currentUtang, saldoTerhitung\)/, 'Reconciliation must avoid subtracting payments twice when Konsinyasi.utang is already a remaining balance');
has(backend, /if \(saldo <= 0\) return/, 'Fully paid invoices must not reappear in the pending supplier list');
has(backend, /remainingPayment = Math\.max\(0, Number\(b\.totalBayar\) \|\| 0\)/, 'Legacy payment records without per-invoice amounts must be reconciled conservatively');

has(backend, /const reconciled=originalUtang>0\?Math\.min\(currentUtang,Math\.max\(0,originalUtang-\(paidAmountById\[String\(data\[i\]\[iId\]\)\]\|\|0\)\)\):currentUtang/, 'Payment endpoint must reconcile allocated amounts before accepting another supplier payment');

// Legacy TESTING Kas sheets may not yet contain optional category/method columns.
// Supplier payment and setoran approval must require only columns needed to write a safe ledger row.
has(backend, /hasHeaders\(kasSheet, \['id','tanggal','keterangan','tipe','nominal','saldo'\]\)/, 'Supplier payment must support legacy Kas sheets without optional category column');
const supplierPayStart = backend.indexOf('function apiBayarSupplier(');
const supplierPayEnd = backend.indexOf('\nfunction ', supplierPayStart + 10);
const supplierPayCode = backend.slice(supplierPayStart, supplierPayEnd);
const approveStart = backend.indexOf('function apiApproveSetoran(');
const approveEnd = backend.indexOf('\nfunction ', approveStart + 10);
const approveCode = backend.slice(approveStart, approveEnd);
has(approveCode, /totalSistem/, 'Setoran approval must use gross system sales as the sales basis');
has(approveCode, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Main cash must start from actual received totals, not reconstructed system profit');
if (/totalPenjualan\s*-\s*totalPembayaranSupplier/.test(approveCode)) throw new Error('Cash approval must not reconstruct actual receipts by deducting supplier payments again');
if (/hasHeaders\(kasSheet, \['id','tanggal','keterangan','tipe','kategori','nominal','saldo'\]\)/.test(supplierPayCode + approveCode)) throw new Error('Optional Kas category must not block supplier payment or setoran approval');
has(frontend, /Penerimaan belum diisi/, 'Employee rekap must clearly warn when sales exist but all payment channels are zero');
has(frontend, /Pengeluaran operasional \(sudah digunakan\)/, 'Employee rekap must display operating expenses separately');
has(frontend, /Kekurangan tunai/, 'Negative cash handover must be labeled as a shortfall, not an amount to hand over');

// Search coverage for both roles and supplier bill aggregation across lapaks.
has(frontend, /data-drop-search/, 'Employee drop form must search cake and supplier names');
has(frontend, /data-dist-search/, 'Admin stock drop must search cakes and suppliers');
has(frontend, /data-supplier-search/, 'Admin supplier list must support supplier search');
has(frontend, /data-bill-supplier-search/, 'Consolidated supplier bill list must be searchable');
has(backend, /lapakBreakdown/, 'Supplier invoice detail must consolidate same product across lapaks while retaining lapak breakdown');
has(backend, /function getKasbonOutstandingMap_/, 'Kasbon payments must be allocated against outstanding balances');
has(backend, /Pembayaran melebihi sisa kasbon/, 'Kasbon receipt must not exceed outstanding balance');
has(backend, /const kasbonMap = getKasbonOutstandingMap_/, 'Payroll deduction must use remaining kasbon after received payments');
has(frontend, /Terima Pembayaran Kasbon \(uang masuk\)/, 'Admin kasbon form must offer receiving employee repayments');


// Search/cache and money-ledger regressions.
has(frontend, /function setSearchRowVisible_\(row, visible\)/, 'Search rows must use one visibility helper');
has(frontend, /row\.style\.setProperty\('display', 'none', 'important'\)/, 'Search must hide flex/card rows even when component CSS overrides the hidden attribute');
has(frontend, /data-rekap-search/, 'Employee end-of-day recap must also search product and supplier names');
has(frontend, /data-rekap-row data-search=/, 'Employee recap rows must expose searchable product and supplier text');
has(frontend, /data-titipan-supplier-search/, 'Employee supplier bills must be searchable');
has(frontend, /sourceBreakdown/, 'Grouped supplier bills must retain per-date and per-lapak source detail');
has(backend, /const key=\[katalogId,harga,susulan\?'susulan':'titipan'\]\.join\('\|'\)/, 'Same supplier item and price must group across dates and lapaks');
has(backend, /const kasRow=\{id:kasId,tanggal:now,keterangan:keteranganKas,tipe:'Masuk'/, 'Receiving employee kasbon must create a cash ledger inflow');
has(backend, /beginWriteJournal\(\['Kasbon','Kas'\]\)/, 'Kasbon receipt and cash ledger entry must be saved atomically');
has(backend, /rollbackWriteJournal\(journal\)/, 'Failed kasbon receipt must roll back both sheets');
has(backend, /payload\.requestKey/, 'Kasbon submit must use an idempotency key to prevent duplicate receipts');
has(frontend, /data\.requestKey = 'KASBON-'/, 'Admin kasbon submission must send an idempotency key');
has(frontend, /api\('getKas', \{ token:S\.token, limit:50 \}\)/, 'Admin cash balance must refresh after a kasbon receipt');

// Asset version checks ensure existing browser/service-worker caches get the corrected UI.

// Once an invoice is linked to a submitted setoran, employee adjustment must be locked in UI and API.
has(backend, /canAdjust: !paidIds\[id\] && !String\(k\.setoranId \|\| ''\)/, 'Submitted supplier invoices must render as locked for employees');
has(backend, /if\(row\.setoranId\) return \{success:false,message:'Laporan lapak sudah dikirim/, 'Backend must refuse post-submit employee quantity edits even if the client bypasses UI');


// New supplier reporting and setoran accounting rules.
if (/Masih ada tagihan titip jual yang belum dibayar/.test(backend)) throw new Error('Unpaid supplier invoices must not block daily settlement submission');
has(backend, /expectedRemainingUtang > 0 \? String\(draft\.status\) === 'Pending' : String\(draft\.status\) === 'Bayar'/, 'Submitted supplier report must retain pending status until its reconciled balance reaches zero');
has(backend, /totalTitipanDibayar = totalTitipanTunai \+ totalTitipanQris \+ totalTitipanTransfer/, 'Supplier payments must be included in setoran reconciliation');
has(backend, /totalPenjualanUntukSelisih - totalTitipanDibayar - \(totalTunai \+ totalQris \+ totalTransfer \+ totalPengeluaran\)/, 'Setoran variance must include supplier payments and operating expenses');
has(backend, /const expectedRemainingUtang = Math\.max\(0, expectedUtang - \(paidAmountByDraftId\[String\(draft\.id\)\] \|\| 0\)\)/, 'Final settlement must validate supplier draft against remaining debt after partial payments');
has(backend, /const paidAmountByDraftId = \{\}/, 'Final settlement must reconcile supplier payment allocations by invoice before validating drafts');
has(backend, /if\(old && paidIds\[old\.id\]\) \{[\s\S]*?Jangan mengembalikan utang ke nilai awal/, 'Re-saving a partially paid draft must preserve its remaining balance');
has(backend, /const dropMap = \{\}/, 'Supplier report must recover received stock for a draft not yet linked to a daily settlement');
has(backend, /qtySisa = hasDetail \? \(Number\(detail\.qtySisa\) \|\| 0\) : Math\.max\(0, qtyDrop - \(Number\(k\.qtyLaku\) \|\| 0\)\)/, 'Unsubmitted supplier report must show the correct remaining stock');
has(backend, /canAdjust: !paidIds\[id\] && !String\(k\.setoranId \|\| ''\) && !String\(k\.catatan \|\| ''\)\.startsWith\('DRAFT_REKAP\|'/, 'Draft stock corrections must be made in the main recap form, not the payment modal');
has(frontend, /Sisa tagihan supplier \(belum dibayar\)/, 'Employee recap must display remaining unpaid supplier debt');
has(frontend, /Tidak wajib melunasi semua supplier untuk mengirim laporan/, 'Report confirmation must explicitly allow submission before all suppliers are paid');
has(frontend, /Laporan Sisa per Supplier/, 'Daily recap must provide the optional per-supplier preparation section');
has(frontend, /const pengeluaranTotal = \$\$\('\[data-peng-row\]'\)\.reduce/, 'Daily report submit must collect all expense rows before confirmation');
assert.doesNotMatch(frontend, /const pengeluaranTotal = \$\('\[data-peng-row\]'\)\.reduce/, 'Daily report submit must not call reduce on a single DOM element');
has(frontend, /const rekapItems = \(d\.distribusi \|\| \[\]\)\.slice\(\)\.sort/, 'All recap items must be retained and sorted with supplier consignment cakes first');
has(frontend, /\$\{rekapItems\.map\(it =>/, 'Recap must render the full sorted distribution list');
has(backend, /Supplier boleh dibayar setelah laporan dikirim/, 'Backend must permit reporting before supplier payment is completed');
has(backend, /status:'Pending'/, 'Unpaid supplier invoices created during report submission must remain pending');
has(frontend, /data-act="prepare-rekap-supplier"/, 'Main recap must offer per-supplier preparation controls');
has(frontend, /function prepareRekapDraft\(supplierId\)/, 'Supplier draft preparation remains a separate optional action');
has(frontend, /total - totalTitipan - \(tunai \+ qris \+ transfer \+ pengeluaran\)/, 'Employee preview must use the same reconciliation formula as backend');


// Admin navigation simplification: group related work and keep secondary views inside their parent screens.
has(frontend, /function showMoreMenu\(\)[\s\S]*?Operasional & Stok[\s\S]*?Pengadaan[\s\S]*?Pesanan Pelanggan[\s\S]*?Supplier & Keuangan[\s\S]*?Administrasi Karyawan[\s\S]*?Data & Pengaturan[\s\S]*?Laporan & Analisis/, 'Admin menu must be organized into clear work groups');
has(frontend, /placeholder="🔍 Cari fitur admin\.\.\."/, 'Admin menu search must use clear wording');
for (const id of ['distribusi','kartu-stok','belanja','jadwal','retur','pesanan-pelanggan','pesanan','konsinyasi','tutup-buku','absensi','kasbon','payroll','katalog','suppliers','lapak','harga-tingkat','users','profil','laporan','analisis-performa','analytics','dashboard-profit']) {
  has(frontend, new RegExp("id:'" + id + "'"), 'Admin menu destination must remain available: ' + id);
}
has(frontend, /data-tab="kalender-pesanan"[^>]*>[^<]*|data-tab="kalender-pesanan"/, 'Calendar must remain accessible from customer orders');
has(frontend, /data-tab="template-box"/, 'Box templates must remain accessible from customer orders');
has(frontend, /html \+= tabRiwayatBayarSupplier\(true\)/, 'Supplier payment history must remain visible within supplier billing');
has(frontend, /html \+= tabAbsensiHariIni\(true\)/, 'Daily attendance must remain embedded in the unified attendance screen');
has(frontend, /data-tab="absensi"/, 'Attendance recap must remain accessible from daily attendance');
has(frontend, /data-tab="setting-payroll"/, 'Payroll settings must remain accessible from payroll');
has(frontend, /data-tab="payroll"/, 'Payroll screen must remain accessible from payroll settings');


// Admin home simplification: surface actionable summaries and keep the landing screen concise.
has(frontend, /Ringkasan Hari Ini[\s\S]*?Perlu Perhatian[\s\S]*?Akses Cepat[\s\S]*?Kas Terbaru/, 'Admin home must show a clear follow-up panel and concise sections');
has(frontend, /data-tab="konsinyasi"/, 'Admin home must provide a direct route to supplier obligations');
has(frontend, /recentKas\.slice\(0, 5\)/, 'Admin home must limit recent cash activity to five entries');


has(backend, /reopenRejectedSetoran: p => apiReopenRejectedSetoran\(p\.token, p\.id\)/, 'Rejected setoran must expose an admin-only reopen route');
has(backend, /function apiReopenRejectedSetoran\(token, idSetoran\)/, 'Rejected setoran reopen API must exist');
has(backend, /String\(data\[i\]\[iStatus\]\) !== 'rejected'/, 'Only rejected setoran may be reopened');
has(backend, /linkedPayments\.length/, 'Reopening must not disrupt supplier payments already carried forward');
has(backend, /Rincian penjualan, stok, dan tagihan supplier tetap memakai data semula/, 'Reopening must preserve existing sale, stock, and supplier invoice records');
has(frontend, /reopen-rejected-setoran/, 'Rejected setoran history must offer a safe re-review action');
has(frontend, /async function reopenRejectedSetoran\(id\)/, 'Admin must confirm before reopening a rejected setoran');
has(frontend, /Koreksi angka/, 'Rejected setoran history must allow correction of settlement figures');

// Admin setoran inbox: always fetch fresh and never hide pending rows behind history filters.
has(frontend, /'setoran': \(\) => api\('getSetoranList', \{ token: S\.token, filter: \{\} \}\)/, 'Admin setoran inbox must bypass cache and fetch all statuses on tab open');
has(frontend, /const pending = list\.filter\(s => s\.status === 'pending'\);[\s\S]*?if \(s\.status === 'pending'\) return false;/, 'Pending inbox must remain independent from historical filters');
has(frontend, /async function refreshSetoran\(\)/, 'Admin must have a manual fresh reload for the setoran inbox');
has(frontend, /Filter hanya diterapkan pada riwayat/, 'Date, outlet and status filters must not hide pending inbox items');
has(frontend, /refresh-setoran/, 'Setoran UI must expose a refresh control');

// Admin setoran clarity: pending actions and historical outcomes are visibly separated.
has(frontend, /Menunggu Pemeriksaan[\s\S]*?Tolak Setoran[\s\S]*?Terima Setoran/, 'Admin setoran must make pending review actions explicit');
has(frontend, /pageApproved/, 'Accepted settlements must have a dedicated history group');
has(frontend, /pageRejected/, 'Rejected settlements must have a dedicated history group');
has(frontend, /Lihat alasan dan detail/, 'Rejected settlement history must provide access to its details');


// Customer order screen: make order status counts and history visibility explicit.
for (const token of ['countDipesan', 'countSiap', 'countSelesai', 'countBatal']) {
  has(frontend, new RegExp(token), 'Customer orders must summarize each operational status: ' + token);
}
has(frontend, /Tampilkan Riwayat/, 'Customer orders must clearly label the history toggle');
has(frontend, /Sembunyikan Riwayat/, 'Customer orders must explain how to hide completed history');


// Admin supplier balance UI: distinguish outstanding obligations from paid history.
has(frontend, /Total Tagihan Belum Dibayar/, 'Supplier page must label outstanding balances clearly');
has(frontend, /Total tercatat sudah dibayar/, 'Supplier page must separate paid history from outstanding balances');
has(frontend, /Tagihan yang Perlu Dibayar/, 'Supplier page must group payable supplier invoices explicitly');
has(frontend, /Rincian Tagihan/, 'Supplier page must use an explicit invoice detail action');
has(frontend, /Proses Pembayaran/, 'Supplier page must use an explicit payment action');
has(frontend, /statusLabel = belumDibayar \? 'Belum dibayar' : item\.status === 'Bayar' \? 'Lunas'/, 'Supplier transaction history must translate internal states into clear labels');
has(frontend, /Riwayat Pembayaran/, 'Supplier page must provide a direct route to payment history');
has(backend, /pendingCount:0,totalDibayar:0,countDibayar:0/, 'Supplier balance summary must expose pending and paid totals separately');
has(backend, /if \(String\(k\.status\) === 'Pending'\)[\s\S]*?balanceMap\[sid\]\.pending \+= Math\.max\(0,Number\(k\.utang\)\|\|0\)/, 'Supplier balance must calculate outstanding invoices from remaining pending balances');
has(backend, /getSheetData\('BayarTitipanKaryawan'\)[\s\S]*?balanceMap\[sid\]\.totalDibayar \+= amount/, 'Supplier balance must include active employee payments, including partial payments');
has(backend, /getSheetData\('PembayaranSupplierAdmin'\)[\s\S]*?balanceMap\[sid\]\.totalDibayar \+= amount/, 'Supplier balance must include admin payments from the dedicated supplier ledger');
has(backend, /String\(k\.status\) !== 'Bayar' \|\| !String\(k\.kasId \|\| ''\)/, 'Only legacy paid invoices explicitly linked to Kas are counted in legacy payment totals');


// Supplier invoice detail and payment confirmation use the backend's grouped source breakdown.
has(frontend, /function renderSupplierDebtDetailRows\(detail\)/, 'Supplier detail must use a shared renderer for grouped invoice rows');
has(frontend, /sourceBreakdown \|\| item\.lapakBreakdown/, 'Supplier detail must read the backend source breakdown');
has(frontend, /source\.tanggal/, 'Supplier detail must show the source transaction date');
has(frontend, /source\.lapakNama/, 'Supplier detail must show the source outlet');
has(frontend, /Konfirmasi Pembayaran Supplier/, 'Supplier payment must have an explicit confirmation screen');
has(frontend, /seluruh tagihan berstatus belum dibayar milik supplier ini, dari semua lapak/, 'Payment confirmation must disclose that all pending supplier invoices across outlets are paid together');
has(frontend, /Konfirmasi '\s*\+ fmtRp\(detail\.total\)/, 'Payment confirmation must display the payable total');
has(frontend, /S\.riwayatBayarSupplier = await api\('getRiwayatBayarSupplier'/, 'Successful supplier payment must refresh payment history');
has(frontend, /function showDetailRiwayatBayarSupplier\(historyKey\)/, 'Supplier payment history must open an individual payment detail');
has(frontend, /data-act="detail-riwayat-bayar-supplier"/, 'Supplier payment history rows must expose a detail action');
has(frontend, /item\.detailAvailable/, 'Supplier history UI must disclose when legacy invoice linkage is unavailable');
has(frontend, /Rincian tagihan tidak tersedia untuk catatan pembayaran lama/, 'Legacy payments without a payment ID must not have guessed invoice details');
has(backend, /historyKey: key[\s\S]*?detailAvailable: !!kasId, items: \[\]/, 'Supplier history API must return payment identity and safe detail availability');
has(backend, /if \(kasId\) entry\.items\.push/, 'Supplier payment details must only include invoices linked by the exact kasId');
has(backend, /lapakNama: lapakMap\[k\.lapakId\]/, 'Supplier payment detail must include the outlet name for each settled invoice');


// Supplier settlement lifecycle: a report must not be blocked by unpaid invoices,
// and later payments must reduce the same invoice balance exactly once.
const payStart = backend.indexOf('function apiKaryawanBayarSupplier(');
const payEnd = backend.indexOf('\nfunction ', payStart + 20);
const paymentApi = backend.slice(payStart, payEnd < 0 ? undefined : payEnd);
const rekapStart = backend.indexOf('function apiSubmitRekap(');
const rekapEnd = backend.indexOf('\nfunction ', rekapStart + 20);
const submitApi = backend.slice(rekapStart, rekapEnd < 0 ? undefined : rekapEnd);
const titipanStart = backend.indexOf('function apiGetTitipanKaryawan(');
const titipanEnd = backend.indexOf('\nfunction ', titipanStart + 20);
const titipanApi = backend.slice(titipanStart, titipanEnd < 0 ? undefined : titipanEnd);
const cancelStart = backend.indexOf('function apiBatalBayarTitipan(');
const cancelEnd = backend.indexOf('\nfunction ', cancelStart + 20);
const cancelApi = backend.slice(cancelStart, cancelEnd < 0 ? undefined : cancelEnd);

has(paymentApi, /String\(data\[i\]\[iStatus\]\)!=='Pending'/, 'Employee payment must only allocate against pending invoices');
has(paymentApi, /const paymentRows = getSheetData\('BayarTitipanKaryawan'\)[\s\S]*?const activePayments = paymentRows\.filter[\s\S]*?const paidRows=paymentRows\.filter/, 'Supplier payment must read payment history once and reuse it for allocation checks');
has(paymentApi, /const invoiceRowById = \{\}[\s\S]*?invoiceRowById\[id\]/, 'Legacy payment allocations must resolve invoice IDs through a prebuilt index');
has(paymentApi, /const pendingRowById = \{\}[\s\S]*?pendingRowById\[id\]/, 'Supplier payment adjustments must reuse indexed pending invoice rows');
has(paymentApi, /const detailRowByKey = \{\}[\s\S]*?detailRowByKey\[String\(row\.setoranId\)/, 'Supplier payment adjustments must resolve settlement details through a prebuilt index');
assert.equal((paymentApi.match(/getSheetData\('BayarTitipanKaryawan'\)/g) || []).length, 1, 'Supplier payment must not reread payment history during one save');
has(paymentApi, /setoranId:String\(data\[i\]\[iSetoran\]\|\|''\)/, 'Payment allocation must preserve whether the invoice belongs to an already submitted report');
has(paymentApi, /if\(item\.remaining<=0\)[\s\S]*?journalSetValue\(journal,ks,item\.row,iStatus\+1,'Bayar'\)[\s\S]*?else \{[\s\S]*?journalSetValue\(journal,ks,item\.row,iStatus\+1,'Pending'\)/, 'Partial payments must keep invoices pending; only fully paid invoices become paid');
has(paymentApi, /const tail=sudahSubmit\?' Akan masuk ke rekap setoran berikutnya\.'/, 'Payments after a submitted report must be carried to the next settlement report');
has(submitApi, /rejectedSetoranIds\[String\(b\.setoranId\)\]/, 'The next report must carry forward active supplier payments linked to a rejected setoran');
has(backend, /function getRejectedSetoranIdMap_\(lapakId\)[\s\S]*?s\.status === 'rejected'[\s\S]*?String\(s\.lapakId\) === String\(lapakId\)/, 'Only rejected reports from the same outlet may release linked supplier payments for the next report');
has(submitApi, /const paymentRowById = \{\}[\s\S]*?paymentRowById\[id\] = i \+ 1[\s\S]*?journalSetValue\(journal, bayarSheet, row, bSetoran \+ 1, setoranId\)/, 'Carried supplier payments must be indexed and linked once to the next settlement');
has(titipanApi, /Math\.min\(currentUtang, saldoTerhitung\)/, 'Supplier balance display must not subtract the same payment twice');
has(cancelApi, /item\.current\+allocationMap\[item\.id\]/, 'Cancelling an unlinked payment must restore only the exact allocation for each invoice');
has(cancelApi, /!rawAllocations\.startsWith\('\['\)[\s\S]*?Pembayaran lama belum menyimpan rincian nominal per tagihan/, 'Legacy payments without exact allocations must be blocked from automatic cancellation');
has(cancelApi, /allocatedTotal !== paymentTotal/, 'Cancellation must reconcile allocation totals against the recorded payment amount');
has(cancelApi, /values\[kLapak\].*lapakId.*values\[kSupplier\].*supplierId/s, 'Cancellation must validate invoice outlet and supplier ownership');
has(cancelApi, /restored>original/, 'Cancellation must not restore more than the original invoice amount');
has(cancelApi, /const journal=beginWriteJournal\(\['Konsinyasi','BayarTitipanKaryawan'\]\)/, 'Payment cancellation must journal invoice and payment status changes atomically');
has(cancelApi, /if \(setoranId\) return \{\s*success:false,\s*message:'Sudah masuk rekap setoran\./, 'Payments already included in a settlement must not be cancelled by employees');


// Admin settlement view clarifies that supplier payments may settle older invoices.
has(frontend, /Pembayaran supplier \(termasuk tagihan sebelumnya\)/, 'Admin settlement must disclose that supplier payments may relate to earlier invoices');
has(backend, /keterangan:'Penerimaan bersih setoran '\+lapakId/, 'Main cash ledger must describe the approval inflow as net settlement proceeds, not daily profit');
has(backend, /kategori:'Setoran Lapak Bersih'/, 'Main cash must classify the net settlement inflow explicitly');


// Profit definitions: reports and analytics must distinguish gross from net profit.
has(backend, /totalProfitKotor:[\s\S]*?totalProfitBersih:[\s\S]*?totalPengeluaran:/, 'Report summary must expose gross profit, net profit, and operating expenses separately');
has(backend, /dailyMap\[tgl\]\.pengeluaran \+= Number\(s\.pengeluaran\) \|\| 0/, 'Analytics daily totals must include operating expenses');
has(backend, /d\.profitKotor = d\.profit; d\.profit -= d\.pengeluaran/, 'Analytics daily profit must subtract operating expenses from gross profit');
has(backend, /perLapak\[lapakId\]\.profit -= Number\(s\.pengeluaran\)/, 'Outlet analytics profit must be net of operating expenses');
has(frontend, /Profit Bersih/, 'Analytics and report UI must explicitly label net profit');
has(frontend, /Profit Kotor/, 'Report UI must explicitly label gross profit');


// Cash ledger must record actual reported receipts, not reconstruct expected sales proceeds.
has(backend, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Cash approval must use actual cash, QRIS, and transfer received');
has(backend, /nominal:penerimaanAktual/, 'Cash ledger inflow must equal the actual reported receipts');
has(backend, /expectedSetoran:\s*penerimaanAktual/, 'Approval notification must show the actual settlement receipt');
has(backend, /selisih = totalPenjualanUntukSelisih - totalTitipanDibayar - \(totalTunai \+ totalQris \+ totalTransfer \+ totalPengeluaran\)/, 'Settlement variance must remain visible against sales, supplier payments, receipts, and expenses');
assert.doesNotMatch(backend.slice(backend.indexOf('function apiApproveSetoran'), backend.indexOf('function apiRejectSetoran')), /totalPenjualan - totalPembayaranSupplier - pengeluaranOperasional/, 'Cash approval must not reconstruct receipts from sales and deductions');


// Legacy pending setoran statuses must be normalized into the admin review queue.
has(backend, /function normalizeSetoranStatus\(value\)/, 'Legacy setoran status must be normalized');
has(backend, /return 'pending';[\s\S]*?function mapSetoran/, 'Unknown/legacy non-final statuses must remain reviewable as pending');
has(backend, /status: normalizeSetoranStatus\(s\.status\)/, 'Setoran API must return normalized statuses');
has(backend, /normalizeSetoranStatus\(s\.status\) === 'pending'/, 'Admin dashboard pending count must include legacy pending statuses');

// Pending setoran must remain visible but must not inflate finalized finance metrics.
const laporanStartPending = backend.indexOf('function buildLaporanForRange(');
const laporanEndPending = backend.indexOf('\nfunction ', laporanStartPending + 10);
const laporanCodePending = backend.slice(laporanStartPending, laporanEndPending);
has(laporanCodePending, /const setoran = setoranDalamPeriode\.filter\(s => s\.status === 'approved'\)/, 'Financial report must aggregate approved setoran only');
has(laporanCodePending, /pendingSetoranCount: setoranPending\.length/, 'Financial report must expose pending setoran count separately');
has(laporanCodePending, /pendingOmzet, pendingProfitKotor: pendingOmzet - pendingHpp, pendingPengeluaran/, 'Financial report must expose pending financial values separately');
const analyticsStartPending = backend.indexOf('function apiGetAnalytics(');
const analyticsEndPending = backend.indexOf('\nfunction ', analyticsStartPending + 10);
const analyticsCodePending = backend.slice(analyticsStartPending, analyticsEndPending);
has(analyticsCodePending, /const setoran = setoranDalamPeriode\.filter\(s => s\.status === 'approved'\)/, 'Analytics must aggregate approved setoran only');
has(analyticsCodePending, /pendingSetoranCount: setoranPending\.length, pendingOmzet/, 'Analytics must expose pending setoran separately');

has(frontend, /Menunggu Persetujuan/, 'Laporan and Analytics must visibly separate pending setoran from finalized totals');
has(frontend, /Tidak termasuk dalam angka omzet dan profit final/, 'Laporan must explain pending setoran are excluded from final financial totals');
has(frontend, /Tidak termasuk dalam omzet dan profit final Analytics/, 'Analytics must explain pending setoran are excluded from final financial totals');

has(frontend, /html \+= tabAbsensiHariIni\(true\)/, 'Absensi main page must include today attendance without a separate menu');
has(frontend, /function tabAbsensiHariIni\(compact = false\)/, 'Standalone attendance view must remain compatible');

// Admin supplier payments are accounting metadata and must not create a Kas outflow.
const adminSupplierPayStart = backend.indexOf('function apiBayarSupplier(');
const adminSupplierPayEnd = backend.indexOf('function apiGetRiwayatBayarSupplier(', adminSupplierPayStart);
const adminSupplierPayCode = backend.slice(adminSupplierPayStart, adminSupplierPayEnd);
has(adminSupplierPayCode, /getOrCreatePembayaranSupplierAdminSheet_\(\)/, 'Admin supplier payment must use its own payment ledger');
has(adminSupplierPayCode, /appendObjectsByHeaders\(paymentSheet,\[paymentRow\]\)/, 'Admin supplier payment must preserve a dedicated payment record');
has(adminSupplierPayCode, /Kas Besar tidak dikurangi/, 'Admin supplier payment confirmation must disclose that main cash is not reduced');
if (/getSheetByName\('Kas'\)|appendObjectsByHeaders\(kasSheet|kategori:'Konsinyasi'|tipe:'Keluar'/.test(adminSupplierPayCode)) {
  throw new Error('Admin supplier payment must not create a Kas Keluar entry');
}
has(backend, /name: 'PembayaranSupplierAdmin'/, 'Dedicated admin supplier payment ledger must be included in the database schema');
has(adminSupplierPayCode, /Log pembayaran supplier gagal, transaksi tetap tersimpan/, 'Audit log failure must not mask a completed supplier payment');
has(backend, /function getOrCreatePembayaranSupplierAdminSheet_\(\)/, 'Admin supplier payment ledger must be created non-destructively when needed');
const riwayatSnapshotStart = backend.indexOf('function apiGetRiwayatBayarSupplier(');
const riwayatSnapshotEnd = backend.indexOf('function apiGetKonsinyasiDetailSupplier(', riwayatSnapshotStart);
const riwayatSnapshotCode = backend.slice(riwayatSnapshotStart, riwayatSnapshotEnd);
has(riwayatSnapshotCode, /Legacy admin history is shown only for records linked to a real Kas row\.[\s\S]*?if \(!kasId\) return;/, 'Supplier payment history must not duplicate non-Kas payments in the legacy history group');
has(backend, /Legacy admin history is shown only for records linked to a real Kas row\.[\s\S]*?if \(!kasId\) return;/, 'Supplier payment history must not duplicate non-Kas payments in the legacy history group');

// Supplier billing and payment history are presented together without removing the legacy route.
has(frontend, /html \+= tabRiwayatBayarSupplier\(true\)/, 'Supplier billing page must include payment history');
has(frontend, /function tabRiwayatBayarSupplier\(compact = false\)/, 'Legacy supplier payment history route must remain available');
has(frontend, /cached\('getRiwayatBayarSupplier'.*?'riwayatBayarSupplier'\)/, 'Supplier page must load payment history data');

has(backend, /function ensureHeadersNonDestructive\(sheet, required\)/, 'Legacy Setoran headers must be extended without shifting historical columns');
has(backend, /function apiSubmitRekap\(token, payload\)[\s\S]*?ensureSetoranSchemaNonDestructive_\(\)/, 'Daily submit must safely migrate Setoran and SetoranDetail before writing');
has(frontend, /t\.name === 'transfer'.*updateSummary\(\)/, 'Transfer receipt input must refresh the settlement summary immediately');
has(frontend, /style="color:#1d4ed8"/, 'Empty receipt guidance must be informational rather than shown as an error');


// Reset function must run from the Apps Script editor without Spreadsheet UI dependency.
has(backend, /function resetDataTransaksiProduksi\(\)[\s\S]*?SpreadsheetApp\.getActiveSpreadsheet\(\)[\s\S]*?Logger\.log\('Target reset transaksi:/,
  'Production transaction reset must run from the Apps Script editor without SpreadsheetApp.getUi');

// Legacy approval compatibility: migration must include audit columns and run on the approval path.
has(backend, /Setoran: \[[^\]]*'approvedAt','approvedBy'/,
  'Legacy Setoran migration must add the approval audit columns required by apiApproveSetoran');
has(backend, /function apiApproveSetoran\(token, idSetoran\)[\s\S]*?ensureSetoranSchemaNonDestructive_\(\)[\s\S]*?const data = setoranSheet\.getDataRange\(\)\.getValues\(\)/,
  'Approving a Setoran must migrate legacy headers before reading and validating the transaction');

// Setoran schema v2: migrate non-destructively before admin review and again before submit.
has(backend, /function ensureSetoranSchemaNonDestructive_\(\)[\s\S]*?SetoranDetail: \['id','setoranId','katalogId','qtyDrop','qtySisa','qtyLaku'/,
  'Setoran schema migration must cover both header and detail sheets');
has(backend, /function apiGetSetoranList\(token, filter\)[\s\S]*?ensureSetoranSchemaNonDestructive_\(\)[\s\S]*?buildTitipanTotalsBySetoran\(\)/,
  'Opening the admin setoran queue must migrate the schema before reading records');
const setoranListCode = backend.slice(backend.indexOf('function apiGetSetoranList(token, filter)'), backend.indexOf('function apiGetSetoranDetail(token, setoranId)'));
assert.match(setoranListCode, /const schemaReady =\s*hasHeaders\([\s\S]*?if \(!schemaReady\) \{[\s\S]*?try \{\s*ensureSetoranSchemaNonDestructive_\(\)/,
  'Setoran list must skip schema migration lock when required headers are already present');
assert.match(setoranListCode, /if \(!schemaReady\)[\s\S]*?getScriptLock\(\)/,
  'Setoran schema lock must only be acquired when migration is needed');
has(backend, /function apiSubmitRekap\(token, payload\)[\s\S]*?ensureSetoranSchemaNonDestructive_\(\)/,
  'Employee submit must retain the schema migration as a second safety gate');
const setoranDetailCode = backend.slice(backend.indexOf('function apiGetSetoranDetail(token, setoranId)'), backend.indexOf('function apiAddSetoranPembelianSusulan(token, payload)'));
assert.match(setoranDetailCode, /const supplierNameById = Object\.create\(null\)[\s\S]*?getSheetData\('Suppliers'\)\.forEach/,
  'Setoran detail must index supplier names once before mapping follow-up purchases');
assert.match(setoranDetailCode, /supplierNama = supplierNameById\[String\(d\.supplierId\)\] \|\| d\.supplierId/,
  'Setoran detail must resolve supplier names through the prebuilt index');
assert.match(setoranDetailCode, /if \(!Object\.prototype\.hasOwnProperty\.call\(supplierNameById, id\)\)/,
  'Supplier name index must preserve first-match behavior for duplicate supplier IDs');
assert.match(setoranDetailCode, /if \(pembelianSusulan\.length\) \{[\s\S]*?getSheetData\('Suppliers'\)\.forEach/,
  'Setoran detail must skip reading supplier data when there are no follow-up purchases');
const healthEndpointStart = backend.indexOf('function doGet()');
const healthEndpointEnd = backend.indexOf('function doPost(', healthEndpointStart);
const healthEndpoint = backend.slice(healthEndpointStart, healthEndpointEnd);
assert.ok(healthEndpointStart >= 0 && healthEndpointEnd > healthEndpointStart,
  'Backend GET health endpoint must exist');
const healthMessageVersion = healthEndpoint.match(/message:\s*['"]Kue As-Syifa v([^'"]+)['"]/);
const healthBackendVersion = healthEndpoint.match(/backendVersion:\s*['"]([^'"]+)['"]/);
const healthSchemaVersion = healthEndpoint.match(/setoranSchemaVersion:\s*(\d+)/);
assert.ok(healthMessageVersion && healthBackendVersion && healthSchemaVersion,
  'Backend health endpoint must expose message, backendVersion, and setoranSchemaVersion');
assert.equal(healthMessageVersion[1], healthBackendVersion[1],
  'Backend health message and backendVersion must identify the same release');
assert.ok(Number(healthSchemaVersion[1]) >= 1,
  'Backend health endpoint must expose a positive Setoran schema version');


// Supplier report panel must remain visible independently from the daily-recap form.
has(frontend, /function renderSupplierReportPanel\(d\)/, 'Supplier report panel must be rendered as a standalone employee section');
has(frontend, /body \+= renderSupplierReportPanel\(d\);[\s\S]*?if \(d\.sudahSubmit\)/, 'Supplier report status panel must render before daily recap state branches');
has(frontend, /if \(ready\.length > 0\)/, 'Bulk send must remain discoverable even when only one supplier is eligible');
has(frontend, /\(d\.locked \|\| d\.sudahSubmit\) \? ' disabled' : ''/, 'Supplier send actions must be disabled when the daily report is already submitted or locked');

// Individual and bulk supplier reports: bulk is one user action but creates separate supplier queue entries.
has(frontend, /function getSupplierReportTargets\(d\)/, 'Supplier report buttons must share one consistent list of suppliers with daily drops');
has(frontend, /data-act="prepare-all-rekap-supplier"/, 'Daily recap must offer a bulk send button when multiple supplier reports are eligible');
has(frontend, /function prepareAndSubmitSupplierReport_\(d, supplierId\)[\s\S]*?api\('saveRekapDraft'[\s\S]*?api\('submitSupplierRekap'/, 'Single and bulk send must use the same validated draft-then-submit sequence');
has(frontend, /async function prepareAllSupplierReports\(\)[\s\S]*?const combinedItems = targets\.reduce[\s\S]*?api\('saveRekapDraft'[\s\S]*?combinedReady[\s\S]*?api\('submitSupplierRekap'/, 'Bulk send must batch supplier draft preparation before individual submissions');
has(frontend, /if \(combinedReady\)[\s\S]*?draftReady\.add\(String\(target\.id\)\)[\s\S]*?for \(const target of targets\)[\s\S]*?draftReady\.has\(String\(target\.id\)\)/, 'Bulk draft fallback must preserve per-supplier processing when combined preparation fails');
has(frontend, /for \(const target of targets\)[\s\S]*?api\('submitSupplierRekap'[\s\S]*?failed\.push\(\{nama:target\.nama/, 'Bulk supplier submissions must remain sequential and isolate each supplier failure');
has(frontend, /failed\.push\(\{nama:target\.nama/, 'A failed supplier in bulk send must not stop later suppliers from being processed');
has(frontend, /if \(a === 'prepare-all-rekap-supplier'\) return prepareAllSupplierReports\(\)/, 'Bulk supplier button must be connected to its action handler');
has(frontend, /!\['pending','approved'\]\.includes\(String\(x\.report\.status \|\| ''\)\.toLowerCase\(\)\)/, 'Bulk supplier reports must skip pending or approved reports');

// Separate per-supplier Setoran submissions and admin review queue.
has(frontend, /function renderSupplierDraftButtons\(d\)/, 'Daily recap must show a separate preparation action for each supplier');
has(frontend, /data-act="prepare-rekap-supplier"/, 'Each Titip Jual supplier must have an individual send-report action');
has(frontend, /const label = report && String\(report\.status\)\.toLowerCase\(\) === 'rejected' \? 'Kirim Ulang Laporan ' : 'Kirim Laporan '/, 'Rejected supplier reports must be resubmittable while pending/approved reports are locked');
has(frontend, /function prepareRekapDraft\(supplierId\)[\s\S]*?prepareAndSubmitSupplierReport_\(d, supplierId\)/, 'Individual supplier action must use the shared draft-then-submit helper');
has(frontend, /if \(a === 'prepare-rekap-supplier'\) return prepareRekapDraft\(id\)/, 'Supplier action must pass the selected supplier ID');
has(backend, /saveRekapDraft: p => apiSaveRekapDraft\(p\.token, p\.payload\)/, 'Supplier draft endpoint must remain connected');

has(backend, /submitSupplierRekap: p => apiSubmitSupplierRekap\(p\.token, p\.payload\)/, 'A supplier-specific submit route must be exposed to employee clients');
has(backend, /function apiSubmitSupplierRekap\(token, payload\)/, 'Each supplier report must be written by its own backend submission path');
has(backend, /jenisLaporan:'supplier',supplierId,supplierNama:supplier\.nama/, 'Supplier submissions must be explicitly identified in the Setoran sheet');
has(backend, /totalTunai:0,totalQris:0,totalTransfer:0,totalSistem,pengeluaran:0,expectedSetoran:0/, 'Supplier-only Setoran rows must not duplicate daily cash receipts or shared expenses');
has(backend, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Approving a supplier report must not post duplicate money into main cash');
has(backend, /const supplierRowsHariIni = setoranHariIni\.filter\(isSupplierSetoran_\)/, 'Daily recap must recognize both active and rejected supplier-specific reports');
has(backend, /totalPenjualanUntukSelisih = totalSistem \+ supplierRowsAktif\.reduce/, 'Daily reconciliation must combine submitted supplier sales with remaining daily sales');
has(backend, /previousQtyByCatalog/, 'Resubmitting a rejected supplier report must reconcile stock quantity changes rather than subtract stock twice');
has(backend, /function isSupplierSetoran_\(row\)/, 'New supplier report rows must be distinguishable from legacy daily Setoran rows');
has(backend, /jenisLaporan:isSupplierSetoran_\(header\) \? 'supplier' : 'harian'/, 'Admin detail endpoint must return the report type and supplier name');
has(frontend, /Menunggu Pemeriksaan Admin · /, 'Employee must see which supplier has entered the admin review queue');
has(frontend, /supplierReport \? 'Detail Laporan Supplier' : 'Detail Setoran'/, 'Admin detail view must identify an individual supplier report');
has(frontend, /supplierReportIds\.has\(String\(x\.setoranId\)\)/, 'Daily recap preview must include supplier payments already linked to supplier reports');
has(frontend, /const sentSupplierIds = new Set\(\(d\.supplierReports \|\| \[\]\)\.map/, 'Daily recap must exclude supplier items already submitted separately, including rejected reports');

has(backend, /submitSupplierRekap: p => apiSubmitSupplierRekap\(p\.token, p\.payload\)/, 'A supplier-specific submit route must be exposed to employee clients');
has(backend, /function apiSubmitSupplierRekap\(token, payload\)/, 'Each supplier report must be written by its own backend submission path');
has(backend, /jenisLaporan:'supplier',supplierId,supplierNama:supplier\.nama/, 'Supplier submissions must be explicitly identified in the Setoran sheet');
has(backend, /totalTunai:0,totalQris:0,totalTransfer:0,totalSistem,pengeluaran:0,expectedSetoran:0/, 'Supplier-only Setoran rows must not duplicate daily cash receipts or shared expenses');
has(backend, /const penerimaanAktual = isSupplierReport \? 0 : totalTunai \+ qris \+ transfer/, 'Approving a supplier report must not post duplicate money into main cash');
has(backend, /const supplierRowsHariIni = setoranHariIni\.filter\(isSupplierSetoran_\)/, 'Daily recap must recognize both active and rejected supplier-specific reports');
has(backend, /totalPenjualanUntukSelisih = totalSistem \+ supplierRowsAktif\.reduce/, 'Daily reconciliation must combine submitted supplier sales with remaining daily sales');
has(backend, /previousQtyByCatalog/, 'Resubmitting a rejected supplier report must reconcile stock quantity changes rather than subtract stock twice');
has(backend, /function isSupplierSetoran_\(row\)/, 'New supplier report rows must be distinguishable from legacy daily Setoran rows');
has(backend, /jenisLaporan:isSupplierSetoran_\(header\) \? 'supplier' : 'harian'/, 'Admin detail endpoint must return the report type and supplier name');
has(frontend, /Menunggu Pemeriksaan Admin · /, 'Employee must see which supplier has entered the admin review queue');
has(frontend, /supplierReport \? 'Detail Laporan Supplier' : 'Detail Setoran'/, 'Admin detail view must identify an individual supplier report');
has(frontend, /supplierReportIds\.has\(String\(x\.setoranId\)\)/, 'Daily recap preview must include supplier payments already linked to supplier reports');
has(frontend, /const sentSupplierIds = new Set\(\(d\.supplierReports \|\| \[\]\)\.map/, 'Daily recap must exclude supplier items already submitted separately, including rejected reports');


// Customer order save: replace old detail rows using contiguous batch deletions,
// then append the new detail rows in one setValues call.
const saveCustomerOrderStart = backend.indexOf('function apiSavePesananPelanggan(');
const saveCustomerOrderEnd = backend.indexOf('\nfunction ', saveCustomerOrderStart + 10);
const saveCustomerOrderCode = backend.slice(saveCustomerOrderStart, saveCustomerOrderEnd);
has(saveCustomerOrderCode, /let deleteStart = -1, deleteCount = 0[\s\S]*?itemSheet\.deleteRows\(deleteStart, deleteCount\)[\s\S]*?if \(deleteStart >= 0\) itemSheet\.deleteRows\(deleteStart, deleteCount\)/,
  'Editing a customer order must delete existing detail rows in contiguous batches');
assert.doesNotMatch(saveCustomerOrderCode, /itemSheet\.deleteRow\(/,
  'Customer order save must not issue one spreadsheet row deletion per detail item');
has(saveCustomerOrderCode, /itemSheet\.getRange\(itemSheet\.getLastRow\(\) \+ 1, 1, newItems\.length, newItems\[0\]\.length\)\.setValues\(newItems\)/,
  'Customer order details must continue to be appended in one batch write');



// Bulk payroll save must read the cash ledger once, calculate sequential balances
// in memory, and batch append salary/cash rows and Kasbon status updates.
const bulkPayrollStart = backend.indexOf('function apiBayarGajiBulk(');
const bulkPayrollEnd = backend.indexOf('\nfunction ', bulkPayrollStart + 10);
const bulkPayrollCode = backend.slice(bulkPayrollStart, bulkPayrollEnd);
has(bulkPayrollCode, /const kasData = kasSheet\.getDataRange\(\)\.getValues\(\)[\s\S]*?let saldoBerjalan[\s\S]*?saldoBerjalan -= gajiBersih/,
  'Bulk payroll must read cash balance once and preserve sequential running balances');
assert.equal((bulkPayrollCode.match(/kasSheet\.getDataRange\(\)\.getValues\(\)/g) || []).length, 1,
  'Bulk payroll must not reread the Kas sheet for every employee');
has(bulkPayrollCode, /kasRows\.push\([\s\S]*?appendObjectsByHeaders\(kasSheet, kasRows\)/,
  'Bulk payroll cash entries must be appended in one batch');
has(bulkPayrollCode, /gajiRows\.push\([\s\S]*?gajiSheet\.getRange\([\s\S]*?\.setValues\(gajiRows\)/,
  'Bulk payroll records must be appended in one batch');
has(bulkPayrollCode, /writeColumnUpdatesInRuns_\(kasbonSheet, kStatus \+ 1, statusUpdates\)/,
  'Bulk payroll must batch Kasbon status updates');
has(bulkPayrollCode, /writeColumnUpdatesInRuns_\(kasbonSheet, kGajiId \+ 1, gajiIdUpdates\)/,
  'Bulk payroll must batch Kasbon salary-link updates');


// Kasbon list loading must reuse each sheet read for mapping, balances, and admin summary.
const getKasbonStart = backend.indexOf('function apiGetKasbon(');
const getKasbonEnd = backend.indexOf('\nfunction ', getKasbonStart + 10);
const getKasbonCode = backend.slice(getKasbonStart, getKasbonEnd);
assert.equal((getKasbonCode.match(/getSheetData\('Users'\)/g) || []).length, 1,
  'Kasbon loader must read Users once and reuse it for mapping and admin summary');
assert.equal((getKasbonCode.match(/getSheetData\('Kasbon'\)/g) || []).length, 1,
  'Kasbon loader must read Kasbon once and reuse it for list and outstanding balances');
has(getKasbonCode, /getKasbonOutstandingMap_\(kasbonData\)/,
  'Kasbon outstanding balances must be derived from the same Kasbon snapshot as the list');
has(getKasbonCode, /summary = users\.filter\(u=>u\.role==='karyawan'\)/,
  'Admin Kasbon summary must reuse the already loaded Users snapshot');


// Analytics must reuse one SetoranDetail snapshot for pending omzet and approved analytics.
const analyticsStart = backend.indexOf('function apiGetAnalytics(');
const analyticsEnd = backend.indexOf('\nfunction ', analyticsStart + 10);
const analyticsCode = backend.slice(analyticsStart, analyticsEnd);
assert.equal((analyticsCode.match(/getSheetData\('SetoranDetail'\)/g) || []).length, 1,
  'Analytics loader must read SetoranDetail once and reuse the snapshot');
has(analyticsCode, /const setoranDetailData = getSheetData\('SetoranDetail'\)/,
  'Analytics loader must create a single SetoranDetail snapshot');
assert.equal((analyticsCode.match(/setoranDetailData\.forEach\(d =>/g) || []).length, 2,
  'Analytics loader must preserve pending and approved analytics passes over the same snapshot');

// Supplier balance calculation must reuse one Konsinyasi snapshot for pending and legacy payments.
const saldoSupplierStart = backend.indexOf('function apiGetSaldoSupplier(');
const saldoSupplierEnd = backend.indexOf('\nfunction ', saldoSupplierStart + 10);
const saldoSupplierCode = backend.slice(saldoSupplierStart, saldoSupplierEnd);
assert.equal((saldoSupplierCode.match(/getSheetData\('Konsinyasi'\)/g) || []).length, 1,
  'Supplier balance loader must read Konsinyasi once and reuse it for both passes');
has(saldoSupplierCode, /const konsinyasiData = getSheetData\('Konsinyasi'\)/,
  'Supplier balance loader must create a single Konsinyasi snapshot');
assert.equal((saldoSupplierCode.match(/konsinyasiData\.forEach\(k =>/g) || []).length, 2,
  'Supplier balance loader must preserve both pending and legacy payment passes over the same snapshot');

console.log('PASS: all Lapak Kue static regression checks');


const distributionStart = backend.indexOf('function apiSaveDistribusi(');
const distributionEnd = backend.indexOf('\n}', distributionStart);
assert.ok(distributionStart >= 0 && distributionEnd > distributionStart, 'Distribution save API must exist');
const distributionFunction = backend.slice(distributionStart, distributionEnd);
assert.ok(distributionFunction.includes("tipe:'Drop-Reversal'") && distributionFunction.includes('ledgerChanges.push'), 'Distribution revisions must preserve reversal ledger entries');
assert.ok(distributionFunction.includes("tipe:'Drop'") && distributionFunction.includes('ledgerChanges.push'), 'New distribution rows must preserve drop ledger entries');
assert.ok(distributionFunction.includes('appendStockChangesBatch_(ledgerChanges)'), 'Distribution stock ledger must be appended in one batch');


{
// Supplier payment history must reuse one Konsinyasi snapshot for legacy grouping
// and validating allocations from the dedicated admin payment book.
const riwayatSnapshotStart = backend.indexOf('function apiGetRiwayatBayarSupplier(');
const riwayatSnapshotEnd = backend.indexOf('\nfunction ', riwayatSnapshotStart + 10);
const riwayatSnapshotCode = backend.slice(riwayatSnapshotStart, riwayatSnapshotEnd);
assert.equal((riwayatSnapshotCode.match(/getSheetData\('Konsinyasi'\)/g) || []).length, 1,
  'Supplier payment history must read Konsinyasi once and reuse the snapshot');
has(riwayatSnapshotCode, /const konsinyasiData = getSheetData\('Konsinyasi'\)/,
  'Supplier payment history must create a single Konsinyasi snapshot');
assert.equal((riwayatSnapshotCode.match(/konsinyasiData\.forEach\(k =>/g) || []).length, 2,
  'Supplier payment history must preserve legacy grouping and invoice-map passes over the same snapshot');
}



// Kasbon submission must reuse one sheet snapshot for duplicate-request detection
// and outstanding-balance validation.
{
  const kasbonSaveStart = backend.indexOf('function apiAddKasbon(');
  const kasbonSaveEnd = backend.indexOf('\nfunction ', kasbonSaveStart + 10);
  const kasbonSaveCode = backend.slice(kasbonSaveStart, kasbonSaveEnd);
  assert.equal((kasbonSaveCode.match(/getSheetData\('Kasbon'\)/g) || []).length, 1,
    'Kasbon save must read Kasbon once and reuse the snapshot');
  has(kasbonSaveCode, /const kasbonData = getSheetData\('Kasbon'\)/,
    'Kasbon save must create a single Kasbon snapshot');
  has(kasbonSaveCode, /getKasbonOutstandingMap_\(kasbonData\)/,
    'Kasbon outstanding balance must be calculated from the same snapshot');
}


// Daily report submission must read supplier-titipan payments once, after acquiring
// the lock, and reuse that fresh snapshot for both payment collections.
{
  const submitRekapStart = backend.indexOf('function apiSubmitRekap(');
  const submitRekapEnd = backend.indexOf('\nfunction ', submitRekapStart + 10);
  const submitRekapCode = backend.slice(submitRekapStart, submitRekapEnd);
  assert.equal((submitRekapCode.match(/getSheetData\('BayarTitipanKaryawan'\)/g) || []).length, 1,
    'Daily report submission must read BayarTitipanKaryawan once');
  has(submitRekapCode, /const bayarTitipanData = getSheetData\('BayarTitipanKaryawan'\)/,
    'Daily report submission must create its fresh payment snapshot after locking');
  has(submitRekapCode, /const allRelevantPayments = bayarTitipanData\.filter/,
    'All relevant supplier payments must reuse the locked snapshot');
  has(submitRekapCode, /_clearSheetCache\('BayarTitipanKaryawan'\);[\s\S]*?const bayarTitipanData/,
    'The payment snapshot must be read after clearing the execution cache under lock');
}

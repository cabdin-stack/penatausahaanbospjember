// Konfigurasi PDF.js worker
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

// State Global Aplikasi
const STATE = {
  user: null,
  masterKoderek: {},
  lkkParsed: null,
  bkuParsed: null,
  sptjmArchiveFile: null,
  rcArchiveFile: null,
  lastReceipt: null
};

// ============================================================================
// KOMUNIKASI BACKEND GAS (FETCH JSON TANPA PREFLIGHT CORS)
// ============================================================================
function getGasApiUrl() {
  const override = localStorage.getItem('BOSP_GAS_API_URL');
  if (override) return override;
  return (window.BOSP_CONFIG && window.BOSP_CONFIG.GAS_API_URL) ? window.BOSP_CONFIG.GAS_API_URL : '';
}

function isApiConfigured() {
  const u = getGasApiUrl();
  return u && u.startsWith('https://script.google.com/') && !u.includes('TEMPEL_DEPLOYMENT_ID');
}

function toggleApiUrlBox() {
  const box = document.getElementById('api-url-box');
  box.classList.toggle('hidden');
  document.getElementById('input-gas-url').value = getGasApiUrl();
}

function saveGasUrlOverride() {
  const val = document.getElementById('input-gas-url').value.trim();
  if (!val.startsWith('https://script.google.com/')) {
    return showToast('URL harus berawalan https://script.google.com/ dan berakhiran /exec', 'error');
  }
  localStorage.setItem('BOSP_GAS_API_URL', val);
  document.getElementById('api-url-box').classList.add('hidden');
  showToast('URL Backend GAS berhasil disimpan di browser.', 'success');
}

async function callGasApi(action, params = {}) {
  const url = getGasApiUrl();
  if (!isApiConfigured()) {
    document.getElementById('api-url-box').classList.remove('hidden');
    throw new Error('URL Backend GAS belum diatur. Isi URL Web App (/exec) pada kotak di atas atau di docs/config.js.');
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...params }),
    redirect: 'follow'
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} dari server GAS`);
  }
  const json = await resp.json();
  if (json && json.sessionExpired) {
    logout();
    showToast(json.message || 'Sesi login telah berakhir. Silakan login kembali.', 'error');
  }
  return json;
}

/**
 * Konversi berkas PDF/Gambar (<= 6 MB) ke Base64 untuk diarsipkan otomatis ke Google Drive Cabdin.
 */
async function fileToArchivePayload(file) {
  if (!file || file.size > 6 * 1024 * 1024) return null;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve({
        fileName: file.name,
        mimeType: file.type || 'application/pdf',
        base64: idx >= 0 ? result.slice(idx + 1) : result
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

// Pulihkan sesi login & cek konfigurasi URL saat halaman dimuat/di-refresh
window.addEventListener('DOMContentLoaded', () => {
  if (!isApiConfigured()) {
    document.getElementById('api-url-box').classList.remove('hidden');
  }
  try {
    const saved = localStorage.getItem('BOSP_SESSION');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.user && parsed.user.npsn) {
        STATE.user = parsed.user;
        STATE.masterKoderek = parsed.masterKoderek || {};
        enterApp();
      }
    }
  } catch (e) {
    localStorage.removeItem('BOSP_SESSION');
  }
});

// ============================================================================
// UTILITAS UI & FORMATTER
// ============================================================================
function fmtRp(n) {
  return 'Rp ' + Math.round(Number(n || 0)).toLocaleString('id-ID');
}

function showToast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'fixed top-4 right-4 z-50 max-w-md px-4 py-3 rounded-lg shadow-lg text-sm font-medium text-white ' +
    (type === 'error' ? 'bg-red-700' : type === 'success' ? 'bg-emerald-700' : 'bg-blue-900');
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4500);
}

function parseIndoNumber(str) {
  if (!str) return 0;
  let s = String(str).replace(/Rp\.?\s*/gi, '').trim();
  if (s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/\./g, '').replace(/,/g, '');
  }
  const val = parseFloat(s.replace(/[^0-9.-]/g, ''));
  return isNaN(val) ? 0 : val;
}

function classifyKodeBelanja(k) {
  if (k.startsWith('5.1.02')) return 'BBJ';
  if (k.startsWith('5.2.02')) return 'BMA';
  if (k.startsWith('5.2.05')) return 'BML';
  return 'LAIN';
}

function maskPIIClient(text) {
  if (!text) return '';
  return String(text)
    .replace(/\b\d{18}\b/g, '[NIP-DISAMARKAN]')
    .replace(/\b\d{16}\b/g, '[NIK-DISAMARKAN]')
    .replace(/((?:honor(?:arium)?|insentif|gaji|upah)[^\n]*?\b(?:a\.?n\.?|untuk|kepada)\s+)([A-Z][a-zA-Z.,\s]{2,40})/gi, '$1[NAMA-DISAMARKAN]')
    .trim();
}

// ============================================================================
// AUTH & NAVIGASI
// ============================================================================
document.getElementById('login-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  const username = document.getElementById('login-user').value.trim();
  const pin = document.getElementById('login-pin').value.trim();
  const btn = document.getElementById('btn-login');
  btn.disabled = true;
  btn.textContent = 'Memverifikasi...';

  try {
    const res = await callGasApi('login', { username, pin });
    if (!res.success) return showToast(res.message, 'error');
    STATE.user = res.user;
    STATE.masterKoderek = res.masterKoderek || {};
    localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
    enterApp();
  } catch (err) {
    showToast('Gagal terhubung: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Masuk ke Sistem';
  }
});

function enterApp() {
  document.getElementById('view-login').classList.add('hidden');
  document.getElementById('view-app').classList.remove('hidden');
  document.getElementById('user-subtitle').textContent =
    `${STATE.user.namaSekolah} (NPSN: ${STATE.user.npsn}) · Peran: ${STATE.user.role}`;

  const canUpload = ['OPERATOR', 'ADMIN'].includes(STATE.user.role);
  document.querySelectorAll('.role-operator').forEach(el => el.classList.toggle('hidden', !canUpload));
  document.querySelectorAll('.role-admin').forEach(el => el.classList.toggle('hidden', STATE.user.role !== 'ADMIN'));

  switchTab('dashboard');
}

function logout() {
  STATE.user = null;
  STATE.masterKoderek = {};
  localStorage.removeItem('BOSP_SESSION');
  document.getElementById('view-app').classList.add('hidden');
  document.getElementById('view-login').classList.remove('hidden');
}

function switchTab(tab) {
  ['dashboard', 'lkk', 'bku', 'sptjm', 'rc', 'admin'].forEach(t => {
    const sec = document.getElementById('tab-' + t);
    if (sec) sec.classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('#main-nav .nav-btn[data-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'admin') loadAdminData();
}

// ============================================================================
// DASHBOARD & EKSPOR XLSX
// ============================================================================
async function loadDashboard() {
  const filters = {
    tahun: document.getElementById('dash-tahun').value,
    sumber: document.getElementById('dash-sumber').value,
    jenjang: document.getElementById('dash-jenjang').value
  };
  try {
    const res = await callGasApi('getDashboard', { sessionUser: STATE.user, filters });
    if (!res.success) return showToast(res.message, 'error');

    document.getElementById('kpi-pagu').textContent = fmtRp(res.kpi.totalPagu);
    document.getElementById('kpi-real').textContent = fmtRp(res.kpi.totalRealisasi);
    document.getElementById('kpi-sisa').textContent = fmtRp(res.kpi.sisaPagu);
    document.getElementById('kpi-persen').textContent = res.kpi.persentase.toFixed(2) + '%';

    ['bbj', 'bma', 'bml'].forEach(k => {
      const d = res.byKategori[k.toUpperCase()] || { pagu: 0, real: 0 };
      document.getElementById(`kat-${k}-real`).textContent = fmtRp(d.real);
      document.getElementById(`kat-${k}-pagu`).textContent = 'Pagu: ' + fmtRp(d.pagu);
    });

    // Render Matriks Kepatuhan Bulanan (Jan-Des)
    const tbMat = document.getElementById('tbl-matrix');
    if (tbMat) {
      const matrix = res.complianceMatrix || [];
      const badgeCell = (st) => {
        if (st === 'SAMA') return '<span class="badge badge-green">✓</span>';
        if (st === 'SELISIH') return '<span class="badge badge-red">!</span>';
        if (st === 'BKU') return '<span class="badge badge-blue">BKU</span>';
        return '<span class="text-slate-300">-</span>';
      };
      tbMat.innerHTML = matrix.length === 0
        ? '<tr><td colspan="15" class="text-center text-slate-400 py-4">Belum ada data sekolah.</td></tr>'
        : matrix.map(m => `
          <tr>
            <td class="font-mono text-xs">${m.npsn}</td>
            <td class="font-semibold text-xs whitespace-nowrap">${m.namaSekolah}</td>
            <td><span class="badge ${m.lkk === 'Final' ? 'badge-green' : m.lkk === 'Draft' ? 'badge-amber' : 'badge-slate'}">${m.lkk}</span></td>
            ${m.months.map(st => `<td class="text-center">${badgeCell(st)}</td>`).join('')}
          </tr>`).join('');
    }

    const tbSch = document.getElementById('tbl-schools');
    tbSch.innerHTML = res.schools.length === 0
      ? '<tr><td colspan="10" class="text-center text-slate-400 py-6">Belum ada data pagu untuk filter ini.</td></tr>'
      : res.schools.map(s => `
        <tr>
          <td class="font-mono">${s.npsn}</td>
          <td class="font-semibold">${s.namaSekolah}</td>
          <td>${s.jenjang}</td>
          <td class="num">${fmtRp(s.pagu)}</td>
          <td class="num text-emerald-700 font-semibold">${fmtRp(s.realisasi)}</td>
          <td class="num text-blue-900">${fmtRp(s.pagu - s.realisasi)}</td>
          <td><span class="badge ${s.statusPagu === 'Final' ? 'badge-green' : 'badge-amber'}">${s.statusPagu}</span></td>
          <td><span class="badge ${String(s.statusBku).includes('Sudah') ? 'badge-blue' : 'badge-slate'}">${s.statusBku}</span></td>
          <td><span class="badge ${String(s.statusSptjm).startsWith('Sama') ? 'badge-green' : String(s.statusSptjm).startsWith('Selisih') ? 'badge-red' : 'badge-slate'}">${s.statusSptjm}</span></td>
          <td><span class="badge ${String(s.statusRc || '').startsWith('Sama') ? 'badge-green' : String(s.statusRc || '').startsWith('Selisih') ? 'badge-red' : 'badge-slate'}">${s.statusRc || 'Belum Unggah'}</span></td>
        </tr>`).join('');

    const tbRc = document.getElementById('tbl-rc-list');
    if (tbRc) {
      const rcList = res.rcList || [];
      tbRc.innerHTML = rcList.length === 0
        ? '<tr><td colspan="7" class="text-center text-slate-400 py-4">Belum ada Rekening Koran diunggah.</td></tr>'
        : rcList.map(r => `
          <tr>
            <td><strong>${r.bulan}</strong></td>
            <td>${r.namaSekolah} <span class="text-slate-400 text-xs">(${r.npsn})</span></td>
            <td class="num font-semibold">${fmtRp(r.saldoRc)}</td>
            <td class="num">${fmtRp(r.saldoBankBku)}</td>
            <td class="num font-bold ${Math.abs(r.selisih) < 1 ? 'text-emerald-700' : 'text-red-700'}">${fmtRp(r.selisih)}</td>
            <td><span class="badge ${r.status === 'Sama' ? 'badge-green' : 'badge-red'}">${r.status}</span></td>
            <td>${r.driveUrl ? `<a href="${r.driveUrl}" target="_blank" class="text-blue-800 underline text-xs">📄 Lihat Scan</a>` : '<span class="text-slate-400 text-xs">-</span>'}</td>
          </tr>`).join('');
    }

    const tbDet = document.getElementById('tbl-details');
    tbDet.innerHTML = res.details.length === 0
      ? '<tr><td colspan="8" class="text-center text-slate-400 py-6">Belum ada rincian kode rekening.</td></tr>'
      : res.details.map(d => `
        <tr>
          <td>${d.namaSekolah}</td>
          <td class="font-mono text-xs">${d.koderek}</td>
          <td><span class="badge badge-slate">${d.kodeBelanja}</span></td>
          <td>${d.uraian}</td>
          <td class="num">${fmtRp(d.pagu)}</td>
          <td class="num">${fmtRp(d.realisasi)}</td>
          <td class="num ${d.sisa < 0 ? 'text-red-700 font-bold' : ''}">${fmtRp(d.sisa)}</td>
          <td class="num ${d.persen > 100 ? 'text-red-700 font-bold' : ''}">${d.persen.toFixed(1)}%</td>
        </tr>`).join('');

    const tbAnom = document.getElementById('tbl-anomalies');
    tbAnom.innerHTML = res.anomalies.length === 0
      ? '<tr><td colspan="7" class="text-center text-slate-400 py-4">Tidak ada anomali tercatat.</td></tr>'
      : res.anomalies.map(a => `
        <tr>
          <td>${a.bulan}</td><td>${a.namaSekolah}</td>
          <td><span class="badge badge-red">${a.jenis}</span></td>
          <td class="font-mono">${a.noBukti}</td>
          <td class="font-mono">${a.koderek}</td>
          <td class="num">${fmtRp(a.nominal)}</td>
          <td>${a.keterangan}</td>
        </tr>`).join('');
  } catch (err) {
    showToast('Gagal memuat dasbor: ' + err.message, 'error');
  }
}

async function exportXlsx() {
  try {
    const res = await callGasApi('getExportXlsxUrl');
    if (res.success) window.open(res.xlsxUrl, '_blank');
  } catch (err) { showToast(err.message, 'error'); }
}


function openSaldoAwalModal() {
  const sa = (STATE.user && STATE.user.saldoAwal) || { BOSREG: { tunai: 0, bank: 0 }, BOSKIN: { tunai: 0, bank: 0 } };
  document.getElementById('sa-reg-tunai').value = sa.BOSREG.tunai || 0;
  document.getElementById('sa-reg-bank').value = sa.BOSREG.bank || 0;
  document.getElementById('sa-kin-tunai').value = sa.BOSKIN.tunai || 0;
  document.getElementById('sa-kin-bank').value = sa.BOSKIN.bank || 0;
  document.getElementById('modal-saldo').classList.remove('hidden');
}

function closeSaldoAwalModal() {
  document.getElementById('modal-saldo').classList.add('hidden');
}

async function submitSaldoAwal() {
  const saldoAwal = {
    BOSREG: {
      tunai: Number(document.getElementById('sa-reg-tunai').value || 0),
      bank: Number(document.getElementById('sa-reg-bank').value || 0)
    },
    BOSKIN: {
      tunai: Number(document.getElementById('sa-kin-tunai').value || 0),
      bank: Number(document.getElementById('sa-kin-bank').value || 0)
    }
  };
  const btn = document.getElementById('btn-save-saldo');
  btn.disabled = true;
  try {
    const res = await callGasApi('saveSaldoAwal', { sessionUser: STATE.user, saldoAwal });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      STATE.user.saldoAwal = res.saldoAwal;
      localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
      closeSaldoAwalModal();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function openGoogleSheet() {
  try {
    const res = await callGasApi('getExportXlsxUrl');
    if (res.success) window.open(res.sheetUrl, '_blank');
  } catch (err) { showToast(err.message, 'error'); }
}


function openSaldoAwalModal() {
  const sa = (STATE.user && STATE.user.saldoAwal) || { BOSREG: { tunai: 0, bank: 0 }, BOSKIN: { tunai: 0, bank: 0 } };
  document.getElementById('sa-reg-tunai').value = sa.BOSREG.tunai || 0;
  document.getElementById('sa-reg-bank').value = sa.BOSREG.bank || 0;
  document.getElementById('sa-kin-tunai').value = sa.BOSKIN.tunai || 0;
  document.getElementById('sa-kin-bank').value = sa.BOSKIN.bank || 0;
  document.getElementById('modal-saldo').classList.remove('hidden');
}

function closeSaldoAwalModal() {
  document.getElementById('modal-saldo').classList.add('hidden');
}

async function submitSaldoAwal() {
  const saldoAwal = {
    BOSREG: {
      tunai: Number(document.getElementById('sa-reg-tunai').value || 0),
      bank: Number(document.getElementById('sa-reg-bank').value || 0)
    },
    BOSKIN: {
      tunai: Number(document.getElementById('sa-kin-tunai').value || 0),
      bank: Number(document.getElementById('sa-kin-bank').value || 0)
    }
  };
  const btn = document.getElementById('btn-save-saldo');
  btn.disabled = true;
  try {
    const res = await callGasApi('saveSaldoAwal', { sessionUser: STATE.user, saldoAwal });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      STATE.user.saldoAwal = res.saldoAwal;
      localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
      closeSaldoAwalModal();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

// ============================================================================
// PDF.JS HELPER & OCR TESSERACT.JS
// ============================================================================
async function extractPdfLines(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const pages = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const rowsMap = [];
    tc.items.forEach(it => {
      if (!it.str || !it.str.trim()) return;
      const y = Math.round(it.transform[5]);
      const x = Math.round(it.transform[4]);
      let row = rowsMap.find(r => Math.abs(r.y - y) <= 3);
      if (!row) {
        row = { y, items: [] };
        rowsMap.push(row);
      }
      row.items.push({ x, str: it.str.trim() });
    });
    rowsMap.sort((a, b) => b.y - a.y);
    const lines = rowsMap.map(r => {
      r.items.sort((a, b) => a.x - b.x);
      return r.items.map(i => i.str).join(' ');
    });
    pages.push({
      pageNum: p,
      width: page.getViewport({ scale: 1.0 }).width,
      lines,
      rawText: lines.join('\n'),
      rawItems: tc.items
        .filter(it => it.str && it.str.trim())
        .map(it => ({ x: it.transform[4], y: it.transform[5], str: it.str.trim() })),
      pageObj: page
    });
  }
  return { pdf, pages };
}

async function runOcrOnPdfPage(pageObj) {
  const viewport = pageObj.getViewport({ scale: 2.0 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  await pageObj.render({ canvasContext: ctx, viewport }).promise;
  const res = await Tesseract.recognize(canvas, 'ind+eng');
  return res.data.text || '';
}

// ============================================================================
// LANGKAH 1: PARSER LKK 2.2.1
// ============================================================================
async function handleLkkFile(file) {
  if (!file) return;
  const statusEl = document.getElementById('lkk-file-status');
  statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Membaca dan mem-parsing PDF LKK 2.2.1...';

  try {
    const { pages } = await extractPdfLines(file);
    let allLines = pages.flatMap(p => p.lines);
    let fullText = allLines.join('\n');
    let isScannedLkk = false;

    // Fallback OCR otomatis jika LKK 2.2.1 yang diunggah berupa PDF hasil pindaian (scan)
    if (fullText.trim().length < 100) {
      isScannedLkk = true;
      allLines = [];
      for (let idx = 0; idx < pages.length; idx++) {
        statusEl.innerHTML = `<span class="spinner align-middle mr-2"></span> LKK terdeteksi sebagai hasil pindaian. Menjalankan OCR halaman ${idx + 1} dari ${pages.length}...`;
        const ocrText = await runOcrOnPdfPage(pages[idx].pageObj);
        ocrText.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(l => allLines.push(l));
      }
      fullText = allLines.join('\n');
    }

    const isDraft = /\bDRAFT\b/i.test(fullText);
    const npsnMatch = fullText.match(/(?:NPSN|Organisasi)\s*[:\-]?\s*(\d{8})/i);
    const docNpsn = npsnMatch ? npsnMatch[1] : '';

    let docTotal = 0;
    for (let i = allLines.length - 1; i >= 0; i--) {
      if (/\b(JUMLAH\s+BELANJA|TOTAL\s+ANGGARAN|JUMLAH\s+ANGGARAN|^JUMLAH\b|^TOTAL\b)/i.test(allLines[i])) {
        const nums = allLines[i].match(/\d{1,3}(?:\.\d{3})+(?:,\d{2})?/g);
        if (nums && nums.length > 0) {
          docTotal = parseIndoNumber(nums[nums.length - 1]);
          if (docTotal > 0) break;
        }
      }
    }

    // Ekstraksi berbasis koordinat (X, Y) kolom tabel LKK 2.2.1 ARKAS:
    // Kolom 1 (kiri): kode rekening 15+2 baris (misal "5.1.02.01.01.00" di atas, "01" di bawah)
    // Kolom 2 (tengah): uraian (sering rata tengah vertikal di antara baris 1 dan baris 2 kode rekening)
    // Kolom 6 (kanan, x > 72% lebar halaman): nominal Jumlah (Rp)
    const rekFullRegex = /^(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{4})$/;
    const rekSplit15Regex = /^(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{2})$/;
    const rekSplitDotRegex = /^(5\.\d\.\d{2}\.\d{2}\.\d{2}\.?)$/;
    const amountOnlyRegex = /^\d{1,3}(?:\.\d{3})+(?:,\d{2})?$/;

    const itemsMap = {};

    pages.forEach(pg => {
      const items = pg.rawItems || [];
      const col6MinX = (pg.width || 595) * 0.72;

      items.forEach(it => {
        let koderek = '';
        let yTop = it.y;
        let yBot = it.y;

        if (rekFullRegex.test(it.str)) {
          koderek = it.str;
        } else if (rekSplit15Regex.test(it.str)) {
          // Cari 2 digit lanjutan tepat di bawahnya pada kolom X yang sama
          const suf = items
            .filter(o => /^\d{2}$/.test(o.str) && Math.abs(o.x - it.x) <= 15 && o.y < it.y && (it.y - o.y) <= 22)
            .sort((a, b) => (it.y - a.y) - (it.y - b.y))[0];
          if (suf) {
            koderek = it.str + suf.str;
            yBot = suf.y;
          }
        } else if (rekSplitDotRegex.test(it.str)) {
          const suf = items
            .filter(o => /^\.?\d{4}$/.test(o.str) && Math.abs(o.x - it.x) <= 15 && o.y < it.y && (it.y - o.y) <= 22)
            .sort((a, b) => (it.y - a.y) - (it.y - b.y))[0];
          if (suf) {
            koderek = it.str.replace(/\.$/, '') + '.' + suf.str.replace(/^\./, '');
            yBot = suf.y;
          }
        }

        if (!koderek) return;

        const yMid = (yTop + yBot) / 2;

        // Cari nominal Jumlah (Rp) di kolom paling kanan (Kolom 6) yang sejajar secara vertikal
        const amtCandidates = items
          .filter(o => o.x >= col6MinX && amountOnlyRegex.test(o.str) && Math.abs(o.y - yMid) <= 22)
          .sort((a, b) => Math.abs(a.y - yMid) - Math.abs(b.y - yMid));

        const pagu = amtCandidates.length > 0 ? parseIndoNumber(amtCandidates[0].str) : 0;
        if (pagu <= 0) return;

        // Ambil uraian dari tabel induk Cabdin jika tersedia; jika belum ada, kumpulkan teks Kolom 2
        const masterRef = STATE.masterKoderek[koderek];
        let uraian = masterRef && masterRef.uraian ? masterRef.uraian : '';
        if (!uraian) {
          const uraianTokens = items
            .filter(o => o.x > it.x + 45 && o.x < col6MinX - 80 && o.y <= yTop + 8 && o.y >= yBot - 16)
            .sort((a, b) => Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x);
          uraian = maskPIIClient(uraianTokens.map(o => o.str).join(' '));
        }

        if (!itemsMap[koderek]) {
          itemsMap[koderek] = { koderek, kodeBelanja: classifyKodeBelanja(koderek), uraian, pagu };
        } else {
          itemsMap[koderek].pagu += pagu;
        }
      });
    });

    // Jika LKK hasil scan (OCR tidak punya koordinat rawItems), parse dari allLines hasil OCR
    if (isScannedLkk && Object.keys(itemsMap).length === 0) {
      const rFull = /(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{4})/;
      const r15 = /(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{2})(?!\d)/;
      const rAmt = /\b\d{1,3}(?:\.\d{3})+(?:,\d{2})?\b/g;
      for (let i = 0; i < allLines.length; i++) {
        const ln = allLines[i];
        let koderek = '';
        let endIdx = i;
        const mf = ln.match(rFull);
        if (mf) {
          koderek = mf[1];
        } else {
          const m15 = ln.match(r15);
          if (m15) {
            for (let k = i + 1; k <= Math.min(i + 2, allLines.length - 1); k++) {
              const m2 = allLines[k].match(/^(\d{2})\b/);
              if (m2) { koderek = m15[1] + m2[1]; endIdx = k; break; }
            }
          }
        }
        if (koderek) {
          let pagu = 0;
          for (let j = i; j <= Math.min(endIdx + 3, allLines.length - 1); j++) {
            const nums = allLines[j].replace(rFull, '').replace(r15, '').match(rAmt);
            if (nums && nums.length > 0) { pagu = parseIndoNumber(nums[nums.length - 1]); break; }
          }
          if (pagu > 0) {
            const ref = STATE.masterKoderek[koderek];
            const uraian = ref && ref.uraian ? ref.uraian : maskPIIClient(ln.replace(rFull, '').replace(r15, '').replace(rAmt, '').trim());
            if (!itemsMap[koderek]) itemsMap[koderek] = { koderek, kodeBelanja: classifyKodeBelanja(koderek), uraian, pagu };
            else itemsMap[koderek].pagu += pagu;
          }
        }
      }
    }

    const items = Object.values(itemsMap);
    const sumItems = items.reduce((a, b) => a + b.pagu, 0);
    if (docTotal === 0) docTotal = sumItems;

    const archiveFile = await fileToArchivePayload(file);
    STATE.lkkParsed = { docNpsn, isDraft, docTotal, items, archiveFile, rawTextSample: allLines.slice(0, 120).join('\n') };
    document.getElementById('lkk-doc-total').value = docTotal;
    renderLkkPreview();
    statusEl.textContent = `Selesai membaca ${file.name} (${pages.length} halaman, ${items.length} kode rekening).`;
  } catch (err) {
    statusEl.textContent = 'Gagal membaca PDF: ' + err.message;
    showToast('Gagal mem-parsing LKK: ' + err.message, 'error');
  }
}

function renderLkkPreview() {
  const p = STATE.lkkParsed;
  if (!p) return;
  document.getElementById('lkk-preview-card').classList.remove('hidden');
  document.getElementById('lkk-meta-info').innerHTML =
    `NPSN Dokumen: <strong>${p.docNpsn || '(Tidak terdeteksi di header)'}</strong> · ` +
    `Status Cap: <span class="badge ${p.isDraft ? 'badge-amber' : 'badge-green'}">${p.isDraft ? 'DRAFT (Perlu Persetujuan Admin)' : 'FINAL'}</span> · ` +
    `Jumlah Kode Rekening: <strong>${p.items.length}</strong>`;

  const tbody = document.getElementById('lkk-preview-tbody');
  tbody.innerHTML = p.items.map((it, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td class="font-mono font-semibold">${it.koderek}</td>
      <td><span class="badge badge-slate">${it.kodeBelanja}</span></td>
      <td>${it.uraian}</td>
      <td class="num font-semibold">${fmtRp(it.pagu)}</td>
    </tr>`).join('');

  const debugEl = document.getElementById('lkk-raw-debug');
  if (debugEl) debugEl.textContent = p.rawTextSample || '';

  revalidateLkkTotal();
}

function revalidateLkkTotal() {
  if (!STATE.lkkParsed) return;
  const sum = STATE.lkkParsed.items.reduce((a, b) => a + b.pagu, 0);
  const docTotal = Number(document.getElementById('lkk-doc-total').value || 0);
  const diff = sum - docTotal;
  const isOk = STATE.lkkParsed.items.length > 0 && Math.abs(diff) < 1;

  document.getElementById('lkk-sum-display').textContent = fmtRp(sum);
  document.getElementById('lkk-diff-display').innerHTML = isOk
    ? '<span class="badge badge-green">100% Sama dengan Total Dokumen</span>'
    : `<span class="badge badge-red">Selisih: ${fmtRp(diff)} (Tombol Konfirmasi Dinonaktifkan)</span>`;
  document.getElementById('lkk-validation-badge').innerHTML = isOk
    ? '<span class="badge badge-green">Siap Disimpan</span>'
    : '<span class="badge badge-red">Total Belum Cocok</span>';
  document.getElementById('btn-confirm-lkk').disabled = !isOk;
}

async function submitLkk() {
  const btn = document.getElementById('btn-confirm-lkk');
  btn.disabled = true;
  btn.textContent = 'Menyimpan ke Spreadsheet...';

  const payload = {
    tahun: document.getElementById('lkk-tahun').value,
    sumberDana: document.getElementById('lkk-sumber').value,
    docNpsn: STATE.lkkParsed.docNpsn,
    docTotal: Number(document.getElementById('lkk-doc-total').value || 0),
    isDraft: STATE.lkkParsed.isDraft,
    items: STATE.lkkParsed.items,
    archiveFile: STATE.lkkParsed.archiveFile || null
  };

  try {
    const res = await callGasApi('saveLkk', { sessionUser: STATE.user, payload });
    if (!res.success) return showToast(res.message, 'error');
    showToast(res.message, 'success');
    switchTab('dashboard');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✅ Konfirmasi & Simpan ke Master Pagu';
  }
}

// ============================================================================
// LANGKAH 2: PARSER BKU BULANAN (HYBRID PDF BERTEKS + OCR HALAMAN PINDAIAN)
// ============================================================================
async function handleBkuFile(file) {
  if (!file) return;
  const statusEl = document.getElementById('bku-file-status');
  statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Membaca PDF BKU...';

  try {
    const { pages } = await extractPdfLines(file);
    const allLines = [];
    let ocrUsed = false;

    for (let idx = 0; idx < pages.length; idx++) {
      const pg = pages[idx];
      if (pg.rawText.trim().length < 60) {
        ocrUsed = true;
        statusEl.innerHTML = `<span class="spinner align-middle mr-2"></span> PDF terdeteksi sebagai hasil pindaian (scan). Menjalankan OCR halaman ${idx + 1} dari ${pages.length}...`;
        const ocrText = await runOcrOnPdfPage(pg.pageObj);
        pg.ocrText = ocrText;
        ocrText.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(l => allLines.push(l));
      } else {
        pg.lines.forEach(l => allLines.push(l));
      }
    }

    const fullText = allLines.join('\n');

    const npsnMatch = fullText.match(/NPSN\s*[:\-]?\s*(\d{8})/i);
    const docNpsn = npsnMatch ? npsnMatch[1] : '';

    // Deteksi apakah kepala BKU hanya memuat 1 sumber dana (PRD Bagian 2)
    const hasReg = /BOSP?\s*Reguler|BOSREG/i.test(fullText);
    const hasKin = /BOSP?\s*Kinerja|BOSKIN/i.test(fullText);
    const defaultSumber = (hasKin && !hasReg) ? 'BOSKIN' : 'BOSREG';

    const bulanIdx = Number(document.getElementById('bku-bulan').value);
    const rekFullRegex = /(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{4})/;
    const rek15Regex = /(5\.\d\.\d{2}\.\d{2}\.\d{2}\.\d{2})(?!\d)/;
    const dateRegex = /(\d{2}[-\/]\d{2}[-\/]\d{4})/;
    const buktiRegex = /\b([A-Z]{2,5}\d{2,6})\b/;
    const numTokenRegex = /\b\d{1,3}(?:\.\d{3})+(?:,\d{2})?\b|\b0\b/g;

    // Gabungkan baris-baris yang merupakan lanjutan dari baris bertanggal (misal kode rekening 15+2 atau uraian 2 baris)
    const rowBlocks = [];
    let currentBlock = null;
    for (let i = 0; i < allLines.length; i++) {
      const line = allLines[i];
      if (dateRegex.test(line)) {
        if (currentBlock) rowBlocks.push(currentBlock);
        currentBlock = { lines: [line] };
      } else if (currentBlock) {
        // Berhenti menempel jika masuk ke footer/jumlah/penutup halaman
        if (/^(Jumlah|Pada\s+hari|Saldo\s+Buku|BKU\s+|Halaman\s+\d|1\s+2\s+3)/i.test(line)) {
          rowBlocks.push(currentBlock);
          currentBlock = null;
        } else if (currentBlock.lines.length < 4) {
          currentBlock.lines.push(line);
        }
      }
    }
    if (currentBlock) rowBlocks.push(currentBlock);

    const transactions = [];
    let rawOutflow = 0, totalPenerimaan = 0, totalBunga = 0, totalAdminBank = 0, pajakTerima = 0, pajakSetor = 0, saldoAwal = 0;

    rowBlocks.forEach((blk, idx) => {
      const joined = blk.lines.join(' ').replace(/\s+/g, ' ').trim();
      const dMatch = joined.match(dateRegex);
      if (!dMatch) return;
      const tanggal = dMatch[1];
      const parts = tanggal.split(/[-\/]/);
      const txMonth = parseInt(parts[1], 10) - 1;
      const outOfMonth = !isNaN(txMonth) && txMonth !== bulanIdx;

      // Deteksi Saldo Awal (Saldo Bank/Tunai Bulan Lalu)
      if (/Saldo\s+(Awal|Bank\s+Bulan|Tunai\s+Bulan|Bulan\s+Lalu)/i.test(joined)) {
        const nums = joined.replace(dateRegex, '').match(numTokenRegex) || [];
        if (nums.length > 0) {
          saldoAwal += parseIndoNumber(nums[nums.length - 1]);
        }
        return;
      }

      // Ekstrak kode rekening (utuh 17 karakter ATAU 15+2 karakter yang terpisah spasi/baris)
      let koderek = '';
      const mFull = joined.match(rekFullRegex);
      if (mFull) {
        koderek = mFull[1];
      } else {
        const m15 = joined.match(rek15Regex);
        if (m15) {
          const after15 = joined.slice(joined.indexOf(m15[1]) + m15[1].length);
          const m2 = after15.match(/^\s*(\d{2})\b/);
          if (m2) {
            koderek = m15[1] + m2[1];
          } else {
            // Cek baris kedua/ketiga dalam blok yang diawali 2 digit (kasus tabel 2-baris di OCR/PDF)
            for (let b = 1; b < blk.lines.length; b++) {
              const m2Line = blk.lines[b].match(/(?:^|\s)(\d{2})(?:\s|$)/);
              if (m2Line) {
                koderek = m15[1] + m2Line[1];
                break;
              }
            }
          }
        }
      }

      const bMatch = joined.match(buktiRegex);
      const noBukti = bMatch ? bMatch[1] : ('ROW-' + (idx + 1));

      // Ambil angka-angka di 3 kolom kanan (Penerimaan | Pengeluaran | Saldo) setelah membersihkan tanggal & kode
      const cleanForNum = joined
        .replace(dateRegex, '')
        .replace(rekFullRegex, '')
        .replace(rek15Regex, '')
        .replace(/\b\d{2}\.\d{2}\.\d{2}\.?\b/g, '') // kode kegiatan misal 06.07.01.
        .replace(/\b\d{12,18}\b/g, '');              // NIK/NIP
      const nums = cleanForNum.match(numTokenRegex) || [];
      if (nums.length === 0) return;

      const parsedNums = nums.map(parseIndoNumber);
      // Kolom kanan BKU: [..., Penerimaan, Pengeluaran, Saldo]
      const colPenerimaan = parsedNums.length >= 3 ? parsedNums[parsedNums.length - 3] : 0;
      const colPengeluaran = parsedNums.length >= 2 ? parsedNums[parsedNums.length - 2] : parsedNums[0];

      // Klasifikasi Filter Transaksi (PRD 7.2)
      const isTarikTunai = /Tarik\s+Tunai/i.test(joined);
      const isPergeseran = /Pergeseran\s+Uang/i.test(joined);
      const isTerimaPajak = /Terima\s+(Pajak|PPN|PPh|SIPLah)/i.test(joined);
      const isSetorPajak = /Setor\s+(Pajak|PPN|PPh|SIPLah)/i.test(joined);
      const isBunga = /Bunga\s+Bank/i.test(joined) && !/Pajak/i.test(joined);
      const isAdminBank = /(Pajak\s+Bunga|Biaya\s+Admin|Admin\s+Bank)/i.test(joined);
      const isPenerimaanDana = /(Terima\s+Dana|Penerimaan\s+BOSP|Tahap\s+[12I]+)/i.test(joined);

      let tipeTransaksi = 'BELANJA';
      let isRealisasi = false;
      let nominal = colPengeluaran;

      if (isTarikTunai) {
        tipeTransaksi = 'TARIK_TUNAI';
        nominal = colPengeluaran || colPenerimaan;
        rawOutflow += nominal;
      } else if (isPergeseran) {
        tipeTransaksi = 'PERGESERAN_BANK';
        nominal = colPenerimaan || colPengeluaran;
      } else if (isTerimaPajak) {
        tipeTransaksi = 'TERIMA_PAJAK_SIPLAH';
        nominal = colPenerimaan || colPengeluaran;
        pajakTerima += nominal;
      } else if (isSetorPajak) {
        tipeTransaksi = 'SETOR_PAJAK_SIPLAH';
        nominal = colPengeluaran || colPenerimaan;
        pajakSetor += nominal;
        rawOutflow += nominal;
      } else if (isBunga) {
        tipeTransaksi = 'BUNGA_BANK';
        nominal = colPenerimaan;
        totalBunga += nominal;
      } else if (isAdminBank) {
        tipeTransaksi = 'ADMIN_BANK';
        nominal = colPengeluaran;
        totalAdminBank += nominal;
      } else if (isPenerimaanDana) {
        tipeTransaksi = 'PENERIMAAN_DANA';
        nominal = colPenerimaan || colPengeluaran;
        totalPenerimaan += nominal;
      } else if (koderek || /^BPU|^BNU/i.test(noBukti)) {
        tipeTransaksi = 'BELANJA';
        isRealisasi = true;
        nominal = colPengeluaran;
        rawOutflow += nominal;
      } else {
        return;
      }

      if (nominal === 0 && !isBunga && !isAdminBank) return;

      transactions.push({
        tanggal, outOfMonth, noBukti, koderek, tipeTransaksi, isRealisasi,
        sumberDana: defaultSumber,
        uraian: maskPIIClient(joined.replace(dateRegex, '').replace(rekFullRegex, '').replace(rek15Regex, '').slice(0, 140)),
        nominal
      });
    });

    // Baca ringkasan penutup BKU (Saldo Buku Kas Umum, Saldo Bank, Saldo Kas Tunai)
    const saMatch = fullText.match(/Saldo\s+(?:Buku\s+Kas\s+Umum|Akhir|BKU)[^\d]*([\d.,]+)/i);
    const saldoAkhirDoc = saMatch ? parseIndoNumber(saMatch[1]) : 0;
    const sbMatch = fullText.match(/Saldo\s+Bank[^\d]*([\d.,]+)/i);
    const saldoBankDoc = sbMatch ? parseIndoNumber(sbMatch[1]) : 0;
    const stMatch = fullText.match(/Saldo\s+Kas\s+Tunai[^\d]*([\d.,]+)/i);
    const saldoTunaiDoc = stMatch ? parseIndoNumber(stMatch[1]) : 0;

    const archiveFile = await fileToArchivePayload(file);
    const pajakBelumDisetor = Math.max(0, pajakTerima - pajakSetor);

    // Jika saldo awal dari PDF = 0, ambil dari profil Saldo Awal sekolah jika sudah diset
    if (saldoAwal === 0 && STATE.user && STATE.user.saldoAwal) {
      const sa = STATE.user.saldoAwal;
      saldoAwal = Number(sa.BOSREG.tunai || 0) + Number(sa.BOSREG.bank || 0) + Number(sa.BOSKIN.tunai || 0) + Number(sa.BOSKIN.bank || 0);
    }

    STATE.bkuParsed = {
      docNpsn, transactions, rawOutflow, saldoAwal,
      totalPenerimaan: totalPenerimaan + totalBunga + pajakBelumDisetor,
      totalAdminBank, saldoAkhirDoc, archiveFile,
      rawTextSample: allLines.slice(0, 120).join('\n')
    };

    document.getElementById('bku-saldo-awal').value = saldoAwal;
    document.getElementById('bku-penerimaan').value = totalPenerimaan + totalBunga + pajakBelumDisetor;
    document.getElementById('bku-admin-bank').value = totalAdminBank;
    document.getElementById('bku-saldo-akhir-doc').value = saldoAkhirDoc;

    // Otomatis isi sisa tunai/bank ke sumber dana default jika 1 sumber
    if (defaultSumber === 'BOSKIN') {
      document.getElementById('bku-tunai-kin').value = saldoTunaiDoc;
      document.getElementById('bku-bank-kin').value = saldoBankDoc;
    } else {
      document.getElementById('bku-tunai-reg').value = saldoTunaiDoc;
      document.getElementById('bku-bank-reg').value = saldoBankDoc;
    }

    const debugEl = document.getElementById('bku-raw-debug');
    if (debugEl) debugEl.textContent = STATE.bkuParsed.rawTextSample;

    renderBkuPreview();
    statusEl.textContent = `Selesai membaca ${file.name} (${transactions.length} baris transaksi terdeteksi${ocrUsed ? ' via OCR' : ''}).`;
  } catch (err) {
    statusEl.textContent = 'Gagal membaca BKU: ' + err.message;
    showToast('Gagal mem-parsing BKU: ' + err.message, 'error');
  }
}

function renderBkuPreview() {
  const b = STATE.bkuParsed;
  if (!b) return;
  document.getElementById('bku-preview-card').classList.remove('hidden');

  const groupsMap = {};
  let totalSah = 0, totalReg = 0, totalKin = 0;

  b.transactions.forEach(tx => {
    if (tx.isRealisasi) {
      totalSah += tx.nominal;
      if (tx.sumberDana === 'BOSKIN') totalKin += tx.nominal;
      else totalReg += tx.nominal;
    }
    const gKey = tx.noBukti + '|' + tx.tipeTransaksi;
    if (!groupsMap[gKey]) {
      groupsMap[gKey] = {
        noBukti: tx.noBukti, tanggal: tx.tanggal, tipe: tx.tipeTransaksi,
        isRealisasi: tx.isRealisasi, sumberDana: tx.sumberDana,
        count: 0, nominal: 0, sampleUraian: tx.uraian
      };
    }
    groupsMap[gKey].count += 1;
    groupsMap[gKey].nominal += tx.nominal;
  });

  document.getElementById('bku-sum-raw').textContent = fmtRp(b.rawOutflow);
  document.getElementById('bku-sum-sah').textContent = fmtRp(totalSah);
  document.getElementById('bku-sum-reg').textContent = fmtRp(totalReg);
  document.getElementById('bku-sum-kin').textContent = fmtRp(totalKin);

  document.getElementById('bku-groups-tbody').innerHTML = Object.values(groupsMap).map(g => `
    <tr>
      <td class="font-mono font-semibold">${g.noBukti}</td>
      <td class="whitespace-nowrap">${g.tanggal}</td>
      <td><span class="badge ${g.isRealisasi ? 'badge-green' : 'badge-slate'}">${g.tipe}</span></td>
      <td class="text-center">${g.count}</td>
      <td class="text-xs text-slate-600 max-w-xs truncate" title="${g.sampleUraian}">${g.sampleUraian}</td>
      <td class="num font-semibold">${fmtRp(g.nominal)}</td>
      <td>
        <select onchange="tagBukti('${g.noBukti}', this.value)"
          class="px-2 py-1 border rounded text-xs font-semibold ${g.sumberDana === 'BOSKIN' ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-emerald-50 text-emerald-800 border-emerald-300'}">
          <option value="BOSREG" ${g.sumberDana === 'BOSREG' ? 'selected' : ''}>BOSREG</option>
          <option value="BOSKIN" ${g.sumberDana === 'BOSKIN' ? 'selected' : ''}>BOSKIN</option>
        </select>
      </td>
    </tr>`).join('');

  renderBkuEditTable();
  recalcBkuBalance();
}

function renderBkuEditTable() {
  const tbody = document.getElementById('bku-edit-tbody');
  if (!tbody || !STATE.bkuParsed) return;
  tbody.innerHTML = STATE.bkuParsed.transactions.map((tx, idx) => `
    <tr>
      <td><input value="${tx.tanggal || ''}" onchange="updateBkuTx(${idx},'tanggal',this.value)" class="w-24 px-1.5 py-1 border rounded text-xs"></td>
      <td><input value="${tx.noBukti || ''}" onchange="updateBkuTx(${idx},'noBukti',this.value)" class="w-20 px-1.5 py-1 border rounded text-xs font-mono"></td>
      <td><input value="${tx.koderek || ''}" onchange="updateBkuTx(${idx},'koderek',this.value)" class="w-36 px-1.5 py-1 border rounded text-xs font-mono" placeholder="5.1.02.xx.xx.xxxx"></td>
      <td class="text-xs">${tx.tipeTransaksi}</td>
      <td>
        <select onchange="updateBkuTx(${idx},'sumberDana',this.value)" class="px-1.5 py-1 border rounded text-xs">
          <option value="BOSREG" ${tx.sumberDana === 'BOSREG' ? 'selected' : ''}>BOSREG</option>
          <option value="BOSKIN" ${tx.sumberDana === 'BOSKIN' ? 'selected' : ''}>BOSKIN</option>
        </select>
      </td>
      <td class="text-center">
        <input type="checkbox" ${tx.isRealisasi ? 'checked' : ''} onchange="updateBkuTx(${idx},'isRealisasi',this.checked)">
      </td>
      <td><input type="number" value="${tx.nominal || 0}" onchange="updateBkuTx(${idx},'nominal',Number(this.value||0))" class="w-28 px-1.5 py-1 border rounded text-xs text-right"></td>
      <td><button type="button" onclick="deleteBkuTx(${idx})" class="text-red-600 hover:text-red-800 text-xs font-bold">✕</button></td>
    </tr>`).join('');
}

function updateBkuTx(idx, field, val) {
  if (!STATE.bkuParsed || !STATE.bkuParsed.transactions[idx]) return;
  STATE.bkuParsed.transactions[idx][field] = val;
  renderBkuPreview();
}

function deleteBkuTx(idx) {
  if (!STATE.bkuParsed) return;
  STATE.bkuParsed.transactions.splice(idx, 1);
  renderBkuPreview();
}

function addManualBkuRow() {
  if (!STATE.bkuParsed) {
    STATE.bkuParsed = { docNpsn: '', transactions: [], rawOutflow: 0, saldoAwal: 0, totalPenerimaan: 0, totalAdminBank: 0, saldoAkhirDoc: 0, archiveFile: null };
    document.getElementById('bku-preview-card').classList.remove('hidden');
  }
  const bln = String(Number(document.getElementById('bku-bulan').value) + 1).padStart(2, '0');
  const thn = document.getElementById('bku-tahun').value;
  STATE.bkuParsed.transactions.push({
    tanggal: `01-${bln}-${thn}`,
    outOfMonth: false,
    noBukti: 'MANUAL',
    koderek: '',
    tipeTransaksi: 'BELANJA',
    isRealisasi: true,
    sumberDana: 'BOSREG',
    uraian: 'Input koreksi manual',
    nominal: 0
  });
  renderBkuPreview();
}

function tagBukti(noBukti, sumber) {
  if (!STATE.bkuParsed) return;
  STATE.bkuParsed.transactions.forEach(tx => { if (tx.noBukti === noBukti) tx.sumberDana = sumber; });
  renderBkuPreview();
}

function tagAllBku(sumber) {
  if (!STATE.bkuParsed) return;
  STATE.bkuParsed.transactions.forEach(tx => { tx.sumberDana = sumber; });
  renderBkuPreview();
}

function recalcBkuBalance() {
  if (!STATE.bkuParsed) return;
  const totalSah = STATE.bkuParsed.transactions.filter(t => t.isRealisasi).reduce((a, b) => a + b.nominal, 0);
  const sa = Number(document.getElementById('bku-saldo-awal').value || 0);
  const pen = Number(document.getElementById('bku-penerimaan').value || 0);
  const adm = Number(document.getElementById('bku-admin-bank').value || 0);
  const docAkhir = Number(document.getElementById('bku-saldo-akhir-doc').value || 0);

  const calcAkhir = sa + pen - (totalSah + adm);
  const diff = calcAkhir - docAkhir;
  const badge = document.getElementById('bku-balance-badge');
  const note = document.getElementById('bku-balance-note');

  if (docAkhir === 0) {
    badge.className = 'badge badge-amber';
    badge.textContent = 'Isi Saldo Akhir Penutup';
    note.textContent = `Saldo Akhir Kalkulasi Sistem: ${fmtRp(calcAkhir)}. Masukkan Saldo Akhir dari halaman penutup BKU untuk verifikasi.`;
  } else if (Math.abs(diff) < 1) {
    badge.className = 'badge badge-green';
    badge.textContent = 'Seimbang (Cocok)';
    note.textContent = `Saldo Akhir Kalkulasi (${fmtRp(calcAkhir)}) cocok 100% dengan penutup BKU.`;
  } else {
    badge.className = 'badge badge-red';
    badge.textContent = `Selisih ${fmtRp(diff)}`;
    note.textContent = `Perhatian: Saldo Akhir Kalkulasi (${fmtRp(calcAkhir)}) berbeda ${fmtRp(diff)} dari penutup BKU (${fmtRp(docAkhir)}).`;
  }
}

async function submitBku() {
  if (!STATE.bkuParsed) return;
  const btn = document.getElementById('btn-confirm-bku');
  btn.disabled = true;
  btn.textContent = 'Menyimpan Realisasi BKU...';

  // Hitung penerimaan Tahap 1 & Tahap 2 otomatis per sumber dana dari transaksi BKU
  const tahap = { BOSREG: { t1: 0, t2: 0 }, BOSKIN: { t1: 0, t2: 0 } };
  STATE.bkuParsed.transactions.forEach(tx => {
    if (tx.tipeTransaksi === 'PENERIMAAN_DANA') {
      const s = tx.sumberDana === 'BOSKIN' ? 'BOSKIN' : 'BOSREG';
      if (/Tahap\s*(?:2|II\b)/i.test(tx.uraian || '')) tahap[s].t2 += Number(tx.nominal || 0);
      else tahap[s].t1 += Number(tx.nominal || 0);
    }
  });

  const payload = {
    tahun: document.getElementById('bku-tahun').value,
    bulanIdx: Number(document.getElementById('bku-bulan').value),
    docNpsn: STATE.bkuParsed.docNpsn,
    transactions: STATE.bkuParsed.transactions,
    archiveFile: STATE.bkuParsed.archiveFile || null,
    kasSummary: {
      BOSREG: {
        sisaTunai: Number(document.getElementById('bku-tunai-reg').value || 0),
        sisaBank: Number(document.getElementById('bku-bank-reg').value || 0),
        penerimaanTahap1: tahap.BOSREG.t1,
        penerimaanTahap2: tahap.BOSREG.t2
      },
      BOSKIN: {
        sisaTunai: Number(document.getElementById('bku-tunai-kin').value || 0),
        sisaBank: Number(document.getElementById('bku-bank-kin').value || 0),
        penerimaanTahap1: tahap.BOSKIN.t1,
        penerimaanTahap2: tahap.BOSKIN.t2
      }
    }
  };

  try {
    const res = await callGasApi('saveBku', { sessionUser: STATE.user, payload });
    if (!res.success) return showToast(res.message, 'error');
    showToast(res.message, 'success');
    switchTab('dashboard');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '✅ Konfirmasi & Simpan Realisasi BKU';
  }
}

// ============================================================================
// LANGKAH 3: PARSER SPTJM & VERIFIKASI
// ============================================================================
async function handleSptjmFile(file) {
  if (!file) return;
  const statusEl = document.getElementById('sptjm-file-status');
  statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Membaca dokumen SPTJM (teks/OCR)...';

  try {
    STATE.sptjmArchiveFile = await fileToArchivePayload(file);
    let text = '';
    if (file.type === 'application/pdf') {
      const { pages } = await extractPdfLines(file);
      text = pages.map(p => p.rawText).join('\n');
      if (text.trim().length < 100 && pages.length > 0) {
        const ocrParts = [];
        for (let idx = 0; idx < pages.length; idx++) {
          statusEl.innerHTML = `<span class="spinner align-middle mr-2"></span> PDF SPTJM terdeteksi sebagai pindaian. Menjalankan OCR halaman ${idx + 1} dari ${pages.length}...`;
          ocrParts.push(await runOcrOnPdfPage(pages[idx].pageObj));
        }
        text = ocrParts.join('\n');
      }
    } else {
      statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Menjalankan OCR pada gambar SPTJM...';
      const res = await Tesseract.recognize(file, 'ind+eng');
      text = res.data.text || '';
    }

    const extractNum = (regex) => {
      const m = text.match(regex);
      return m ? parseIndoNumber(m[1]) : 0;
    };

    document.getElementById('sptjm-saldo-awal').value = extractNum(/Saldo\s+Awal[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-tahap1').value = extractNum(/Tahap\s*(?:I\b|1)[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-tahap2').value = extractNum(/Tahap\s*(?:II\b|2)[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-operasi').value = extractNum(/Belanja\s+Operasi[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-modal').value = extractNum(/Belanja\s+Modal[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-tunai').value = extractNum(/(?:Sisa\s+)?Kas\s+Tunai[^\d]*([\d.,]+)/i);
    document.getElementById('sptjm-bank').value = extractNum(/(?:Sisa\s+)?(?:di\s+|Kas\s+)?Bank[^\d]*([\d.,]+)/i);

    statusEl.textContent = `Pembacaan ${file.name} selesai. Silakan periksa & sesuaikan angka di bawah jika tertimpa cap/stempel.`;
  } catch (err) {
    statusEl.textContent = 'Gagal membaca SPTJM: ' + err.message;
    showToast('Error OCR SPTJM: ' + err.message, 'error');
  }
}

async function submitSptjm() {
  const btn = document.getElementById('btn-verify-sptjm');
  btn.disabled = true;
  btn.textContent = 'Mencocokkan dengan GABUNGAN...';

  const payload = {
    tahun: document.getElementById('sptjm-tahun').value,
    bulanIdx: Number(document.getElementById('sptjm-bulan').value),
    saldoAwal: Number(document.getElementById('sptjm-saldo-awal').value || 0),
    tahap1: Number(document.getElementById('sptjm-tahap1').value || 0),
    tahap2: Number(document.getElementById('sptjm-tahap2').value || 0),
    belanjaOperasi: Number(document.getElementById('sptjm-operasi').value || 0),
    belanjaModal: Number(document.getElementById('sptjm-modal').value || 0),
    sisaTunai: Number(document.getElementById('sptjm-tunai').value || 0),
    sisaBank: Number(document.getElementById('sptjm-bank').value || 0),
    archiveFile: STATE.sptjmArchiveFile || null
  };

  try {
    const res = await callGasApi('verifySptjm', { sessionUser: STATE.user, payload });
    if (!res.success) return showToast(res.message, 'error');
    STATE.lastReceipt = res.receipt || null;
    showToast(res.message, res.status === 'Sama' ? 'success' : 'error');

    document.getElementById('sptjm-result-card').classList.remove('hidden');
    const badge = document.getElementById('sptjm-status-badge');
    badge.className = 'badge ' + (res.status === 'Sama' ? 'badge-green' : 'badge-red');
    badge.textContent = res.status;

    const c = res.comparison;
    const rows = [
      ['Belanja Operasi (BBJ 5.1.02)', c.operasi],
      ['Belanja Modal (BMA 5.2.02 + BML 5.2.05)', c.modal],
      ['Sisa Kas Tunai', c.tunai],
      ['Sisa di Bank', c.bank]
    ];
    document.getElementById('sptjm-diff-tbody').innerHTML = rows.map(([label, d]) => `
      <tr>
        <td class="font-medium">${label}</td>
        <td class="num">${fmtRp(d.sptjm)}</td>
        <td class="num">${fmtRp(d.bku)}</td>
        <td class="num font-bold ${Math.abs(d.selisih) < 1 ? 'text-emerald-700' : 'text-red-700'}">${fmtRp(d.selisih)}</td>
      </tr>`).join('');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔍 Verifikasi & Cocokkan dengan Lembar GABUNGAN';
  }
}

// ============================================================================
// PANEL ADMIN CABANG DINAS
// ============================================================================
async function loadAdminData() {
  try {
    const res = await callGasApi('getAdminData', { sessionUser: STATE.user });
    if (!res.success) return showToast(res.message, 'error');

    const tbDraft = document.getElementById('admin-draft-tbody');
    tbDraft.innerHTML = res.draftQueue.length === 0
      ? '<tr><td colspan="7" class="text-center text-slate-400 py-4">Tidak ada LKK Draft menunggu persetujuan.</td></tr>'
      : res.draftQueue.map(d => `
        <tr>
          <td class="font-mono">${d.npsn}</td>
          <td class="font-semibold">${d.namaSekolah}</td>
          <td><span class="badge badge-blue">${d.sumberDana}</span></td>
          <td>${d.tahun}</td>
          <td class="num">${d.jumlahRek}</td>
          <td class="num font-semibold">${fmtRp(d.totalPagu)}</td>
          <td><button onclick="approveDraft('${d.npsn}','${d.sumberDana}','${d.tahun}')" class="px-3 py-1 bg-emerald-700 text-white rounded text-xs font-semibold">Setujui Final</button></td>
        </tr>`).join('');

    document.getElementById('admin-rek-tbody').innerHTML = res.koderekList.map(r => `
      <tr><td class="font-mono text-xs">${r.koderek}</td><td>${r.kodeBelanja}</td><td>${r.uraian}</td></tr>`).join('');

    document.getElementById('admin-sek-tbody').innerHTML = res.sekolahList.map(s => `
      <tr><td class="font-mono text-xs">${s.npsn}</td><td>${s.nama}</td><td>${s.jenjang}</td><td><span class="badge badge-slate">${s.role}</span></td></tr>`).join('');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function approveDraft(npsn, sumberDana, tahun) {
  try {
    const res = await callGasApi('approveDraftLkk', { sessionUser: STATE.user, npsn, sumberDana, tahun });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) loadAdminData();
  } catch (err) { showToast(err.message, 'error'); }
}


function openSaldoAwalModal() {
  const sa = (STATE.user && STATE.user.saldoAwal) || { BOSREG: { tunai: 0, bank: 0 }, BOSKIN: { tunai: 0, bank: 0 } };
  document.getElementById('sa-reg-tunai').value = sa.BOSREG.tunai || 0;
  document.getElementById('sa-reg-bank').value = sa.BOSREG.bank || 0;
  document.getElementById('sa-kin-tunai').value = sa.BOSKIN.tunai || 0;
  document.getElementById('sa-kin-bank').value = sa.BOSKIN.bank || 0;
  document.getElementById('modal-saldo').classList.remove('hidden');
}

function closeSaldoAwalModal() {
  document.getElementById('modal-saldo').classList.add('hidden');
}

async function submitSaldoAwal() {
  const saldoAwal = {
    BOSREG: {
      tunai: Number(document.getElementById('sa-reg-tunai').value || 0),
      bank: Number(document.getElementById('sa-reg-bank').value || 0)
    },
    BOSKIN: {
      tunai: Number(document.getElementById('sa-kin-tunai').value || 0),
      bank: Number(document.getElementById('sa-kin-bank').value || 0)
    }
  };
  const btn = document.getElementById('btn-save-saldo');
  btn.disabled = true;
  try {
    const res = await callGasApi('saveSaldoAwal', { sessionUser: STATE.user, saldoAwal });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      STATE.user.saldoAwal = res.saldoAwal;
      localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
      closeSaldoAwalModal();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function addMasterKoderek() {
  const item = {
    koderek: document.getElementById('adm-rek-kode').value,
    uraian: document.getElementById('adm-rek-uraian').value
  };
  try {
    const res = await callGasApi('saveMasterKoderek', { sessionUser: STATE.user, item });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      document.getElementById('adm-rek-kode').value = '';
      document.getElementById('adm-rek-uraian').value = '';
      loadAdminData();
    }
  } catch (err) { showToast(err.message, 'error'); }
}


function openSaldoAwalModal() {
  const sa = (STATE.user && STATE.user.saldoAwal) || { BOSREG: { tunai: 0, bank: 0 }, BOSKIN: { tunai: 0, bank: 0 } };
  document.getElementById('sa-reg-tunai').value = sa.BOSREG.tunai || 0;
  document.getElementById('sa-reg-bank').value = sa.BOSREG.bank || 0;
  document.getElementById('sa-kin-tunai').value = sa.BOSKIN.tunai || 0;
  document.getElementById('sa-kin-bank').value = sa.BOSKIN.bank || 0;
  document.getElementById('modal-saldo').classList.remove('hidden');
}

function closeSaldoAwalModal() {
  document.getElementById('modal-saldo').classList.add('hidden');
}

async function submitSaldoAwal() {
  const saldoAwal = {
    BOSREG: {
      tunai: Number(document.getElementById('sa-reg-tunai').value || 0),
      bank: Number(document.getElementById('sa-reg-bank').value || 0)
    },
    BOSKIN: {
      tunai: Number(document.getElementById('sa-kin-tunai').value || 0),
      bank: Number(document.getElementById('sa-kin-bank').value || 0)
    }
  };
  const btn = document.getElementById('btn-save-saldo');
  btn.disabled = true;
  try {
    const res = await callGasApi('saveSaldoAwal', { sessionUser: STATE.user, saldoAwal });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      STATE.user.saldoAwal = res.saldoAwal;
      localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
      closeSaldoAwalModal();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function addSekolah() {
  const item = {
    npsn: document.getElementById('adm-sek-npsn').value,
    nama: document.getElementById('adm-sek-nama').value,
    jenjang: document.getElementById('adm-sek-jenjang').value,
    role: document.getElementById('adm-sek-role').value,
    pin: document.getElementById('adm-sek-pin').value
  };
  try {
    const res = await callGasApi('saveSekolah', { sessionUser: STATE.user, item });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      document.getElementById('adm-sek-npsn').value = '';
      document.getElementById('adm-sek-nama').value = '';
      loadAdminData();
    }
  } catch (err) { showToast(err.message, 'error'); }
}


function openSaldoAwalModal() {
  const sa = (STATE.user && STATE.user.saldoAwal) || { BOSREG: { tunai: 0, bank: 0 }, BOSKIN: { tunai: 0, bank: 0 } };
  document.getElementById('sa-reg-tunai').value = sa.BOSREG.tunai || 0;
  document.getElementById('sa-reg-bank').value = sa.BOSREG.bank || 0;
  document.getElementById('sa-kin-tunai').value = sa.BOSKIN.tunai || 0;
  document.getElementById('sa-kin-bank').value = sa.BOSKIN.bank || 0;
  document.getElementById('modal-saldo').classList.remove('hidden');
}

function closeSaldoAwalModal() {
  document.getElementById('modal-saldo').classList.add('hidden');
}

async function submitSaldoAwal() {
  const saldoAwal = {
    BOSREG: {
      tunai: Number(document.getElementById('sa-reg-tunai').value || 0),
      bank: Number(document.getElementById('sa-reg-bank').value || 0)
    },
    BOSKIN: {
      tunai: Number(document.getElementById('sa-kin-tunai').value || 0),
      bank: Number(document.getElementById('sa-kin-bank').value || 0)
    }
  };
  const btn = document.getElementById('btn-save-saldo');
  btn.disabled = true;
  try {
    const res = await callGasApi('saveSaldoAwal', { sessionUser: STATE.user, saldoAwal });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) {
      STATE.user.saldoAwal = res.saldoAwal;
      localStorage.setItem('BOSP_SESSION', JSON.stringify({ user: STATE.user, masterKoderek: STATE.masterKoderek }));
      closeSaldoAwalModal();
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}
// ============================================================================
// LANGKAH 4: UNGGAH SCAN REKENING KORAN (RC) BULANAN (PDF / GAMBAR + OCR)
// ============================================================================
async function handleRcFile(file) {
  if (!file) return;
  const statusEl = document.getElementById('rc-file-status');
  statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Membaca scan Rekening Koran & menyiapkan arsip...';

  try {
    STATE.rcArchiveFile = await fileToArchivePayload(file);
    let text = '';
    if (file.type === 'application/pdf') {
      const { pages } = await extractPdfLines(file);
      text = pages.map(p => p.rawText).join('\n');
      if (text.trim().length < 80 && pages.length > 0) {
        const lastIdx = pages.length - 1;
        statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> PDF terdeteksi sebagai scan. Menjalankan OCR halaman terakhir...';
        text = await runOcrOnPdfPage(pages[lastIdx].pageObj);
      }
    } else {
      statusEl.innerHTML = '<span class="spinner align-middle mr-2"></span> Menjalankan OCR pada foto/scan Rekening Koran...';
      const res = await Tesseract.recognize(file, 'ind+eng');
      text = res.data.text || '';
    }

    // Cari pola Saldo Akhir / Closing Balance pada Rekening Koran
    const mSaldo = text.match(/(?:Saldo\s+Akhir|Ending\s+Balance|Closing\s+Balance|Total\s+Saldo)[^\d]*([\d.,]+)/i);
    if (mSaldo) {
      document.getElementById('rc-saldo-akhir').value = parseIndoNumber(mSaldo[1]);
    }

    const sizeNote = file.size > 6 * 1024 * 1024 ? ' (Catatan: ukuran > 6 MB, tidak diarsipkan otomatis ke Drive)' : ' (Siap diarsipkan ke Google Drive)';
    statusEl.textContent = `Berkas ${file.name} siap.${sizeNote} Periksa Saldo Akhir di bawah lalu klik Simpan.`;
  } catch (err) {
    statusEl.textContent = 'Gagal membaca berkas RC: ' + err.message;
    showToast('Error membaca Rekening Koran: ' + err.message, 'error');
  }
}

async function submitRc() {
  if (!STATE.rcArchiveFile) {
    return showToast('Silakan pilih berkas scan/foto Rekening Koran terlebih dahulu.', 'error');
  }
  const btn = document.getElementById('btn-save-rc');
  btn.disabled = true;
  btn.textContent = 'Menyimpan & Mengarsipkan ke Drive...';

  const payload = {
    tahun: document.getElementById('rc-tahun').value,
    bulanIdx: Number(document.getElementById('rc-bulan').value),
    saldoAkhirRc: Number(document.getElementById('rc-saldo-akhir').value || 0),
    catatan: document.getElementById('rc-catatan').value.trim(),
    archiveFile: STATE.rcArchiveFile
  };

  try {
    const res = await callGasApi('saveRc', { sessionUser: STATE.user, payload });
    if (!res.success) return showToast(res.message, 'error');
    showToast(res.message, res.status === 'Sama' ? 'success' : 'error');

    const c = res.comparison;
    document.getElementById('rc-result-card').classList.remove('hidden');
    const badge = document.getElementById('rc-status-badge');
    badge.className = 'badge ' + (res.status === 'Sama' ? 'badge-green' : 'badge-red');
    badge.textContent = res.status;

    document.getElementById('rc-diff-tbody').innerHTML = `
      <tr>
        <td class="font-medium">Sisa Saldo di Bank (${c.bulan} ${c.tahun})</td>
        <td class="num font-semibold">${fmtRp(c.saldoRc)}</td>
        <td class="num">${fmtRp(c.saldoBankBku)}</td>
        <td class="num font-bold ${Math.abs(c.selisih) < 1 ? 'text-emerald-700' : 'text-red-700'}">${fmtRp(c.selisih)}</td>
      </tr>`;
    document.getElementById('rc-drive-link').innerHTML = c.driveUrl
      ? `Arsip Google Drive: <a href="${c.driveUrl}" target="_blank" class="text-blue-800 underline font-semibold">📄 Buka Scan Rekening Koran di Drive</a>`
      : 'Berkas tercatat di spreadsheet (arsip Drive tidak tersedia).';
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '💾 Simpan & Cocokkan Rekening Koran';
  }
}

// ============================================================================
// CETAK BUKTI LAPOR SPJ, GANTI PIN & SALDO AWAL PER SUMBER DANA
// ============================================================================
function printSptjmReceipt() {
  const r = STATE.lastReceipt;
  if (!r) return showToast('Lakukan verifikasi SPTJM terlebih dahulu sebelum mencetak bukti lapor.', 'error');
  const w = window.open('', '_blank', 'width=760,height=680');
  w.document.write(`
    <!DOCTYPE html><html lang="id"><head><meta charset="UTF-8"><title>Bukti Lapor SPJ BOSP</title>
    <style>
      body { font-family: Arial, sans-serif; color: #111; padding: 32px; line-height: 1.5; }
      h2, h3 { margin: 0; text-align: center; }
      .sub { text-align: center; font-size: 12px; color: #444; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 20px; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
      td, th { border: 1px solid #cbd5e1; padding: 8px 10px; }
      th { background: #f1f5f9; text-align: left; }
      .num { text-align: right; }
      .status { display: inline-block; padding: 4px 12px; border-radius: 999px; font-weight: bold; font-size: 13px;
        background: ${r.status === 'Sama' ? '#dcfce7; color: #166534;' : '#fee2e2; color: #991b1b;'} }
      .foot { margin-top: 32px; font-size: 12px; color: #444; display: flex; justify-content: space-between; }
      @media print { button { display: none; } }
    </style></head><body>
      <h2>TANDA TERIMA PELAPORAN SPJ BOSP</h2>
      <h3>CABANG DINAS PENDIDIKAN WILAYAH JEMBER</h3>
      <div class="sub">Nomor Bukti: <strong>${r.nomorBukti}</strong> · Waktu Lapor: ${r.waktu}</div>
      <table>
        <tr><th width="35%">NPSN / Nama Sekolah</th><td>${r.npsn} — <strong>${r.namaSekolah}</strong></td></tr>
        <tr><th>Periode Laporan</th><td>Bulan ${r.bulan} Tahun ${r.tahun}</td></tr>
        <tr><th>Status Verifikasi (BKU vs SPTJM)</th><td><span class="status">${r.status}</span></td></tr>
        <tr><th>Saldo Awal</th><td class="num">${fmtRp(r.saldoAwal)}</td></tr>
        <tr><th>Penerimaan Tahap I / Tahap II</th><td class="num">${fmtRp(r.tahap1)} / ${fmtRp(r.tahap2)}</td></tr>
        <tr><th>Belanja Operasi (BBJ)</th><td class="num">${fmtRp(r.operasi)}</td></tr>
        <tr><th>Belanja Modal (BMA + BML)</th><td class="num">${fmtRp(r.modal)}</td></tr>
        <tr><th>Sisa Kas Tunai / Sisa Bank</th><td class="num">${fmtRp(r.sisaTunai)} / ${fmtRp(r.sisaBank)}</td></tr>
      </table>
      <div class="foot">
        <div>Dokumen ini dicetak otomatis oleh Sistem Penatausahaan BOSP Cabdin Jember.</div>
        <div><button onclick="window.print()" style="padding:8px 16px;background:#1e3a8a;color:#fff;border:none;border-radius:6px;cursor:pointer;">🖨️ Cetak / Simpan PDF</button></div>
      </div>
    </body></html>
  `);
  w.document.close();
}

function openPinModal() {
  document.getElementById('pin-old').value = '';
  document.getElementById('pin-new').value = '';
  document.getElementById('pin-confirm').value = '';
  document.getElementById('modal-pin').classList.remove('hidden');
}

function closePinModal() {
  document.getElementById('modal-pin').classList.add('hidden');
}

async function submitChangePin() {
  const oldPin = document.getElementById('pin-old').value.trim();
  const newPin = document.getElementById('pin-new').value.trim();
  const confirmPin = document.getElementById('pin-confirm').value.trim();
  if (newPin.length < 4) return showToast('PIN baru minimal 4 karakter.', 'error');
  if (newPin !== confirmPin) return showToast('Konfirmasi PIN baru tidak cocok.', 'error');
  const btn = document.getElementById('btn-save-pin');
  btn.disabled = true;
  try {
    const res = await callGasApi('changePin', { sessionUser: STATE.user, oldPin, newPin });
    showToast(res.message, res.success ? 'success' : 'error');
    if (res.success) closePinModal();
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

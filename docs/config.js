/**
 * Konfigurasi Endpoint Backend Google Apps Script (Web App URL)
 *
 * Cara mengisi:
 * 1. Deploy Google Apps Script (Code.gs, SheetSetup.gs, BospService.gs) sebagai Web App
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 2. Salin Web App URL (berakhiran /exec) dan tempel di bawah ini.
 * 3. Anda juga dapat mengubah URL sementara langsung dari layar Login Web App.
 */
window.BOSP_CONFIG = {
  GAS_API_URL: 'https://script.google.com/macros/s/AKfycbxaGc1LZBuPOEWclgRNHdLHtW1oJNkgTTSKB2PnAy4VFZyTNFE/exec'
};

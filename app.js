/**
 * Sistem Absensi Siswa SMA Real-Time — Arsitektur Hybrid
 * Operational DB: Firebase Realtime Database (Partitioned per kelas_id)
 * Administrative Archive: Google Sheets per kelas via Code.gs
 */

const STORAGE_KEYS = {
  FB_CONFIG: "sma_absensi_fb_config_v1",
  LOCAL_DB: "sma_absensi_local_db_v1",
  SESSION: "sma_absensi_session_v1"
};

const BULAN_ID = [
  "JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI",
  "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"
];

// State Global Aplikasi
let db = null;
let isFirebaseConnected = false;
let activeListeners = []; // Menyimpan referensi listener agar bisa di-unsubscribe saat ganti kelas
let currentSession = { role: "parent", kelasId: null };

let appState = {
  config_sekolah: {
    nama_sekolah: "SMA NEGERI 2 SUKATANI",
    alamat: "Jl. Raya Sukatani, Kabupaten Bekasi, Jawa Barat",
    tahun_ajaran: "2026/2027",
    admin_pin: "ADMIN2026",
    kepsek_nama: "Drs. H. Ahmad Hidayat, M.Pd.",
    kepsek_nip: "19680512 199403 1 008",
    logo_url: "https://upload.wikimedia.org/wikipedia/commons/9/9c/Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg"
  },
  daftar_kelas: {},
  siswa_kelas: {},
  absensi_kelas: {}
};

// ============================================================================
// 1. INISIALISASI DATA DEFAULT (TERMASUK X-A S.D. X-L, XI-A..XI-K, XII-A..XII-K)
// ============================================================================
function createSampleStudentsForClass(kelasId) {
  const sampleNames = [
    ["ADINDA PUTRI MAHARANI", "P"],
    ["BAGAS PRATAMA WIJAYA", "L"],
    ["CITRA LESTARI NINGRUM", "P"],
    ["DIMAS SAPUTRA RAMADHAN", "L"],
    ["EKA NURUL HIDAYAH", "P"],
    ["FAJAR NUGRAHA", "L"],
    ["GITA FITRIANI", "P"],
    ["HENDRA GUNAWAN", "L"],
    ["INDAH PERMATASARI", "P"],
    ["JOKO SUSILO", "L"]
  ];

  const cleanCode = String(kelasId).replace(/[^A-Za-z0-9]/g, "") || "KLS";
  const siswaMap = {};

  sampleNames.for

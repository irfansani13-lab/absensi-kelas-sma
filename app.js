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
let activeListeners = [];
let currentSession = { role: "parent", kelasId: null };

let appState = {
  config_sekolah: {
    kop_instansi: "PEMERINTAH PROVINSI JAWA BARAT — DINAS PENDIDIKAN",
    nama_sekolah: "SMA NEGERI 2 SUKATANI",
    alamat: "Jl. Raya Sukatani, Kabupaten Bekasi, Jawa Barat",
    tahun_ajaran: "2026/2027",
    admin_pin: "ADMIN2026",
    kepsek_nama: "Drs. H. Ahmad Hidayat, M.Pd.",
    kepsek_nip: "19680512 199403 1 008",
    logo_url: "https://upload.wikimedia.org/wikipedia/commons/9/9c/Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg",
    logo_provinsi_url: "https://upload.wikimedia.org/wikipedia/commons/9/99/Coat_of_arms_of_West_Java.svg"
  },
  daftar_kelas: {},
  siswa_kelas: {},
  absensi_kelas: {}
};

// ============================================================================
// 1. INISIALISASI DATA DEFAULT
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

  sampleNames.forEach((s, idx) => {
    const nis = `${cleanCode}${String(idx + 1).padStart(3, "0")}`;
    siswaMap[nis] = {
      nis: nis,
      nisn: `009${String(idx + 1).padStart(7, "0")}`,
      nama: s[0],
      jk: s[1]
    };
  });

  return siswaMap;
}

function generateInitial34Classes() {
  const kelasObj = {};
  const siswaObj = {};

  const kelasX = [
    { id: "X-A", nama: "X-A", pin: "1001" },
    { id: "X-B", nama: "X-B", pin: "1002" }
  ];
  for (let i = 3; i <= 12; i++) {
    kelasX.push({ id: `X-${i}`, nama: `X-${i}`, pin: String(1000 + i) });
  }

  const kelasXI = [];
  for (let i = 1; i <= 11; i++) {
    kelasXI.push({ id: `XI-${i}`, nama: `XI-${i}`, pin: String(2000 + i) });
  }

  const kelasXII = [];
  for (let i = 1; i <= 11; i++) {
    kelasXII.push({ id: `XII-${i}`, nama: `XII-${i}`, pin: String(3000 + i) });
  }

  const allClasses = [...kelasX, ...kelasXI, ...kelasXII];
  allClasses.forEach(item => {
    kelasObj[item.id] = {
      nama_kelas: item.nama,
      wali_kelas: `Wali Kelas ${item.nama}, S.Pd.`,
      nip_wali_kelas: "",
      pin_sekretaris: item.pin,
      spreadsheet_id: ""
    };
    siswaObj[item.id] = createSampleStudentsForClass(item.id);
  });

  return { kelasObj, siswaObj };
}

function ensureClassExists(kelasId) {
  if (!kelasId) return;
  if (!appState.daftar_kelas[kelasId]) {
    appState.daftar_kelas[kelasId] = {
      nama_kelas: kelasId,
      wali_kelas: `Wali Kelas ${kelasId}, S.Pd.`,
      nip_wali_kelas: "",
      pin_sekretaris: "1001",
      spreadsheet_id: ""
    };
  }
  if (!appState.siswa_kelas[kelasId] || Object.keys(appState.siswa_kelas[kelasId]).length === 0) {
    appState.siswa_kelas[kelasId] = createSampleStudentsForClass(kelasId);
  }
}

function loadLocalFallbackData() {
  const saved = localStorage.getItem(STORAGE_KEYS.LOCAL_DB);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      appState = {
        config_sekolah: { ...appState.config_sekolah, ...(parsed.config_sekolah || {}) },
        daftar_kelas: parsed.daftar_kelas || {},
        siswa_kelas: parsed.siswa_kelas || {},
        absensi_kelas: parsed.absensi_kelas || {}
      };
    } catch (e) {
      console.warn("Gagal membaca local DB, membuat ulang seed data.", e);
      const seed = generateInitial34Classes();
      appState.daftar_kelas = seed.kelasObj;
      appState.siswa_kelas = seed.siswaObj;
      saveLocalFallbackData();
    }
  } else {
    const seed = generateInitial34Classes();
    appState.daftar_kelas = seed.kelasObj;
    appState.siswa_kelas = seed.siswaObj;
    saveLocalFallbackData();
  }

  if (!appState.daftar_kelas["X-A"]) {
    appState.daftar_kelas["X-A"] = {
      nama_kelas: "X-A",
      wali_kelas: "Wali Kelas X-A, S.Pd.",
      nip_wali_kelas: "",
      pin_sekretaris: "1001",
      spreadsheet_id: ""
    };
  }
  if (!appState.siswa_kelas["X-A"] || Object.keys(appState.siswa_kelas["X-A"]).length === 0) {
    appState.siswa_kelas["X-A"] = createSampleStudentsForClass("X-A");
  }
}

function saveLocalFallbackData() {
  localStorage.setItem(STORAGE_KEYS.LOCAL_DB, JSON.stringify(appState));
}

// ============================================================================
// 2. KONEKSI FIREBASE REALTIME DATABASE & MANAJEMEN LISTENER
// ============================================================================
function initFirebaseConnection() {
  const rawCfg = localStorage.getItem(STORAGE_KEYS.FB_CONFIG);
  if (!rawCfg) {
    updateConnectionBadge(false);
    return;
  }

  try {
    const cfg = JSON.parse(rawCfg);
    if (!cfg.apiKey || !cfg.databaseURL) {
      updateConnectionBadge(false);
      return;
    }

    if (!firebase.apps.length) {
      firebase.initializeApp(cfg);
    }
    db = firebase.database();
    isFirebaseConnected = true;
    updateConnectionBadge(true);

    db.ref("config_sekolah").on("value", snap => {
      if (snap.exists()) {
        appState.config_sekolah = { ...appState.config_sekolah, ...snap.val() };
        applySchoolBranding();
      }
    });

    db.ref("daftar_kelas").on("value", snap => {
      appState.daftar_kelas = snap.exists() ? (snap.val() || {}) : {};
      populateAllClassDropdowns();
      if (currentSession.role === "parent") {
        onParentSelectClass();
      } else if (currentSession.role === "admin") {
        refreshDashboard();
        if (!document.getElementById("view-setting").classList.contains("hidden")) {
          renderAdminSettings();
        }
        if (!document.getElementById("view-rekap").classList.contains("hidden")) {
          renderMonthlyRecap();
        }
      }
    });
  } catch (err) {
    console.error("Firebase init error:", err);
    isFirebaseConnected = false;
    updateConnectionBadge(false);
  }
}

function updateConnectionBadge(connected) {
  const badge = document.getElementById("connection-badge");
  if (!badge) return;
  if (connected) {
    badge.className = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/20 text-emerald-200";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span> Firebase Live`;
  } else {
    badge.className = "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/20 text-amber-200";
    badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400"></span> Mode Demo Lokal`;
  }
}

function clearActiveClassListeners() {
  activeListeners.forEach(({ ref, eventType, callback }) => {
    ref.off(eventType, callback);
  });
  activeListeners = [];
}

function subscribeToClassDate(kelasId, dateStr, onUpdateCallback) {
  clearActiveClassListeners();
  if (!kelasId || !dateStr) return;

  if (!isFirebaseConnected || !db) {
    ensureClassExists(kelasId);
    onUpdateCallback();
    return;
  }

  const monthKey = dateStr.slice(0, 7);

  const siswaRef = db.ref(`siswa_kelas/${kelasId}`);
  const siswaCb = siswaRef.on("value", snap => {
    const val = snap.val();
    if (val && Object.keys(val).length > 0) {
      appState.siswa_kelas[kelasId] = val;
    } else if (!appState.siswa_kelas[kelasId]) {
      appState.siswa_kelas[kelasId] = {};
    }
    onUpdateCallback();
  });

  const absensiRef = db.ref(`absensi_kelas/${kelasId}/${monthKey}/${dateStr}`);
  const absensiCb = absensiRef.on("value", snap => {
    if (!appState.absensi_kelas[kelasId]) appState.absensi_kelas[kelasId] = {};
    if (!appState.absensi_kelas[kelasId][monthKey]) appState.absensi_kelas[kelasId][monthKey] = {};
    appState.absensi_kelas[kelasId][monthKey][dateStr] = snap.val() || {};
    onUpdateCallback();
  });

  activeListeners.push(
    { ref: siswaRef, eventType: "value", callback: siswaCb },
    { ref: absensiRef, eventType: "value", callback: absensiCb }
  );
}

// ============================================================================
// 3. MANAJEMEN SESI & ISOLASI ROLE
// ============================================================================
function restoreSession() {
  const savedSession = sessionStorage.getItem(STORAGE_KEYS.SESSION);
  if (savedSession) {
    try {
      currentSession = JSON.parse(savedSession);
    } catch (e) {
      currentSession = { role: "parent", kelasId: null };
    }
  } else {
    currentSession = { role: "parent", kelasId: null };
  }
  applyRoleUI();
}

function openLoginModal() {
  document.getElementById("login-modal").classList.remove("hidden");
  toggleLoginRoleFields();
}

function closeLoginModal() {
  document.getElementById("login-modal").classList.add("hidden");
  document.getElementById("login-pin").value = "";
}

function toggleLoginRoleFields() {
  const role = document.getElementById("login-role").value;
  const classWrapper = document.getElementById("login-class-wrapper");
  classWrapper.style.display = role === "sekretaris" ? "block" : "none";
}

function handleLoginSubmit(e) {
  e.preventDefault();
  const role = document.getElementById("login-role").value;
  const pin = document.getElementById("login-pin").value.trim();

  if (role === "admin") {
    if (pin !== appState.config_sekolah.admin_pin) {
      showToast("PIN Admin salah!");
      return;
    }
    currentSession = { role: "admin", kelasId: null };
  } else {
    const kelasId = document.getElementById("login-class-select").value;
    const kelasData = appState.daftar_kelas[kelasId];
    if (!kelasData || pin !== String(kelasData.pin_sekretaris)) {
      showToast("PIN Sekretaris untuk kelas tersebut tidak cocok!");
      return;
    }
    currentSession = { role: "sekretaris", kelasId: kelasId };
  }

  sessionStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(currentSession));
  closeLoginModal();
  applyRoleUI();
  showToast(`Login berhasil sebagai ${currentSession.role.toUpperCase()}`);
}

function logoutSession() {
  clearActiveClassListeners();
  currentSession = { role: "parent", kelasId: null };
  sessionStorage.removeItem(STORAGE_KEYS.SESSION);
  applyRoleUI();
  showToast("Sesi berakhir. Kembali ke gerbang Orang Tua.");
}

function applyRoleUI() {
  const viewParent = document.getElementById("view-parent");
  const roleNavbar = document.getElementById("role-navbar");
  const btnLogin = document.getElementById("btn-open-login");
  const btnLogout = document.getElementById("btn-logout");
  const sessionBadge = document.getElementById("session-badge");
  const adminTabs = document.querySelectorAll(".admin-only");

  if (currentSession.role === "parent") {
    viewParent.classList.remove("hidden");
    roleNavbar.classList.add("hidden");
    btnLogin.classList.remove("hidden");
    btnLogout.classList.add("hidden");
    sessionBadge.textContent = "Akses Publik: Orang Tua / Wali Murid";
    hideAllRoleViews();
    onParentSelectClass();
    return;
  }

  viewParent.classList.add("hidden");
  roleNavbar.classList.remove("hidden");
  btnLogin.classList.add("hidden");
  btnLogout.classList.remove("hidden");

  if (currentSession.role === "sekretaris") {
    const kelasNama = appState.daftar_kelas[currentSession.kelasId]?.nama_kelas || currentSession.kelasId;
    sessionBadge.textContent = `Sekretaris Kelas ${kelasNama}`;
    adminTabs.forEach(el => el.classList.add("hidden"));
    lockDropdownToAssignedClass(currentSession.kelasId);
  } else {
    sessionBadge.textContent = "Admin Sekolah / Kesiswaan";
    adminTabs.forEach(el => el.classList.remove("hidden"));
    unlockAllClassDropdowns();
  }

  switchTab("dashboard");
}

function hideAllRoleViews() {
  ["dashboard", "input", "rekap", "siswa", "setting"].forEach(id => {
    document.getElementById(`view-${id}`).classList.add("hidden");
  });
}

function switchTab(tabName) {
  if (currentSession.role === "sekretaris" && (tabName === "siswa" || tabName === "setting")) {
    return;
  }

  hideAllRoleViews();
  document.getElementById(`view-${tabName}`).classList.remove("hidden");

  document.querySelectorAll(".nav-tab").forEach(btn => {
    if (btn.dataset.tab === tabName) {
      btn.classList.add("tab-active");
      btn.classList.remove("text-blue-200");
    } else {
      btn.classList.remove("tab-active");
      btn.classList.add("text-blue-200");
    }
  });

  if (tabName === "dashboard") refreshDashboard();
  if (tabName === "input") loadInputAttendanceForm();
  if (tabName === "rekap") renderMonthlyRecap();
  if (tabName === "siswa") renderStudentManagement();
  if (tabName === "setting") renderAdminSettings();
}

function lockDropdownToAssignedClass(kelasId) {
  ["input-class-select", "rekap-class-select"].forEach(elId => {
    const sel = document.getElementById(elId);
    sel.value = kelasId;
    sel.disabled = true;
  });
}

function unlockAllClassDropdowns() {
  ["input-class-select", "rekap-class-select"].forEach(elId => {
    document.getElementById(elId).disabled = false;
  });
}

// ============================================================================
// 4. PORTAL ORANG TUA
// ============================================================================
function onParentSelectClass() {
  const kelasId = document.getElementById("parent-class-select").value;
  const dateStr = document.getElementById("parent-date-select").value;
  if (!kelasId || !dateStr) return;

  subscribeToClassDate(kelasId, dateStr, () => {
    renderParentTable();
  });
}

function renderParentTable() {
  const kelasId = document.getElementById("parent-class-select").value;
  const dateStr = document.getElementById("parent-date-select").value;
  const monthKey = dateStr.slice(0, 7);
  const keyword = document.getElementById("parent-search").value.toLowerCase().trim();
  const statusFilter = document.getElementById("parent-status-filter").value;

  const siswaMap = appState.siswa_kelas[kelasId] || {};
  const absenMap = appState.absensi_kelas?.[kelasId]?.[monthKey]?.[dateStr] || {};
  const siswaList = Object.values(siswaMap).sort((a, b) => (a.nama || "").localeCompare(b.nama || ""));

  let countH = 0, countS = 0, countI = 0, countA = 0;
  siswaList.forEach(s => {
    const st = absenMap[s.nis]?.status;
    if (st === "H") countH++;
    else if (st === "S") countS++;
    else if (st === "I") countI++;
    else if (st === "A") countA++;
  });

  document.getElementById("p-stat-total").textContent = siswaList.length;
  document.getElementById("p-stat-h").textContent = countH;
  document.getElementById("p-stat-s").textContent = countS;
  document.getElementById("p-stat-i").textContent = countI;
  document.getElementById("p-stat-a").textContent = countA;

  const tbody = document.getElementById("parent-table-body");
  tbody.innerHTML = "";

  const filtered = siswaList.filter(s => {
    const rec = absenMap[s.nis];
    const st = rec?.status || "BELUM";
    const namaStr = (s.nama || "").toLowerCase();
    const nisStr = String(s.nis || "");
    const matchText = namaStr.includes(keyword) || nisStr.includes(keyword);
    const matchStatus = statusFilter === "ALL" || st === statusFilter;
    return matchText && matchStatus;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-8 text-center text-slate-400">Tidak ada data siswa yang sesuai filter.</td></tr>`;
  } else {
    filtered.forEach((s, index) => {
      const rec = absenMap[s.nis];
      const badge = getStatusBadgeHTML(rec?.status);
      const ket = rec
        ? `${rec.keterangan || "-"} ${rec.waktu_input ? `(${rec.waktu_input})` : ""}`
        : "Menunggu input sekretaris kelas";
      tbody.innerHTML += `
        <tr class="hover:bg-slate-50">
          <td class="px-4 py-3 text-slate-500">${index + 1}</td>
          <td class="px-4 py-3 font-mono text-xs text-slate-600">${s.nis}</td>
          <td class="px-4 py-3 font-semibold text-slate-800">${s.nama}</td>
          <td class="px-4 py-3 text-center">${badge}</td>
          <td class="px-4 py-3 text-xs text-slate-500">${ket}</td>
        </tr>
      `;
    });
  }

  const kelasInfo = appState.daftar_kelas[kelasId];
  const nipTxt = kelasInfo?.nip_wali_kelas ? ` (NIP. ${kelasInfo.nip_wali_kelas})` : "";
  document.getElementById("parent-wali-info").textContent = kelasInfo
    ? `Wali Kelas ${kelasInfo.nama_kelas}: ${kelasInfo.wali_kelas}${nipTxt}`
    : "";
}

function getStatusBadgeHTML(status) {
  switch (status) {
    case "H": return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">Hadir (H)</span>`;
    case "S": return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800">Sakit (S)</span>`;
    case "I": return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-sky-100 text-sky-800">Izin (I)</span>`;
    case "A": return `<span class="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800">Alpha (A)</span>`;
    default: return `<span class="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-500">Belum Diabsen</span>`;
  }
}

// ============================================================================
// 5. DASHBOARD OPERASIONAL
// ============================================================================
function refreshDashboard() {
  const dateStr = document.getElementById("dash-date").value;
  const monthKey = dateStr.slice(0, 7);
  const classIds = currentSession.role === "sekretaris"
    ? [currentSession.kelasId]
    : Object.keys(appState.daftar_kelas);

  if (isFirebaseConnected && db) {
    classIds.forEach(kId => {
      db.ref(`siswa_kelas/${kId}`).once("value", s => {
        if (s.exists()) appState.siswa_kelas[kId] = s.val();
        renderDashboardCards(classIds, dateStr, monthKey);
      });
      db.ref(`absensi_kelas/${kId}/${monthKey}/${dateStr}`).once("value", s => {
        if (!appState.absensi_kelas[kId]) appState.absensi_kelas[kId] = {};
        if (!appState.absensi_kelas[kId][monthKey]) appState.absensi_kelas[kId][monthKey] = {};
        appState.absensi_kelas[kId][monthKey][dateStr] = s.val() || {};
        renderDashboardCards(classIds, dateStr, monthKey);
      });
    });
  }

  renderDashboardCards(classIds, dateStr, monthKey);
}

function renderDashboardCards(classIds, dateStr, monthKey) {
  let totSiswa = 0, totH = 0, totS = 0, totI = 0, totA = 0;
  const grid = document.getElementById("dash-classes-grid");
  grid.innerHTML = "";

  classIds.forEach(kId => {
    const kInfo = appState.daftar_kelas[kId];
    if (!kInfo) return;
    const siswaList = Object.values(appState.siswa_kelas[kId] || {});
    const absenMap = appState.absensi_kelas?.[kId]?.[monthKey]?.[dateStr] || {};

    let h = 0, s = 0, i = 0, a = 0;
    siswaList.forEach(st => {
      const code = absenMap[st.nis]?.status;
      if (code === "H") h++;
      else if (code === "S") s++;
      else if (code === "I") i++;
      else if (code === "A") a++;
    });

    totSiswa += siswaList.length;
    totH += h; totS += s; totI += i; totA += a;

    const sudahInput = Object.keys(absenMap).length > 0;
    grid.innerHTML += `
      <div onclick="jumpToClassInput('${kId}')" class="cursor-pointer border ${sudahInput ? "border-emerald-200 bg-emerald-50/30" : "border-slate-200 bg-white"} hover:border-blue-500 rounded-xl p-3.5 transition">
        <div class="flex items-center justify-between mb-1">
          <span class="font-bold text-sm text-slate-900">Kelas ${kInfo.nama_kelas}</span>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${sudahInput ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"}">
            ${sudahInput ? "Sudah Input" : "Belum Input"}
          </span>
        </div>
        <p class="text-[11px] text-slate-500 truncate mb-2">${kInfo.wali_kelas}</p>
        <div class="flex justify-between text-xs font-semibold pt-2 border-t border-slate-100">
          <span class="text-emerald-700">H:${h}</span>
          <span class="text-amber-700">S:${s}</span>
          <span class="text-sky-700">I:${i}</span>
          <span class="text-rose-700">A:${a}</span>
        </div>
      </div>
    `;
  });

  document.getElementById("d-stat-total").textContent = totSiswa;
  document.getElementById("d-stat-h").textContent = totH;
  document.getElementById("d-stat-s").textContent = totS;
  document.getElementById("d-stat-i").textContent = totI;
  document.getElementById("d-stat-a").textContent = totA;
}

function jumpToClassInput(kelasId) {
  document.getElementById("input-class-select").value = kelasId;
  document.getElementById("input-date-select").value = document.getElementById("dash-date").value;
  switchTab("input");
}

// ============================================================================
// 6. INPUT ABSENSI HARIAN
// ============================================================================
function loadInputAttendanceForm() {
  const kelasId = currentSession.role === "sekretaris"
    ? currentSession.kelasId
    : document.getElementById("input-class-select").value;
  const dateStr = document.getElementById("input-date-select").value;

  subscribeToClassDate(kelasId, dateStr, () => {
    renderInputAttendanceRows(kelasId, dateStr);
  });
}

function renderInputAttendanceRows(kelasId, dateStr) {
  const monthKey = dateStr.slice(0, 7);
  const siswaList = Object.values(appState.siswa_kelas[kelasId] || {}).sort((a, b) => (a.nama || "").localeCompare(b.nama || ""));
  const absenMap = appState.absensi_kelas?.[kelasId]?.[monthKey]?.[dateStr] || {};

  const tbody = document.getElementById("input-table-body");
  tbody.innerHTML = "";

  if (siswaList.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="px-4 py-8 text-center text-slate-400">Belum ada data siswa pada kelas ini.</td></tr>`;
    return;
  }

  siswaList.forEach((s, idx) => {
    const existing = absenMap[s.nis] || { status: "H", keterangan: "" };
    tbody.innerHTML += `
      <tr data-nis="${s.nis}" class="hover:bg-slate-50">
        <td class="px-3 py-2.5 text-slate-500">${idx + 1}</td>
        <td class="px-3 py-2.5 font-mono text-xs">${s.nis}</td>
        <td class="px-3 py-2.5 font-semibold text-slate-800">${s.nama}</td>
        <td class="px-3 py-2.5">
          <div class="flex items-center justify-center gap-1.5">
            ${["H", "S", "I", "A"].map(code => `
              <label class="cursor-pointer">
                <input type="radio" name="st_${s.nis}" value="${code}" ${existing.status === code ? "checked" : ""} class="peer sr-only" />
                <span class="inline-block w-9 py-1 text-center text-xs font-bold rounded-md border border-slate-300 peer-checked:text-white ${getRadioColorClass(code)}">
                  ${code}
                </span>
              </label>
            `).join("")}
          </div>
        </td>
        <td class="px-3 py-2.5">
          <input type="text" id="ket_${s.nis}" value="${existing.keterangan || ""}" placeholder="Catatan opsional..." class="w-full border border-slate-200 rounded-md px-2.5 py-1 text-xs" />
        </td>
      </tr>
    `;
  });
}

function getRadioColorClass(code) {
  if (code === "H") return "peer-checked:bg-emerald-600 peer-checked:border-emerald-600";
  if (code === "S") return "peer-checked:bg-amber-500 peer-checked:border-amber-500";
  if (code === "I") return "peer-checked:bg-sky-600 peer-checked:border-sky-600";
  return "peer-checked:bg-rose-600 peer-checked:border-rose-600";
}

function markAllPresent() {
  document.querySelectorAll('#input-table-body input[type="radio"][value="H"]').forEach(radio => {
    radio.checked = true;
  });
  showToast("Semua siswa ditandai Hadir (H). Klik Simpan untuk mengirim.");
}

async function saveAttendanceBatch() {
  const kelasId = currentSession.role === "sekretaris"
    ? currentSession.kelasId
    : document.getElementById("input-class-select").value;
  const dateStr = document.getElementById("input-date-select").value;

  if (!kelasId || !dateStr || dateStr.length < 10) {
    showToast("Pilih kelas dan tanggal absensi terlebih dahulu.");
    return;
  }

  const monthKey = dateStr.slice(0, 7);
  const nowTime = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }) || "07:00";

  const payload = {};
  document.querySelectorAll("#input-table-body tr[data-nis]").forEach(row => {
    const nis = String(row.dataset.nis || "").replace(/[.#$\[\]/]/g, "");
    if (!nis) return;

    const checked = row.querySelector(`input[name="st_${row.dataset.nis}"]:checked`);
    const statusVal = checked ? checked.value : "H";
    const ketInput = document.getElementById(`ket_${row.dataset.nis}`);
    const ketVal = ketInput ? ketInput.value.trim() : "";

    payload[nis] = {
      status: ["H", "S", "I", "A"].includes(statusVal) ? statusVal : "H",
      keterangan: ketVal,
      waktu_input: nowTime,
      diinput_oleh: currentSession.role || "petugas"
    };
  });

  if (Object.keys(payload).length === 0) {
    showToast("Tidak ada baris siswa yang dapat disimpan.");
    return;
  }

  if (!appState.absensi_kelas[kelasId]) appState.absensi_kelas[kelasId] = {};
  if (!appState.absensi_kelas[kelasId][monthKey]) appState.absensi_kelas[kelasId][monthKey] = {};
  appState.absensi_kelas[kelasId][monthKey][dateStr] = payload;

  if (isFirebaseConnected && db) {
    try {
      await db.ref(`absensi_kelas/${kelasId}/${monthKey}/${dateStr}`).set(payload);
      document.getElementById("input-last-saved").textContent = `Tersimpan real-time ke Firebase pukul ${nowTime}`;
      showToast("Absensi berhasil disimpan ke Firebase!");
    } catch (err) {
      console.error("Detail error simpan absensi:", err);
      saveLocalFallbackData();
      showToast("Gagal simpan ke Firebase: " + err.message);
    }
  } else {
    saveLocalFallbackData();
    document.getElementById("input-last-saved").textContent = `Tersimpan lokal pukul ${nowTime}`;
    showToast("Absensi tersimpan (Mode Demo Lokal).");
  }
}

// ============================================================================
// 7. REKAP MATRIKS BULANAN, EKSPOR CSV & PRINT PDF RESMI
// ============================================================================
async function renderMonthlyRecap() {
  const kelasId = currentSession.role === "sekretaris"
    ? currentSession.kelasId
    : document.getElementById("rekap-class-select").value;
  const monthKey = document.getElementById("rekap-month-select").value;
  if (!kelasId || !monthKey) return;

  if (isFirebaseConnected && db) {
    const [siswaSnap, absenSnap] = await Promise.all([
      db.ref(`siswa_kelas/${kelasId}`).once("value"),
      db.ref(`absensi_kelas/${kelasId}/${monthKey}`).once("value")
    ]);
    if (siswaSnap.exists()) {
      appState.siswa_kelas[kelasId] = siswaSnap.val();
    } else {
      ensureClassExists(kelasId);
    }
    if (!appState.absensi_kelas[kelasId]) appState.absensi_kelas[kelasId] = {};
    appState.absensi_kelas[kelasId][monthKey] = absenSnap.val() || {};
  } else {
    ensureClassExists(kelasId);
  }

  const kInfo = appState.daftar_kelas[kelasId] || {};
  const waliNama = kInfo.wali_kelas || "-";
  const waliNip = kInfo.nip_wali_kelas ? `NIP. ${kInfo.nip_wali_kelas}` : "NIP. Belum diatur";
  const summaryEl = document.getElementById("rekap-wali-summary");
  if (summaryEl) {
    summaryEl.innerHTML = `
      <div><span class="font-semibold text-slate-800">Wali Kelas:</span> ${waliNama}</div>
      <div><span class="font-semibold text-slate-800">NIP Wali Kelas:</span> <span class="font-mono">${waliNip}</span></div>
    `;
  }

  const matrix = buildMonthlyMatrixData(kelasId, monthKey);
  const table = document.getElementById("rekap-preview-table");

  let headerDays = "";
  for (let d = 1; d <= 31; d++) {
    headerDays += `<th class="border border-slate-300 px-1 py-1 text-center w-6 bg-slate-100">${d}</th>`;
  }

  let html = `
    <thead>
      <tr class="bg-slate-200 text-slate-800 font-bold">
        <th rowspan="2" class="border border-slate-300 px-2 py-1.5 text-center">NO</th>
        <th rowspan="2" class="border border-slate-300 px-2 py-1.5 text-center">NIS</th>
        <th rowspan="2" class="border border-slate-300 px-3 py-1.5 text-left min-w-[180px]">N A M A</th>
        <th colspan="31" class="border border-slate-300 py-1 text-center">TANGGAL</th>
        <th colspan="3" class="border border-slate-300 py-1 text-center">JUMLAH</th>
      </tr>
      <tr>
        ${headerDays}
        <th class="border border-slate-300 px-1.5 py-1 text-center bg-amber-50">S</th>
        <th class="border border-slate-300 px-1.5 py-1 text-center bg-sky-50">I</th>
        <th class="border border-slate-300 px-1.5 py-1 text-center bg-rose-50">A</th>
      </tr>
    </thead>
    <tbody>
  `;

  matrix.rows.forEach((r, idx) => {
    const dayCells = r.days.map(val => {
      let color = "";
      if (val === "S") color = "bg-amber-100 text-amber-900 font-bold";
      else if (val === "I") color = "bg-sky-100 text-sky-900 font-bold";
      else if (val === "A") color = "bg-rose-100 text-rose-900 font-bold";
      else if (val === "•") color = "text-emerald-700 font-bold";
      return `<td class="border border-slate-300 text-center py-1 ${color}">${val}</td>`;
    }).join("");

    html += `
      <tr class="hover:bg-slate-50">
        <td class="border border-slate-300 text-center py-1">${idx + 1}</td>
        <td class="border border-slate-300 text-center py-1 font-mono">${r.nis}</td>
        <td class="border border-slate-300 px-2 py-1 font-medium whitespace-nowrap">${r.nama}</td>
        ${dayCells}
        <td class="border border-slate-300 text-center font-bold bg-amber-50/50">${r.totalS}</td>
        <td class="border border-slate-300 text-center font-bold bg-sky-50/50">${r.totalI}</td>
        <td class="border border-slate-300 text-center font-bold bg-rose-50/50">${r.totalA}</td>
      </tr>
    `;
  });

  html += `</tbody>`;
  table.innerHTML = html;
}

function buildMonthlyMatrixData(kelasId, monthKey) {
  const siswaList = Object.values(appState.siswa_kelas[kelasId] || {}).sort((a, b) => (a.nama || "").localeCompare(b.nama || ""));
  const monthAbsen = appState.absensi_kelas?.[kelasId]?.[monthKey] || {};

  const rows = siswaList.map(s => {
    const days = [];
    let totalS = 0, totalI = 0, totalA = 0;

    for (let d = 1; d <= 31; d++) {
      const dateStr = `${monthKey}-${String(d).padStart(2, "0")}`;
      const st = monthAbsen?.[dateStr]?.[s.nis]?.status || "";
      if (st === "S") { days.push("S"); totalS++; }
      else if (st === "I") { days.push("I"); totalI++; }
      else if (st === "A") { days.push("A"); totalA++; }
      else if (st === "H") { days.push("•"); }
      else { days.push(""); }
    }

    return { nis: s.nis, nama: s.nama, days, totalS, totalI, totalA };
  });

  return { rows };
}

function exportMonthlyCSV() {
  const kelasId = currentSession.role === "sekretaris"
    ? currentSession.kelasId
    : document.getElementById("rekap-class-select").value;
  const monthKey = document.getElementById("rekap-month-select").value;
  const kInfo = appState.daftar_kelas[kelasId] || {};
  const kelasNama = kInfo.nama_kelas || kelasId;
  const waliNama = kInfo.wali_kelas || "-";
  const waliNip = kInfo.nip_wali_kelas || "-";
  const matrix = buildMonthlyMatrixData(kelasId, monthKey);

  const headers = ["NO", "NIS", "NAMA", ...Array.from({ length: 31 }, (_, i) => String(i + 1)), "S", "I", "A"];
  const csvLines = [
    `"DAFTAR HADIR PESERTA DIDIK - KELAS ${kelasNama} - PERIODE ${monthKey}"`,
    `"WALI KELAS : ${waliNama} (NIP. ${waliNip})"`,
    headers.join(",")
  ];

  matrix.rows.forEach((r, idx) => {
    const line = [idx + 1, `"${r.nis}"`, `"${r.nama}"`, ...r.days, r.totalS, r.totalI, r.totalA];
    csvLines.push(line.join(","));
  });

  const blob = new Blob(["\uFEFF" + csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Rekap_Absensi_${kelasNama}_${monthKey}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function printOfficialRecap() {
  const kelasId = currentSession.role === "sekretaris"
    ? currentSession.kelasId
    : document.getElementById("rekap-class-select").value;
  const monthKey = document.getElementById("rekap-month-select").value;
  if (!kelasId || !monthKey) return;

  if (isFirebaseConnected && db) {
    try {
      const [siswaSnap, absenSnap] = await Promise.all([
        db.ref(`siswa_kelas/${kelasId}`).once("value"),
        db.ref(`absensi_kelas/${kelasId}/${monthKey}`).once("value")
      ]);
      if (siswaSnap.exists()) {
        appState.siswa_kelas[kelasId] = siswaSnap.val();
      }
      if (!appState.absensi_kelas[kelasId]) appState.absensi_kelas[kelasId] = {};
      appState.absensi_kelas[kelasId][monthKey] = absenSnap.val() || {};
    } catch (err) {
      console.error("Gagal menyegarkan data rekap sebelum cetak:", err);
    }
  }

  const [yearStr, monthStr] = monthKey.split("-");
  const bulanNama = `${BULAN_ID[parseInt(monthStr, 10) - 1]} ${yearStr}`;

  const cfg = appState.config_sekolah;
  const kInfo = appState.daftar_kelas[kelasId] || { nama_kelas: kelasId, wali_kelas: "-", nip_wali_kelas: "" };

  document.getElementById("print-logo-provinsi").src = cfg.logo_provinsi_url || "";
  document.getElementById("print-logo-sekolah").src = cfg.logo_url || "";
  document.getElementById("print-kop-instansi").textContent = cfg.kop_instansi || "PEMERINTAH PROVINSI — DINAS PENDIDIKAN";
  document.getElementById("print-school-name").textContent = cfg.nama_sekolah;
  document.getElementById("print-school-address").textContent = cfg.alamat;
  document.getElementById("print-academic-year").textContent = `TAHUN PELAJARAN ${cfg.tahun_ajaran}`;
  document.getElementById("print-class-label").textContent = `KELAS : ${kInfo.nama_kelas}`;
  document.getElementById("print-month-label").textContent = `BULAN : ${bulanNama}`;
  document.getElementById("print-kepsek-name").textContent = cfg.kepsek_nama;
  document.getElementById("print-kepsek-nip").textContent = `NIP. ${cfg.kepsek_nip}`;
  document.getElementById("print-wali-class").textContent = kInfo.nama_kelas;
  document.getElementById("print-wali-name").textContent = kInfo.wali_kelas;
  document.getElementById("print-wali-nip").textContent = kInfo.nip_wali_kelas
    ? `NIP. ${kInfo.nip_wali_kelas}`
    : "NIP. ........................................";
  document.getElementById("print-sign-date").textContent = `Bekasi, Akhir ${bulanNama}`;

  const matrix = buildMonthlyMatrixData(kelasId, monthKey);
  let headerDays = "";
  for (let d = 1; d <= 31; d++) headerDays += `<th>${d}</th>`;

  let tableHTML = `
    <thead>
      <tr>
        <th rowspan="2" style="width:24px;">NO</th>
        <th rowspan="2" style="width:62px;">NIS</th>
        <th rowspan="2">N A M A</th>
        <th colspan="31">TANGGAL</th>
        <th colspan="3">JUMLAH</th>
      </tr>
      <tr>
        ${headerDays}
        <th style="width:20px;">S</th>
        <th style="width:20px;">I</th>
        <th style="width:20px;">A</th>
      </tr>
    </thead>
    <tbody>
  `;

  matrix.rows.forEach((r, idx) => {
    const cells = r.days.map(v => {
      if (v === "•") {
        return `<td><span style="font-family: Arial, Helvetica, sans-serif; font-weight: bold; font-size: 11pt; line-height: 1;">•</span></td>`;
      }
      return `<td>${v}</td>`;
    }).join("");

    tableHTML += `
      <tr>
        <td>${idx + 1}</td>
        <td>${r.nis}</td>
        <td class="text-left-print">${r.nama}</td>
        ${cells}
        <td><b>${r.totalS}</b></td>
        <td><b>${r.totalI}</b></td>
        <td><b>${r.totalA}</b></td>
      </tr>
    `;
  });

  tableHTML += `</tbody>`;
  document.getElementById("print-recap-table").innerHTML = tableHTML;
  window.print();
}

// ============================================================================
// 8. MANAJEMEN SISWA & PENGATURAN ADMIN (KELAS, LOGO, FIREBASE)
// ============================================================================
async function renderStudentManagement() {
  const kelasId = document.getElementById("siswa-class-select").value;
  if (!kelasId) return;

  if (isFirebaseConnected && db) {
    try {
      const snap = await db.ref(`siswa_kelas/${kelasId}`).once("value");
      appState.siswa_kelas[kelasId] = snap.val() || {};
    } catch (err) {
      console.error("Gagal memuat siswa dari Firebase:", err);
      showToast("Gagal membaca data siswa: " + err.message);
    }
  } else {
    ensureClassExists(kelasId);
    saveLocalFallbackData();
  }

  const list = Object.values(appState.siswa_kelas[kelasId] || {})
    .filter(s => s && s.nama)
    .sort((a, b) => String(a.nama).localeCompare(String(b.nama)));

  const tbody = document.getElementById("siswa-table-body");
  tbody.innerHTML = "";

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="px-4 py-6 text-center text-slate-400">Belum ada data siswa di kelas ini.</td></tr>`;
    return;
  }

  list.forEach((s, idx) => {
    tbody.innerHTML += `
      <tr class="hover:bg-slate-50">
        <td class="px-4 py-2.5 text-slate-500">${idx + 1}</td>
        <td class="px-4 py-2.5 font-mono text-xs">${s.nis}</td>
        <td class="px-4 py-2.5 font-mono text-xs">${s.nisn || "-"}</td>
        <td class="px-4 py-2.5 font-semibold">${s.nama}</td>
        <td class="px-4 py-2.5 text-center">${s.jk || "L"}</td>
        <td class="px-4 py-2.5 text-center">
          <button type="button" onclick="deleteStudent('${kelasId}', '${s.nis}')" class="text-rose-600 hover:underline text-xs font-semibold">Hapus</button>
        </td>
      </tr>
    `;
  });
}

async function addSingleStudent(e) {
  e.preventDefault();
  const kelasId = document.getElementById("siswa-class-select").value;
  const rawNis = document.getElementById("new-siswa-nis").value.trim();
  const nis = rawNis.replace(/[.#$\[\]/]/g, "");
  const nisn = document.getElementById("new-siswa-nisn").value.trim();
  const nama = document.getElementById("new-siswa-nama").value.trim().toUpperCase();
  const jk = document.getElementById("new-siswa-jk").value;

  if (!kelasId || !nis || !nama) {
    showToast("NIS dan Nama wajib diisi dengan benar.");
    return;
  }

  const studentData = { nis, nisn, nama, jk };
  if (!appState.siswa_kelas[kelasId]) appState.siswa_kelas[kelasId] = {};
  appState.siswa_kelas[kelasId][nis] = studentData;

  if (isFirebaseConnected && db) {
    try {
      await db.ref(`siswa_kelas/${kelasId}/${nis}`).set(studentData);
      e.target.reset();
      await renderStudentManagement();
      showToast(`Siswa ${nama} berhasil disimpan ke Firebase.`);
    } catch (err) {
      console.error("Error simpan siswa ke Firebase:", err);
      showToast("Gagal simpan ke Firebase (cek Rules): " + err.message);
    }
  } else {
    saveLocalFallbackData();
    e.target.reset();
    await renderStudentManagement();
    showToast(`Siswa ${nama} berhasil ditambahkan (Mode Demo Lokal).`);
  }
}

async function importBulkStudents() {
  const kelasId = document.getElementById("siswa-class-select").value;
  const raw = document.getElementById("bulk-siswa-csv").value.trim();
  if (!raw) return;

  if (!appState.siswa_kelas[kelasId]) appState.siswa_kelas[kelasId] = {};
  const lines = raw.split(/\r?\n/);
  let count = 0;

  lines.forEach(line => {
    const cols = line.split(",").map(c => c.trim());
    if (cols.length >= 3 && cols[0] && cols[2]) {
      const nis = cols[0].replace(/[.#$\[\]/]/g, "");
      if (!nis) return;
      appState.siswa_kelas[kelasId][nis] = {
        nis: nis,
        nisn: cols[1] || "",
        nama: cols[2].toUpperCase(),
        jk: (cols[3] || "L").toUpperCase() === "P" ? "P" : "L"
      };
      count++;
    }
  });

  if (isFirebaseConnected && db) {
    try {
      await db.ref(`siswa_kelas/${kelasId}`).set(appState.siswa_kelas[kelasId]);
      document.getElementById("bulk-siswa-csv").value = "";
      await renderStudentManagement();
      showToast(`${count} siswa berhasil diimpor ke Firebase.`);
    } catch (err) {
      showToast("Gagal impor ke Firebase: " + err.message);
    }
  } else {
    saveLocalFallbackData();
    document.getElementById("bulk-siswa-csv").value = "";
    await renderStudentManagement();
    showToast(`${count} siswa berhasil diimpor ke kelas.`);
  }
}

async function deleteStudent(kelasId, nis) {
  if (appState.siswa_kelas[kelasId]) {
    delete appState.siswa_kelas[kelasId][nis];
  }
  if (isFirebaseConnected && db) {
    try {
      await db.ref(`siswa_kelas/${kelasId}/${nis}`).remove();
    } catch (err) {
      showToast("Gagal menghapus dari Firebase: " + err.message);
    }
  } else {
    saveLocalFallbackData();
  }
  renderStudentManagement();
  showToast("Data siswa dihapus.");
}

async function addNewClass(e) {
  e.preventDefault();
  const rawId = document.getElementById("new-class-id").value.trim();
  const kelasId = rawId.replace(/[.#$\[\]/]/g, "");
  const namaKelas = document.getElementById("new-class-name").value.trim() || kelasId;
  const waliKelas = document.getElementById("new-class-wali").value.trim() || `Wali Kelas ${namaKelas}, S.Pd.`;
  const nipWaliKelas = document.getElementById("new-class-wali-nip").value.trim();
  const pinSekretaris = document.getElementById("new-class-pin").value.trim();
  const spreadsheetId = extractSpreadsheetId(document.getElementById("new-class-sheet").value.trim());

  if (!kelasId || !pinSekretaris) {
    showToast("ID Kelas dan PIN Sekretaris wajib diisi.");
    return;
  }

  if (appState.daftar_kelas[kelasId]) {
    showToast(`ID Kelas "${kelasId}" sudah terdaftar.`);
    return;
  }

  const newClassObj = {
    nama_kelas: namaKelas,
    wali_kelas: waliKelas,
    nip_wali_kelas: nipWaliKelas,
    pin_sekretaris: pinSekretaris,
    spreadsheet_id: spreadsheetId
  };

  appState.daftar_kelas[kelasId] = newClassObj;
  if (!appState.siswa_kelas[kelasId]) {
    appState.siswa_kelas[kelasId] = {};
  }

  if (isFirebaseConnected && db) {
    try {
      await db.ref(`daftar_kelas/${kelasId}`).set(newClassObj);
      e.target.reset();
      populateAllClassDropdowns();
      renderAdminSettings();
      showToast(`Kelas ${namaKelas} berhasil ditambahkan ke Firebase.`);
    } catch (err) {
      console.error("Gagal menambah kelas ke Firebase:", err);
      showToast("Gagal menambah kelas: " + err.message);
    }
  } else {
    saveLocalFallbackData();
    e.target.reset();
    populateAllClassDropdowns();
    renderAdminSettings();
    showToast(`Kelas ${namaKelas} berhasil ditambahkan (Mode Demo Lokal).`);
  }
}

async function deleteClassItem(kelasId) {
  if (!kelasId) return;
  const namaKelas = appState.daftar_kelas[kelasId]?.nama_kelas || kelasId;

  const totalKelas = Object.keys(appState.daftar_kelas).length;
  if (totalKelas <= 1) {
    showToast("Minimal harus tersisa 1 kelas di dalam sistem.");
    return;
  }

  const yakin = confirm(`Hapus kelas "${namaKelas}" (${kelasId}) beserta data siswa & absensinya? Tindakan ini tidak bisa dibatalkan.`);
  if (!yakin) return;

  if (isFirebaseConnected && db) {
    try {
      await Promise.all([
        db.ref(`daftar_kelas/${kelasId}`).remove(),
        db.ref(`siswa_kelas/${kelasId}`).remove(),
        db.ref(`absensi_kelas/${kelasId}`).remove()
      ]);
      delete appState.daftar_kelas[kelasId];
      delete appState.siswa_kelas[kelasId];
      delete appState.absensi_kelas[kelasId];
      populateAllClassDropdowns();
      renderAdminSettings();
      showToast(`Kelas ${namaKelas} berhasil dihapus dari Firebase.`);
    } catch (err) {
      console.error("Gagal menghapus kelas di Firebase:", err);
      showToast("Gagal menghapus kelas: " + err.message);
    }
  } else {
    delete appState.daftar_kelas[kelasId];
    delete appState.siswa_kelas[kelasId];
    delete appState.absensi_kelas[kelasId];
    saveLocalFallbackData();
    populateAllClassDropdowns();
    renderAdminSettings();
    showToast(`Kelas ${namaKelas} dihapus (Mode Demo Lokal).`);
  }
}

function renderAdminSettings() {
  const cfg = appState.config_sekolah;
  document.getElementById("set-kop-instansi").value = cfg.kop_instansi || "";
  document.getElementById("set-nama-sekolah").value = cfg.nama_sekolah || "";
  document.getElementById("set-alamat-sekolah").value = cfg.alamat || "";
  document.getElementById("set-tahun-ajaran").value = cfg.tahun_ajaran || "";
  document.getElementById("set-admin-pin").value = cfg.admin_pin || "";
  document.getElementById("set-kepsek-nama").value = cfg.kepsek_nama || "";
  document.getElementById("set-kepsek-nip").value = cfg.kepsek_nip || "";

  const fbRaw = localStorage.getItem(STORAGE_KEYS.FB_CONFIG);
  if (fbRaw) {
    const fb = JSON.parse(fbRaw);
    document.getElementById("fb-api-key").value = fb.apiKey || "";
    document.getElementById("fb-db-url").value = fb.databaseURL || "";
    document.getElementById("fb-project-id").value = fb.projectId || "";
  }

  const tbody = document.getElementById("setting-classes-body");
  tbody.innerHTML = "";
  Object.entries(appState.daftar_kelas).forEach(([kId, kData], idx) => {
    const safeId = String(kId).replace(/'/g, "\\'");
    const sheetLink = kData.spreadsheet_id
      ? `<a href="https://docs.google.com/spreadsheets/d/${extractSpreadsheetId(kData.spreadsheet_id)}" target="_blank" class="text-emerald-700 font-bold hover:underline">Buka Sheets ↗</a>`
      : `<span class="text-slate-400">Belum diatur</span>`;

    tbody.innerHTML += `
      <tr class="hover:bg-slate-50" data-kelas-id="${kId}">
        <td class="px-3 py-2 text-slate-500">${idx + 1}</td>
        <td class="px-3 py-2 font-mono font-bold text-slate-700">${kId}</td>
        <td class="px-3 py-2"><input type="text" class="cfg-nama border border-slate-300 rounded px-2 py-1 w-full font-semibold" value="${kData.nama_kelas || ""}" /></td>
        <td class="px-3 py-2"><input type="text" class="cfg-wali border border-slate-300 rounded px-2 py-1 w-full" value="${kData.wali_kelas || ""}" /></td>
        <td class="px-3 py-2"><input type="text" class="cfg-wali-nip border border-slate-300 rounded px-2 py-1 w-full font-mono" placeholder="NIP Wali Kelas..." value="${kData.nip_wali_kelas || ""}" /></td>
        <td class="px-3 py-2"><input type="text" class="cfg-pin border border-slate-300 rounded px-2 py-1 w-full font-mono" value="${kData.pin_sekretaris || ""}" /></td>
        <td class="px-3 py-2"><input type="text" class="cfg-sheet border border-slate-300 rounded px-2 py-1 w-full font-mono" placeholder="ID atau URL Google Spreadsheet..." value="${kData.spreadsheet_id || ""}" /></td>
        <td class="px-3 py-2 text-center">${sheetLink}</td>
        <td class="px-3 py-2 text-center">
          <button type="button" onclick="deleteClassItem('${safeId}')" class="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold px-2.5 py-1 rounded-md transition">
            Hapus
          </button>
        </td>
      </tr>
    `;
  });
}

function handleSchoolLogoUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    appState.config_sekolah.logo_url = ev.target.result;
    applySchoolBranding();
    showToast("Logo sekolah dimuat. Klik Simpan Identitas & Logo.");
  };
  reader.readAsDataURL(file);
}

function handleProvinceLogoUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    appState.config_sekolah.logo_provinsi_url = ev.target.result;
    showToast("Logo provinsi dimuat. Klik Simpan Identitas & Logo.");
  };
  reader.readAsDataURL(file);
}

function saveSchoolConfig() {
  appState.config_sekolah.kop_instansi = document.getElementById("set-kop-instansi").value.trim();
  appState.config_sekolah.nama_sekolah = document.getElementById("set-nama-sekolah").value.trim();
  appState.config_sekolah.alamat = document.getElementById("set-alamat-sekolah").value.trim();
  appState.config_sekolah.tahun_ajaran = document.getElementById("set-tahun-ajaran").value.trim();
  appState.config_sekolah.admin_pin = document.getElementById("set-admin-pin").value.trim();
  appState.config_sekolah.kepsek_nama = document.getElementById("set-kepsek-nama").value.trim();
  appState.config_sekolah.kepsek_nip = document.getElementById("set-kepsek-nip").value.trim();

  if (isFirebaseConnected && db) {
    db.ref("config_sekolah").set(appState.config_sekolah);
  } else {
    saveLocalFallbackData();
  }
  applySchoolBranding();
  showToast("Identitas, kop & logo berhasil disimpan.");
}

function saveFirebaseConfig() {
  const cfg = {
    apiKey: document.getElementById("fb-api-key").value.trim(),
    databaseURL: document.getElementById("fb-db-url").value.trim(),
    projectId: document.getElementById("fb-project-id").value.trim()
  };
  localStorage.setItem(STORAGE_KEYS.FB_CONFIG, JSON.stringify(cfg));
  initFirebaseConnection();
  showToast("Konfigurasi Firebase disimpan. Memuat ulang koneksi...");
}

function pushSeedDataToFirebase() {
  if (!isFirebaseConnected || !db) {
    showToast("Hubungkan Firebase terlebih dahulu!");
    return;
  }
  Promise.all([
    db.ref("config_sekolah").set(appState.config_sekolah),
    db.ref("daftar_kelas").set(appState.daftar_kelas),
    db.ref("siswa_kelas").set(appState.siswa_kelas)
  ]).then(() => {
    showToast("Struktur kelas & data siswa berhasil diunggah ke Firebase!");
  });
}

function saveAllClassesConfig() {
  document.querySelectorAll("#setting-classes-body tr[data-kelas-id]").forEach(row => {
    const kId = row.dataset.kelasId;
    appState.daftar_kelas[kId] = {
      nama_kelas: row.querySelector(".cfg-nama").value.trim(),
      wali_kelas: row.querySelector(".cfg-wali").value.trim(),
      nip_wali_kelas: row.querySelector(".cfg-wali-nip").value.trim(),
      pin_sekretaris: row.querySelector(".cfg-pin").value.trim(),
      spreadsheet_id: extractSpreadsheetId(row.querySelector(".cfg-sheet").value.trim())
    };
  });

  if (isFirebaseConnected && db) {
    db.ref("daftar_kelas").set(appState.daftar_kelas);
  } else {
    saveLocalFallbackData();
  }
  populateAllClassDropdowns();
  renderAdminSettings();
  showToast("Konfigurasi kelas, NIP wali kelas & Spreadsheet ID tersimpan!");
}

function extractSpreadsheetId(input) {
  if (!input) return "";
  const match = input.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : input;
}

// ============================================================================
// 9. UTILITAS UI & INISIALISASI HALAMAN
// ============================================================================
function applySchoolBranding() {
  const cfg = appState.config_sekolah;
  document.getElementById("nav-school-name").textContent = cfg.nama_sekolah;
  document.getElementById("nav-academic-year").textContent = `Tahun Pelajaran ${cfg.tahun_ajaran}`;
  if (cfg.logo_url) {
    document.getElementById("nav-logo").src = cfg.logo_url;
  }
}

function populateAllClassDropdowns() {
  const dropdownIds = [
    "parent-class-select",
    "login-class-select",
    "input-class-select",
    "rekap-class-select",
    "siswa-class-select"
  ];

  const entries = Object.entries(appState.daftar_kelas);
  dropdownIds.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const prevVal = el.value;
    el.innerHTML = entries.map(([kId, kData]) => `<option value="${kId}">Kelas ${kData.nama_kelas}</option>`).join("");
    if (prevVal && appState.daftar_kelas[prevVal]) {
      el.value = prevVal;
    } else if (appState.daftar_kelas["X-A"]) {
      el.value = "X-A";
    } else if (entries.length > 0) {
      el.value = entries[0][0];
    }
  });
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.add("hidden"), 3200);
}

window.addEventListener("DOMContentLoaded", () => {
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  document.getElementById("parent-date-select").value = today;
  document.getElementById("dash-date").value = today;
  document.getElementById("input-date-select").value = today;
  document.getElementById("rekap-month-select").value = currentMonth;

  loadLocalFallbackData();
  applySchoolBranding();
  populateAllClassDropdowns();
  initFirebaseConnection();
  restoreSession();
});

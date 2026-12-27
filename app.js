(() => {
  "use strict";

  const CFG = window.CBT_PUBLIC_CONFIG || {};
  const ACTIVE_STATUS_SET = new Set(["paid", "active", "verified", "approved", "aktif", "lunas"]);
  const PENDING_STATUS_SET = new Set(["pending", "waiting", "unpaid", "menunggu"]);

  const state = {
    sb: null,
    user: null,
    profile: null,
    settings: {},
    packages: [],
    orders: [],
    attempts: [],
    selectedCategory: "all",
    searchQuery: "",
    currentView: "catalog",
    currentDashTab: "my-packages",
    authMode: "login",
    pendingAction: null,
    checkoutPkg: null,
    pollTimer: null,
    snapReady: false,

    // Ruang ujian
    exam: {
      active: false,
      pkg: null,
      attempt: null,
      questions: [],
      answers: {},
      ragu: {},
      currentIndex: 0,
      timerInterval: null,
      submitting: false,
    },

    // Review pembahasan
    review: {
      data: null,
      pkg: null,
      filter: "all",
    },

    // Target lapor soal
    reportTarget: null,
  };

  const $ = (id) => document.getElementById(id);

  // ==================== HELPERS ====================
  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function nl2brEsc(str) {
    return esc(str).replace(/\r?\n/g, "<br>");
  }

  function safeUrl(url) {
    const s = String(url || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s) || s.startsWith("data:image/")) return s;
    return "";
  }

  function formatRupiah(num) {
    const n = Number(num || 0);
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(n);
  }

  function formatDateTime(iso) {
    if (!iso) return "-";
    try {
      return new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function formatTimer(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function getErrorMessage(err) {
    if (!err) return "Terjadi kesalahan yang tidak diketahui.";
    if (typeof err === "string") return err;
    return err.message || err.error_description || err.error || "Terjadi kesalahan.";
  }

  function showToast(msg, type = "info") {
    const box = $("toast-container");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s";
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  function isSupabaseConfigured() {
    const url = String(CFG.SUPABASE_URL || "").trim();
    const key = String(CFG.SUPABASE_PUBLISHABLE_KEY || "").trim();
    return Boolean(url && key && !url.includes("TEMPEL_") && !key.includes("TEMPEL_"));
  }

  function isMidtransClientConfigured() {
    const key = String(CFG.MIDTRANS_CLIENT_KEY || "").trim();
    return Boolean(key && !key.includes("TEMPEL_"));
  }

  // ==================== TRAFFIC TRACKING (?src=) ====================
  function getTrafficSource() {
    const params = new URLSearchParams(window.location.search);
    const urlSrc = (params.get("src") || params.get("utm_source") || "").trim().toLowerCase().slice(0, 60);
    if (urlSrc) {
      sessionStorage.setItem("cbt_traffic_source", urlSrc);
      return urlSrc;
    }
    return sessionStorage.getItem("cbt_traffic_source") || "direct";
  }

  async function logTrafficOnce() {
    if (!state.sb) return;
    if (sessionStorage.getItem("cbt_traffic_logged") === "1") return;
    const src = getTrafficSource();
    const landingPath = (window.location.pathname + window.location.search).slice(0, 200) || "/";
    try {
      await state.sb.from("traffic_logs").insert({
        source: src,
        landing_path: landingPath,
      });
      sessionStorage.setItem("cbt_traffic_logged", "1");
    } catch {
      // Abaikan jika gagal log trafik agar tidak mengganggu peserta
    }
  }

  // ==================== MIDTRANS SNAP LOADER ====================
  function ensureMidtransSnapLoaded() {
    return new Promise((resolve) => {
      if (!isMidtransClientConfigured()) {
        resolve(false);
        return;
      }
      if (window.snap && typeof window.snap.pay === "function") {
        state.snapReady = true;
        resolve(true);
        return;
      }
      const existing = document.getElementById("midtrans-snap-script");
      if (existing) {
        existing.addEventListener("load", () => {
          state.snapReady = true;
          resolve(true);
        });
        existing.addEventListener("error", () => resolve(false));
        return;
      }
      const script = document.createElement("script");
      script.id = "midtrans-snap-script";
      script.src = CFG.MIDTRANS_IS_PRODUCTION
        ? "https://app.midtrans.com/snap/snap.js"
        : "https://app.sandbox.midtrans.com/snap/snap.js";
      script.setAttribute("data-client-key", String(CFG.MIDTRANS_CLIENT_KEY).trim());
      script.onload = () => {
        state.snapReady = true;
        resolve(true);
      };
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }

  // ==================== MODALS & NAVIGATION ====================
  function openModal(id) {
    $(id)?.classList.remove("hidden");
  }

  function closeModal(id) {
    $(id)?.classList.add("hidden");
    if (id === "modal-checkout" && state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function switchView(viewName) {
    if (state.exam.active && viewName !== "exam") {
      clearExamTimer();
      state.exam.active = false;
    }

    state.currentView = viewName;
    ["catalog", "dashboard", "exam", "review"].forEach((v) => {
      $(`view-${v}`)?.classList.toggle("hidden", v !== viewName);
    });

    const inExam = viewName === "exam";
    $("main-header")?.classList.toggle("hidden", inExam);
    $("main-footer")?.classList.toggle("hidden", inExam);

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function switchDashTab(tabName) {
    state.currentDashTab = tabName;
    document.querySelectorAll("[data-dash-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.dashTab === tabName);
    });
    ["my-packages", "my-history", "my-orders"].forEach((t) => {
      $(`dash-tab-${t}`)?.classList.toggle("hidden", t !== tabName);
    });
  }

  // ==================== DATA LOADING ====================
  async function loadSiteSettings() {
    const { data } = await state.sb
      .from("site_settings")
      .select("*")
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();

    state.settings = data || {};
    applyBranding();
  }

  function applyBranding() {
    const s = state.settings || {};
    const brandName = s.brand_name || "Platform CBT";
    const tagline = s.tagline || "Simulasi Ujian & Pembahasan Lengkap";
    const logoUrl = safeUrl(s.logo_url);

    document.title = `${brandName} — Tryout CBT Online`;
    $("brand-name").textContent = brandName;
    $("brand-tagline").textContent = tagline;
    $("footer-brand-name").textContent = brandName;
    $("footer-tagline").textContent = tagline;

    if (logoUrl) {
      $("brand-logo").src = logoUrl;
      $("brand-logo").classList.remove("hidden");
      $("brand-logo-fallback").classList.add("hidden");
    } else {
      $("brand-logo").classList.add("hidden");
      $("brand-logo-fallback").classList.remove("hidden");
      $("brand-logo-fallback").textContent = brandName.slice(0, 3).toUpperCase();
    }

    const wa = String(s.whatsapp_number || "").replace(/[^\d]/g, "");
    if (wa) {
      const waLink = $("footer-wa-link");
      waLink.href = `https://wa.me/${wa}?text=${encodeURIComponent(`Halo Admin ${brandName}, saya butuh bantuan terkait tryout CBT.`)}`;
      waLink.classList.remove("hidden");
    }

    const email = String(s.contact_email || "").trim();
    if (email) {
      const emailLink = $("footer-email-link");
      emailLink.href = `mailto:${email}`;
      emailLink.textContent = email;
      emailLink.classList.remove("hidden");
    }
  }

  async function loadPackages() {
    const { data, error } = await state.sb
      .from("exam_packages")
      .select("*")
      .eq("is_published", true)
      .order("created_at", { ascending: false });

    if (error) {
      showToast(`Gagal memuat paket: ${getErrorMessage(error)}`, "error");
      return;
    }
    state.packages = data || [];
    renderCategoryPills();
    renderCatalog();
  }

  async function loadUserData() {
    if (!state.user) {
      state.profile = null;
      state.orders = [];
      state.attempts = [];
      updateAuthUI();
      renderCatalog();
      return;
    }

    const [profileRes, ordersRes, attemptsRes] = await Promise.all([
      state.sb.from("profiles").select("*").eq("id", state.user.id).maybeSingle(),
      state.sb
        .from("orders")
        .select("*")
        .eq("user_id", state.user.id)
        .order("created_at", { ascending: false }),
      state.sb
        .from("exam_attempts")
        .select("*")
        .eq("user_id", state.user.id)
        .order("started_at", { ascending: false }),
    ]);

    state.profile = profileRes.data || {
      id: state.user.id,
      full_name: state.user.user_metadata?.full_name || state.user.email?.split("@")[0] || "Peserta",
      email: state.user.email,
    };
    state.orders = ordersRes.data || [];
    state.attempts = attemptsRes.data || [];

    updateAuthUI();
    renderCatalog();
    renderDashboard();
  }

  function hasPackageAccess(pkg) {
    if (!pkg) return false;
    if (pkg.is_free) return true;
    if (state.profile?.role === "admin") return true;
    return state.orders.some(
      (o) => o.package_id === pkg.id && ACTIVE_STATUS_SET.has(String(o.status || "").toLowerCase())
    );
  }

  function getPendingOrderForPackage(packageId) {
    return state.orders.find(
      (o) => o.package_id === packageId && PENDING_STATUS_SET.has(String(o.status || "").toLowerCase())
    );
  }

  function getActiveInProgressAttempt(packageId) {
    const now = Date.now();
    return state.attempts.find(
      (a) =>
        a.package_id === packageId &&
        a.status === "in_progress" &&
        a.expires_at &&
        new Date(a.expires_at).getTime() > now
    );
  }

  function getPackageById(id) {
    return state.packages.find((p) => p.id === id) || null;
  }

  // ==================== RENDER AUTH UI ====================
  function updateAuthUI() {
    const loggedIn = Boolean(state.user);
    $("auth-guest-actions").classList.toggle("hidden", loggedIn);
    $("auth-user-menu").classList.toggle("hidden", !loggedIn);
    $("btn-hero-dashboard").classList.toggle("hidden", !loggedIn);
    $("btn-hero-register").classList.toggle("hidden", loggedIn);

    if (loggedIn) {
      const displayName =
        state.profile?.full_name ||
        state.user.user_metadata?.full_name ||
        state.user.email?.split("@")[0] ||
        "Peserta";
      $("header-user-name").textContent = displayName;
      $("header-user-avatar").textContent = displayName.trim().charAt(0).toUpperCase() || "P";
      $("dashboard-greeting").textContent = `Halo, ${displayName}! Pantau paket aktif, riwayat skor, dan status pesanan Anda.`;
    }
  }

  // ==================== RENDER KATALOG ====================
  function renderCategoryPills() {
    const cats = Array.from(
      new Set(state.packages.map((p) => String(p.category || "Umum").trim()).filter(Boolean))
    );
    const wrap = $("category-pills");
    const items = [{ value: "all", label: "Semua Kategori" }].concat(
      cats.map((c) => ({ value: c, label: c }))
    );

    wrap.innerHTML = items
      .map(
        (it) =>
          `<button type="button" class="pill ${state.selectedCategory === it.value ? "active" : ""}" data-cat="${esc(it.value)}">${esc(it.label)}</button>`
      )
      .join("");
  }

  function buildPackageCardHtml(pkg) {
    const access = hasPackageAccess(pkg);
    const pendingOrder = getPendingOrderForPackage(pkg.id);
    const runningAttempt = getActiveInProgressAttempt(pkg.id);

    let statusBadge = "";
    if (pkg.is_free) {
      statusBadge = `<span class="badge badge-green">Gratis</span>`;
    } else if (access) {
      statusBadge = `<span class="badge badge-green">✓ Paket Aktif</span>`;
    } else if (pendingOrder) {
      statusBadge = `<span class="badge badge-amber">Menunggu Bayar</span>`;
    } else {
      statusBadge = `<span class="badge badge-slate">Premium</span>`;
    }

    let actionBtn = "";
    if (runningAttempt) {
      actionBtn = `<button type="button" class="btn btn-amber btn-sm" data-act="start-pkg" data-id="${esc(pkg.id)}">Lanjutkan Ujian</button>`;
    } else if (access) {
      actionBtn = `<button type="button" class="btn btn-primary btn-sm" data-act="start-pkg" data-id="${esc(pkg.id)}">Mulai Ujian</button>`;
    } else if (pendingOrder) {
      actionBtn = `<button type="button" class="btn btn-amber btn-sm" data-act="buy-pkg" data-id="${esc(pkg.id)}">Lanjutkan Bayar</button>`;
    } else {
      actionBtn = `<button type="button" class="btn btn-primary btn-sm" data-act="buy-pkg" data-id="${esc(pkg.id)}">Beli Paket</button>`;
    }

    const priceHtml = pkg.is_free
      ? `<span class="pkg-price free">GRATIS</span>`
      : `<span class="pkg-price">${esc(formatRupiah(pkg.price))}</span>`;

    return `
      <article class="pkg-card">
        <div>
          <div class="pkg-badges">
            <span class="badge badge-indigo">${esc(pkg.category || "Tryout")}</span>
            ${statusBadge}
          </div>
          <h3 class="pkg-title">${esc(pkg.title)}</h3>
          <p class="pkg-desc">${esc(pkg.description || "Simulasi ujian CBT lengkap dengan timer dan pembahasan.")}</p>
        </div>
        <div>
          <div class="pkg-meta">
            <span>⏱️ ${esc(pkg.duration_minutes || 60)} menit</span>
            <span>📄 Skor &amp; Pembahasan</span>
          </div>
          <div class="pkg-footer" style="margin-top: 14px;">
            ${priceHtml}
            ${actionBtn}
          </div>
        </div>
      </article>
    `;
  }

  function renderCatalog() {
    const grid = $("packages-grid");
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.packages.filter((p) => {
      const catMatch =
        state.selectedCategory === "all" ||
        String(p.category || "Umum").trim() === state.selectedCategory;
      const textMatch =
        !q ||
        String(p.title || "").toLowerCase().includes(q) ||
        String(p.description || "").toLowerCase().includes(q) ||
        String(p.category || "").toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-state">Belum ada paket ujian yang sesuai pencarian.</div>`;
      return;
    }

    grid.innerHTML = filtered.map(buildPackageCardHtml).join("");
  }

  // ==================== RENDER DASHBOARD ====================
  function renderDashboard() {
    const unlockedPackages = state.packages.filter((p) => hasPackageAccess(p));
    const finishedAttempts = state.attempts.filter((a) => a.status !== "in_progress");
    const pendingOrders = state.orders.filter((o) =>
      PENDING_STATUS_SET.has(String(o.status || "").toLowerCase())
    );
    const bestScore = finishedAttempts.reduce(
      (max, a) => Math.max(max, Number(a.total_score || 0)),
      -1
    );

    $("dash-stat-packages").textContent = String(unlockedPackages.length);
    $("dash-stat-attempts").textContent = String(finishedAttempts.length);
    $("dash-stat-best").textContent = bestScore >= 0 ? String(bestScore) : "-";
    $("dash-stat-pending").textContent = String(pendingOrders.length);

    // Tab 1: Paket Saya
    const pkgGrid = $("my-packages-grid");
    if (!unlockedPackages.length) {
      pkgGrid.innerHTML = `<div class="empty-state">Anda belum memiliki paket aktif. Pilih paket gratis atau beli paket di Katalog.</div>`;
    } else {
      pkgGrid.innerHTML = unlockedPackages.map(buildPackageCardHtml).join("");
    }

    // Tab 2: Riwayat & Pembahasan
    const histEl = $("my-history-list");
    if (!state.attempts.length) {
      histEl.innerHTML = `<div class="empty-state">Belum ada riwayat pengerjaan ujian. Mulai ujian pertama Anda sekarang!</div>`;
    } else {
      histEl.innerHTML = state.attempts
        .map((a) => {
          const pkg = getPackageById(a.package_id);
          const pkgTitle = pkg ? pkg.title : "Paket Ujian";
          const isRunning =
            a.status === "in_progress" && a.expires_at && new Date(a.expires_at).getTime() > Date.now();

          let badge = `<span class="badge badge-green">Selesai</span>`;
          if (isRunning) badge = `<span class="badge badge-amber">Sedang Berjalan</span>`;
          else if (a.status === "expired") badge = `<span class="badge badge-red">Waktu Habis</span>`;
          else if (a.status === "in_progress") badge = `<span class="badge badge-slate">Kedaluwarsa</span>`;

          const subtestHtml =
            a.subtest_scores && typeof a.subtest_scores === "object"
              ? Object.entries(a.subtest_scores)
                  .map(([k, v]) => `<span class="subtest-chip">${esc(k)}: <strong>${esc(v)}</strong></span>`)
                  .join("")
              : "";

          const actionBtn = isRunning
            ? `<button type="button" class="btn btn-amber btn-sm" data-act="start-pkg" data-id="${esc(a.package_id)}">Lanjutkan Ujian</button>`
            : a.status !== "in_progress"
            ? `<button type="button" class="btn btn-primary btn-sm" data-act="open-review" data-id="${esc(a.id)}">Lihat Pembahasan</button>`
            : `<button type="button" class="btn btn-outline btn-sm" data-act="start-pkg" data-id="${esc(a.package_id)}">Mulai Sesi Baru</button>`;

          return `
            <div class="list-card">
              <div class="list-card-main">
                ${badge}
                <h4>${esc(pkgTitle)}</h4>
                <div class="list-card-meta">
                  <span>Mulai: ${esc(formatDateTime(a.started_at))}</span>
                  ${
                    a.status !== "in_progress"
                      ? `<span>Skor: <strong>${esc(a.total_score ?? 0)}</strong></span>
                         <span>Benar: ${esc(a.correct_count ?? 0)} / ${esc(a.total_questions ?? 0)}</span>`
                      : `<span>Batas: ${esc(formatDateTime(a.expires_at))}</span>`
                  }
                </div>
                ${subtestHtml ? `<div class="subtest-chips">${subtestHtml}</div>` : ""}
              </div>
              <div class="list-card-actions">${actionBtn}</div>
            </div>
          `;
        })
        .join("");
    }

    // Tab 3: Pesanan Saya
    const ordersEl = $("my-orders-list");
    if (!state.orders.length) {
      ordersEl.innerHTML = `<div class="empty-state">Belum ada riwayat pesanan.</div>`;
    } else {
      ordersEl.innerHTML = state.orders
        .map((o) => {
          const pkg = getPackageById(o.package_id);
          const st = String(o.status || "pending").toLowerCase();
          let badge = `<span class="badge badge-amber">Menunggu</span>`;
          if (ACTIVE_STATUS_SET.has(st)) badge = `<span class="badge badge-green">Aktif / Lunas</span>`;
          else if (st === "rejected") badge = `<span class="badge badge-red">Ditolak / Kedaluwarsa</span>`;

          const methodLabel =
            o.payment_method === "midtrans" ? "Midtrans Otomatis" : "QRIS Manual";

          let actionHtml = "";
          if (ACTIVE_STATUS_SET.has(st) && pkg) {
            actionHtml = `<button type="button" class="btn btn-primary btn-sm" data-act="start-pkg" data-id="${esc(pkg.id)}">Mulai Ujian</button>`;
          } else if (PENDING_STATUS_SET.has(st) && pkg) {
            actionHtml = `<button type="button" class="btn btn-amber btn-sm" data-act="buy-pkg" data-id="${esc(pkg.id)}">Lanjutkan / Cek Bayar</button>`;
          }

          return `
            <div class="list-card">
              <div class="list-card-main">
                ${badge}
                <h4>${esc(pkg ? pkg.title : "Paket Ujian")}</h4>
                <div class="list-card-meta">
                  <span>Nominal: <strong>${esc(formatRupiah(o.amount))}</strong></span>
                  <span>Metode: ${esc(methodLabel)}</span>
                  <span>Tanggal: ${esc(formatDateTime(o.created_at))}</span>
                  ${o.midtrans_order_id ? `<span>Ref: ${esc(o.midtrans_order_id)}</span>` : ""}
                </div>
              </div>
              <div class="list-card-actions">${actionHtml}</div>
            </div>
          `;
        })
        .join("");
    }
  }

  // ==================== AUTENTIKASI ====================
  function openAuthModal(mode = "login", infoMsg = "") {
    state.authMode = mode;
    const isReg = mode === "register";
    $("auth-modal-title").textContent = isReg ? "Daftar Akun Peserta" : "Masuk Akun Peserta";
    $("auth-name-field").classList.toggle("hidden", !isReg);
    $("auth-fullname").required = isReg;
    $("btn-auth-submit").textContent = isReg ? "Buat Akun" : "Masuk";
    $("auth-password").autocomplete = isReg ? "new-password" : "current-password";

    document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.authMode === mode);
    });

    const alertBox = $("auth-message");
    if (infoMsg) {
      alertBox.className = "inline-alert info";
      alertBox.textContent = infoMsg;
      alertBox.classList.remove("hidden");
    } else {
      alertBox.classList.add("hidden");
    }

    $("google-login-wrap").classList.toggle("hidden", !CFG.ENABLE_GOOGLE_LOGIN);
    openModal("modal-auth");
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    if (!state.sb) return;

    const email = $("auth-email").value.trim();
    const password = $("auth-password").value;
    const fullName = $("auth-fullname").value.trim();
    const btn = $("btn-auth-submit");
    const alertBox = $("auth-message");

    btn.disabled = true;
    alertBox.classList.add("hidden");

    try {
      if (state.authMode === "register") {
        if (!fullName) throw new Error("Nama lengkap wajib diisi.");
        const { data, error } = await state.sb.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: window.location.origin + window.location.pathname,
          },
        });
        if (error) throw error;

        if (data.session) {
          showToast("Akun berhasil dibuat! Selamat datang.", "success");
          closeModal("modal-auth");
          $("auth-form").reset();
        } else {
          alertBox.className = "inline-alert success";
          alertBox.textContent =
            "Pendaftaran berhasil! Silakan cek kotak masuk email Anda untuk konfirmasi akun, lalu login kembali.";
          alertBox.classList.remove("hidden");
        }
      } else {
        const { error } = await state.sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showToast("Berhasil masuk.", "success");
        closeModal("modal-auth");
        $("auth-form").reset();
      }
    } catch (err) {
      alertBox.className = "inline-alert error";
      alertBox.textContent = getErrorMessage(err);
      alertBox.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  }

  async function handleGoogleLogin() {
    if (!state.sb) return;
    const { error } = await state.sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname },
    });
    if (error) showToast(getErrorMessage(error), "error");
  }

  async function handleSaveProfile(e) {
    e.preventDefault();
    if (!state.user) return;
    const fullName = $("profile-fullname").value.trim();
    if (!fullName) return;

    const btn = $("btn-save-profile");
    btn.disabled = true;
    try {
      const { error } = await state.sb
        .from("profiles")
        .update({ full_name: fullName })
        .eq("id", state.user.id);
      if (error) throw error;
      if (state.profile) state.profile.full_name = fullName;
      updateAuthUI();
      showToast("Profil berhasil diperbarui.", "success");
      closeModal("modal-profile");
    } catch (err) {
      showToast(`Gagal menyimpan profil: ${getErrorMessage(err)}`, "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== CHECKOUT (MIDTRANS + QRIS MANUAL) ====================
  function setCheckoutAlert(msg, type = "info") {
    const box = $("checkout-status-box");
    if (!msg) {
      box.classList.add("hidden");
      return;
    }
    box.className = `inline-alert ${type}`;
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  function switchPayTab(tab) {
    document.querySelectorAll("[data-pay-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.payTab === tab);
    });
    $("panel-pay-midtrans").classList.toggle("hidden", tab !== "midtrans");
    $("panel-pay-qris").classList.toggle("hidden", tab !== "qris_manual");
  }

  async function openCheckoutModal(pkgId) {
    const pkg = getPackageById(pkgId);
    if (!pkg) return;

    if (!state.user) {
      state.pendingAction = { type: "buy", packageId: pkg.id };
      openAuthModal("login", "Silakan masuk atau daftar terlebih dahulu untuk membeli paket ujian.");
      return;
    }

    if (hasPackageAccess(pkg)) {
      startExamFlow(pkg.id);
      return;
    }

    state.checkoutPkg = pkg;
    $("checkout-pkg-cat").textContent = pkg.category || "Paket Ujian";
    $("checkout-pkg-title").textContent = pkg.title;
    $("checkout-pkg-meta").textContent = `Durasi ${pkg.duration_minutes || 60} menit • Pembahasan lengkap`;
    $("checkout-pkg-price").textContent = formatRupiah(pkg.price);
    $("qris-exact-amount").textContent = formatRupiah(pkg.price);
    setCheckoutAlert("");

    // Pengaturan mode pembayaran dari site_settings & config.js
    const paymentMode = String(state.settings.payment_mode || "hybrid").toLowerCase();
    const canMidtrans = isMidtransClientConfigured() && paymentMode !== "qris_manual";
    const canQris = paymentMode !== "midtrans";

    $("tab-pay-midtrans").classList.toggle("hidden", !canMidtrans);
    $("tab-pay-qris").classList.toggle("hidden", !canQris);
    $("checkout-method-tabs").classList.toggle("hidden", !(canMidtrans && canQris));

    $("midtrans-sandbox-note").classList.toggle("hidden", Boolean(CFG.MIDTRANS_IS_PRODUCTION));

    // Setup QRIS manual image & tombol WA
    const qrisUrl = safeUrl(state.settings.qris_image_url);
    $("checkout-qris-img").classList.toggle("hidden", !qrisUrl);
    $("checkout-qris-empty").classList.toggle("hidden", Boolean(qrisUrl));
    if (qrisUrl) $("checkout-qris-img").src = qrisUrl;

    const wa = String(state.settings.whatsapp_number || "").replace(/[^\d]/g, "");
    const waBtn = $("btn-qris-wa-confirm");
    if (wa) {
      const msg = `Halo Admin ${state.settings.brand_name || "CBT"}, saya ingin konfirmasi pembayaran QRIS Manual:\n- Nama: ${state.profile?.full_name || "-"}\n- Email: ${state.user.email}\n- Paket: ${pkg.title}\n- Nominal: ${formatRupiah(pkg.price)}`;
      waBtn.href = `https://wa.me/${wa}?text=${encodeURIComponent(msg)}`;
      waBtn.classList.remove("hidden");
    } else {
      waBtn.classList.add("hidden");
    }

    // Cek apakah sudah ada order pending sebelumnya
    const pendingOrder = getPendingOrderForPackage(pkg.id);
    if (pendingOrder) {
      if (pendingOrder.payment_method === "midtrans") {
        setCheckoutAlert(
          `Anda memiliki transaksi Midtrans yang masih menunggu pembayaran (${pendingOrder.midtrans_order_id || ""}). Klik tombol bayar untuk melanjutkan atau cek status pembayaran.`,
          "warning"
        );
        $("btn-check-order-status").classList.remove("hidden");
      } else {
        setCheckoutAlert(
          "Pesanan QRIS manual Anda sedang menunggu verifikasi admin. Anda juga dapat langsung membayar otomatis via Midtrans agar langsung aktif.",
          "warning"
        );
      }
    } else {
      $("btn-check-order-status").classList.add("hidden");
    }

    if (canMidtrans) {
      switchPayTab("midtrans");
      ensureMidtransSnapLoaded();
    } else {
      switchPayTab("qris_manual");
    }

    openModal("modal-checkout");
  }

  async function handleMidtransPay() {
    const pkg = state.checkoutPkg;
    if (!pkg || !state.user) return;

    const btn = $("btn-pay-midtrans");
    btn.disabled = true;
    btn.textContent = "Menyiapkan pembayaran...";
    setCheckoutAlert("");

    try {
      await ensureMidtransSnapLoaded();

      const {
        data: { session },
      } = await state.sb.auth.getSession();
      if (!session?.access_token) {
        throw new Error("Sesi login kedaluwarsa. Silakan login ulang.");
      }

      // Cek apakah ada order Midtrans pending yang masih punya snap_token
      const existingPending = state.orders.find(
        (o) =>
          o.package_id === pkg.id &&
          o.payment_method === "midtrans" &&
          PENDING_STATUS_SET.has(String(o.status || "").toLowerCase()) &&
          o.snap_token
      );

      let snapToken = existingPending?.snap_token || "";
      let redirectUrl = existingPending?.snap_redirect_url || "";

      if (!snapToken) {
        const endpoint = `${String(CFG.SUPABASE_URL).replace(/\/+$/, "")}/functions/v1/create-midtrans-token`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
            apikey: String(CFG.SUPABASE_PUBLISHABLE_KEY).trim(),
          },
          body: JSON.stringify({
            package_id: pkg.id,
            source: getTrafficSource(),
            customer_name: state.profile?.full_name || state.user.email?.split("@")[0] || "Peserta",
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.snap_token) {
          throw new Error(data.error || "Gagal membuat token pembayaran Midtrans.");
        }
        snapToken = data.snap_token;
        redirectUrl = data.redirect_url || "";
        await loadUserData();
      }

      $("btn-check-order-status").classList.remove("hidden");

      if (window.snap && typeof window.snap.pay === "function") {
        window.snap.pay(snapToken, {
          onSuccess: () => {
            setCheckoutAlert("Pembayaran diterima! Memverifikasi aktivasi paket secara otomatis...", "info");
            startPollingOrderActivation(pkg.id);
          },
          onPending: () => {
            setCheckoutAlert(
              "Pembayaran tercatat menunggu pelunasan. Setelah Anda menyelesaikan pembayaran, klik 'Cek Status Pembayaran' atau muat ulang halaman.",
              "warning"
            );
            loadUserData();
          },
          onError: () => {
            setCheckoutAlert("Pembayaran gagal atau dibatalkan oleh sistem pembayaran. Silakan coba lagi.", "error");
            loadUserData();
          },
          onClose: () => {
            loadUserData();
          },
        });
      } else if (redirectUrl) {
        window.open(redirectUrl, "_blank", "noopener");
        setCheckoutAlert(
          "Halaman pembayaran Midtrans dibuka di tab baru. Setelah selesai membayar, klik 'Cek Status Pembayaran'.",
          "info"
        );
      } else {
        throw new Error("Popup Midtrans Snap gagal dimuat. Periksa MIDTRANS_CLIENT_KEY di config.js.");
      }
    } catch (err) {
      setCheckoutAlert(getErrorMessage(err), "error");
      showToast(getErrorMessage(err), "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Bayar Sekarang (Otomatis)";
    }
  }

  function startPollingOrderActivation(packageId) {
    if (state.pollTimer) clearInterval(state.pollTimer);
    let tries = 0;

    const checkOnce = async () => {
      tries += 1;
      await loadUserData();
      const pkg = getPackageById(packageId);
      if (pkg && hasPackageAccess(pkg)) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        showToast(`Selamat! Paket "${pkg.title}" sudah aktif.`, "success");
        closeModal("modal-checkout");
        switchView("dashboard");
        switchDashTab("my-packages");
        return true;
      }
      if (tries >= 10) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        setCheckoutAlert(
          "Pembayaran sedang diproses oleh server Midtrans. Klik 'Cek Status Pembayaran' beberapa detik lagi.",
          "info"
        );
      }
      return false;
    };

    checkOnce();
    state.pollTimer = setInterval(checkOnce, 2500);
  }

  async function handleManualCheckStatus() {
    if (!state.checkoutPkg) return;
    const btn = $("btn-check-order-status");
    btn.disabled = true;
    btn.textContent = "Memeriksa...";
    try {
      await loadUserData();
      if (hasPackageAccess(state.checkoutPkg)) {
        showToast("Paket sudah aktif! Siap dikerjakan.", "success");
        closeModal("modal-checkout");
        switchView("dashboard");
        switchDashTab("my-packages");
      } else {
        setCheckoutAlert(
          "Status pesanan masih menunggu konfirmasi pembayaran. Jika Anda baru saja membayar, tunggu beberapa detik lalu cek lagi.",
          "warning"
        );
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "Cek Status Pembayaran";
    }
  }

  async function handleQrisManualSubmit(e) {
    e.preventDefault();
    const pkg = state.checkoutPkg;
    if (!pkg || !state.user) return;

    const note = $("qris-proof-note").value.trim() || "QRIS Manual";
    const btn = $("btn-submit-qris");
    btn.disabled = true;

    try {
      const { error } = await state.sb.from("orders").insert({
        user_id: state.user.id,
        package_id: pkg.id,
        amount: Math.round(Number(pkg.price || 0)),
        status: "pending",
        source: getTrafficSource(),
        payment_method: "qris_manual",
        proof_note: note,
      });
      if (error) throw error;

      $("qris-manual-form").reset();
      await loadUserData();
      setCheckoutAlert(
        "Konfirmasi QRIS berhasil dikirim! Admin akan segera mengaktifkan paket Anda. Anda juga bisa mengirim bukti transfer lewat tombol WhatsApp di bawah.",
        "success"
      );
      showToast("Pesanan QRIS manual berhasil tercatat.", "success");
    } catch (err) {
      setCheckoutAlert(`Gagal mengirim pesanan: ${getErrorMessage(err)}`, "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== RUANG UJIAN CBT ====================
  function draftStorageKey(attemptId) {
    return `cbt_draft_${attemptId}`;
  }

  function saveDraftToLocal() {
    if (!state.exam.attempt?.id) return;
    try {
      localStorage.setItem(
        draftStorageKey(state.exam.attempt.id),
        JSON.stringify({
          answers: state.exam.answers,
          ragu: state.exam.ragu,
          currentIndex: state.exam.currentIndex,
        })
      );
    } catch {
      // Abaikan jika storage penuh
    }
  }

  function loadDraftFromLocal(attemptId) {
    try {
      const raw = localStorage.getItem(draftStorageKey(attemptId));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearDraftFromLocal(attemptId) {
    try {
      localStorage.removeItem(draftStorageKey(attemptId));
    } catch {
      // noop
    }
  }

  function clearExamTimer() {
    if (state.exam.timerInterval) {
      clearInterval(state.exam.timerInterval);
      state.exam.timerInterval = null;
    }
  }

  async function startExamFlow(packageId) {
    const pkg = getPackageById(packageId);
    if (!pkg) {
      showToast("Paket ujian tidak ditemukan.", "error");
      return;
    }

    if (!state.user) {
      state.pendingAction = { type: "start", packageId: pkg.id };
      openAuthModal("login", "Silakan masuk atau daftar gratis terlebih dahulu untuk mulai mengerjakan ujian.");
      return;
    }

    if (!hasPackageAccess(pkg)) {
      openCheckoutModal(pkg.id);
      return;
    }

    showToast("Menyiapkan ruang ujian...", "info");

    try {
      const { data: attempt, error: rpcErr } = await state.sb.rpc("start_exam", {
        p_package_id: pkg.id,
      });
      if (rpcErr) throw rpcErr;

      const { data: questions, error: qErr } = await state.sb
        .from("questions")
        .select("*")
        .eq("package_id", pkg.id)
        .order("question_number", { ascending: true });

      if (qErr) throw qErr;
      if (!questions || !questions.length) {
        throw new Error("Paket ini belum memiliki soal. Silakan hubungi admin.");
      }

      const draft = loadDraftFromLocal(attempt.id);

      state.exam = {
        active: true,
        pkg,
        attempt,
        questions,
        answers: (draft && draft.answers) || (attempt.answers && typeof attempt.answers === "object" ? attempt.answers : {}) || {},
        ragu: (draft && draft.ragu) || {},
        currentIndex: Math.min(draft?.currentIndex || 0, questions.length - 1),
        timerInterval: null,
        submitting: false,
      };

      $("exam-package-title").textContent = pkg.title;
      switchView("exam");
      renderExamQuestion();
      renderExamNavGrid();
      startExamTimer();
    } catch (err) {
      showToast(`Tidak dapat memulai ujian: ${getErrorMessage(err)}`, "error");
    }
  }

  function startExamTimer() {
    clearExamTimer();
    const expiresMs = new Date(state.exam.attempt.expires_at).getTime();
    const timerEl = $("exam-timer");

    const tick = () => {
      const remainingSec = Math.floor((expiresMs - Date.now()) / 1000);
      timerEl.textContent = formatTimer(remainingSec);
      timerEl.classList.toggle("warning", remainingSec <= 300);

      if (remainingSec <= 0) {
        clearExamTimer();
        if (!state.exam.submitting) {
          showToast("Waktu ujian habis! Jawaban Anda sedang dikumpulkan otomatis...", "warning");
          submitExamNow(true);
        }
      }
    };

    tick();
    state.exam.timerInterval = setInterval(tick, 1000);
  }

  function getExamCounts() {
    const total = state.exam.questions.length;
    let answered = 0;
    let ragu = 0;
    state.exam.questions.forEach((q) => {
      if (state.exam.answers[q.id]) answered += 1;
      if (state.exam.ragu[q.id]) ragu += 1;
    });
    return { total, answered, ragu, empty: total - answered };
  }

  function renderExamQuestion() {
    const q = state.exam.questions[state.exam.currentIndex];
    if (!q) return;

    const counts = getExamCounts();
    $("exam-progress-meta").textContent = `${counts.answered} / ${counts.total} terjawab`;
    $("q-number-badge").textContent = `Soal ${q.question_number ?? state.exam.currentIndex + 1} dari ${counts.total}`;
    $("q-subtest-badge").textContent = q.subtest || "Umum";

    const imgUrl = safeUrl(q.image_url);
    $("q-image-wrap").classList.toggle("hidden", !imgUrl);
    if (imgUrl) $("q-image").src = imgUrl;

    $("q-text").innerHTML = nl2brEsc(q.question_text || "");

    const letters = ["A", "B", "C", "D", "E"];
    const selected = state.exam.answers[q.id] || "";
    const optHtml = letters
      .map((L) => {
        const text = q[`option_${L.toLowerCase()}`];
        if (text === null || text === undefined || String(text).trim() === "") return "";
        const isSel = selected === L;
        return `
          <button type="button" class="option-btn ${isSel ? "selected" : ""}" data-opt="${L}">
            <span class="option-letter">${L}</span>
            <span class="option-body">${nl2brEsc(text)}</span>
          </button>
        `;
      })
      .join("");

    $("q-options").innerHTML = optHtml;
    $("chk-ragu").checked = Boolean(state.exam.ragu[q.id]);

    $("btn-prev-q").disabled = state.exam.currentIndex === 0;
    const isLast = state.exam.currentIndex === state.exam.questions.length - 1;
    $("btn-next-q").textContent = isLast ? "Selesai & Cek Jawaban" : "Selanjutnya →";
  }

  function renderExamNavGrid() {
    const grid = $("exam-nav-grid");
    grid.innerHTML = state.exam.questions
      .map((q, idx) => {
        const isCurrent = idx === state.exam.currentIndex;
        const isRagu = Boolean(state.exam.ragu[q.id]);
        const isAns = Boolean(state.exam.answers[q.id]);
        let cls = "nav-num";
        if (isRagu) cls += " ragu";
        else if (isAns) cls += " answered";
        if (isCurrent) cls += " current";
        return `<button type="button" class="${cls}" data-q-idx="${idx}">${esc(q.question_number ?? idx + 1)}</button>`;
      })
      .join("");
  }

  function openSubmitExamModal() {
    const counts = getExamCounts();
    $("sum-answered").textContent = String(counts.answered);
    $("sum-ragu").textContent = String(counts.ragu);
    $("sum-empty").textContent = String(counts.empty);
    openModal("modal-submit-exam");
  }

  async function submitExamNow(isAuto = false) {
    if (state.exam.submitting || !state.exam.attempt) return;
    state.exam.submitting = true;
    clearExamTimer();

    const btn = $("btn-confirm-submit-exam");
    btn.disabled = true;
    btn.textContent = "Menghitung skor...";

    try {
      const attemptId = state.exam.attempt.id;
      const { error } = await state.sb.rpc("submit_exam", {
        p_attempt_id: attemptId,
        p_answers: state.exam.answers,
      });
      if (error) throw error;

      clearDraftFromLocal(attemptId);
      state.exam.active = false;
      closeModal("modal-submit-exam");
      showToast(isAuto ? "Ujian selesai (waktu habis)." : "Ujian berhasil dikumpulkan!", "success");

      await loadUserData();
      await openReviewPage(attemptId);
    } catch (err) {
      state.exam.submitting = false;
      showToast(`Gagal mengumpulkan jawaban: ${getErrorMessage(err)}. Coba klik lagi.`, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Ya, Kumpulkan Sekarang";
    }
  }

  // ==================== HASIL & PEMBAHASAN ====================
  async function openReviewPage(attemptId) {
    showToast("Memuat hasil & pembahasan...", "info");
    try {
      const { data, error } = await state.sb.rpc("get_exam_review", {
        p_attempt_id: attemptId,
      });
      if (error) throw error;

      const attempt = data.attempt || {};
      const pkg = getPackageById(attempt.package_id);

      state.review = {
        data,
        pkg,
        filter: "all",
      };

      $("review-package-title").textContent = pkg ? pkg.title : "Hasil Ujian CBT";
      $("review-submitted-at").textContent = `Selesai dikerjakan: ${formatDateTime(attempt.submitted_at || attempt.started_at)}`;
      $("review-total-score").textContent = String(attempt.total_score ?? 0);
      $("review-correct-ratio").textContent = `${attempt.correct_count ?? 0} / ${attempt.total_questions ?? (data.items || []).length}`;

      const badge = $("review-status-badge");
      if (attempt.status === "expired") {
        badge.className = "badge badge-amber";
        badge.textContent = "Waktu Habis";
      } else {
        badge.className = "badge badge-green";
        badge.textContent = "Selesai";
      }

      const subtestWrap = $("review-subtest-grid");
      const subScores = attempt.subtest_scores || {};
      const entries = Object.entries(subScores);
      if (!entries.length) {
        subtestWrap.innerHTML = `<div class="muted">Tidak ada rincian subtes.</div>`;
      } else {
        subtestWrap.innerHTML = entries
          .map(
            ([name, score]) => `
            <div class="subtest-card">
              <span>${esc(name)}</span>
              <strong>${esc(score)}</strong>
            </div>
          `
          )
          .join("");
      }

      document.querySelectorAll("[data-rev-filter]").forEach((p) => {
        p.classList.toggle("active", p.dataset.revFilter === "all");
      });

      renderReviewItems();
      switchView("review");
    } catch (err) {
      showToast(`Gagal membuka pembahasan: ${getErrorMessage(err)}`, "error");
    }
  }

  function renderReviewItems() {
    const listEl = $("review-items-list");
    const items = state.review.data?.items || [];
    const attempt = state.review.data?.attempt || {};
    const filter = state.review.filter;

    const filtered = items.filter((it) => {
      const userAns = String(it.user_answer || "").toUpperCase();
      const correctOpt = String(it.correct_option || "").toUpperCase();
      if (filter === "correct") return userAns && userAns === correctOpt;
      if (filter === "wrong") return userAns && userAns !== correctOpt;
      if (filter === "empty") return !userAns;
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty-state">Tidak ada soal pada filter ini.</div>`;
      return;
    }

    const letters = ["A", "B", "C", "D", "E"];
    listEl.innerHTML = filtered
      .map((it) => {
        const userAns = String(it.user_answer || "").toUpperCase();
        const correctOpt = String(it.correct_option || "").toUpperCase();
        const isCorrect = Boolean(userAns && userAns === correctOpt);
        const isEmpty = !userAns;
        const optScores = it.option_scores && typeof it.option_scores === "object" ? it.option_scores : null;

        let statusBadge = `<span class="badge badge-red">Salah (Jawaban Anda: ${esc(userAns)})</span>`;
        if (isEmpty) statusBadge = `<span class="badge badge-slate">Tidak Dijawab</span>`;
        else if (isCorrect) statusBadge = `<span class="badge badge-green">Benar (${esc(userAns)})</span>`;

        const imgUrl = safeUrl(it.image_url);
        const optionsHtml = letters
          .map((L) => {
            const txt = it[`option_${L.toLowerCase()}`];
            if (txt === null || txt === undefined || String(txt).trim() === "") return "";
            let cls = "review-option";
            if (L === correctOpt) cls += " is-correct";
            else if (L === userAns && userAns !== correctOpt) cls += " is-wrong";

            const scoreTag = optScores && optScores[L] !== undefined
              ? `<span class="badge badge-slate">Poin ${esc(optScores[L])}</span>`
              : L === correctOpt
              ? `<span class="badge badge-green">Kunci</span>`
              : L === userAns
              ? `<span class="badge badge-red">Pilihan Anda</span>`
              : "";

            return `
              <div class="${cls}">
                <div class="review-option-left">
                  <strong>${L}.</strong>
                  <span>${nl2brEsc(txt)}</span>
                </div>
                <div>${scoreTag}</div>
              </div>
            `;
          })
          .join("");

        return `
          <article class="review-item-card">
            <div class="question-header">
              <div class="question-badges">
                <span class="badge badge-indigo">Soal ${esc(it.question_number)}</span>
                <span class="badge badge-slate">${esc(it.subtest || "Umum")}</span>
                ${statusBadge}
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-act="report-review-q"
                data-pkg-id="${esc(attempt.package_id)}"
                data-q-id="${esc(it.question_id)}"
                data-q-num="${esc(it.question_number)}"
              >⚑ Lapor Soal</button>
            </div>

            ${
              imgUrl
                ? `<div class="question-image-wrap"><img src="${esc(imgUrl)}" alt="Gambar soal ${esc(it.question_number)}" data-zoom-src="${esc(imgUrl)}" /></div>`
                : ""
            }

            <div class="question-text">${nl2brEsc(it.question_text || "")}</div>
            <div>${optionsHtml}</div>

            <div class="explanation-box">
              <strong>Pembahasan (Kunci: ${esc(correctOpt || "-")})</strong>
              <p>${it.explanation ? nl2brEsc(it.explanation) : "Pembahasan belum ditambahkan oleh admin."}</p>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ==================== LAPOR SOAL ====================
  function openReportModal(packageId, questionId, questionNumber) {
    state.reportTarget = { packageId, questionId, questionNumber };
    $("report-target-label").textContent = `Laporkan kendala pada Soal No. ${questionNumber || "-"} (salah ketik, gambar buram, atau kunci kurang tepat).`;
    $("report-note").value = "";
    openModal("modal-report");
  }

  async function handleReportSubmit(e) {
    e.preventDefault();
    if (!state.user || !state.reportTarget) return;
    const note = $("report-note").value.trim();
    if (!note) return;

    const btn = $("btn-submit-report");
    btn.disabled = true;
    try {
      const { error } = await state.sb.from("reports").insert({
        user_id: state.user.id,
        package_id: state.reportTarget.packageId,
        question_id: state.reportTarget.questionId,
        note,
        status: "open",
      });
      if (error) throw error;
      closeModal("modal-report");
      showToast("Terima kasih! Laporan soal berhasil dikirim ke admin.", "success");
    } catch (err) {
      showToast(`Gagal mengirim laporan: ${getErrorMessage(err)}`, "error");
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== EVENT BINDING ====================
  function bindEvents() {
    // Navigasi atas
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const view = btn.dataset.view;
        if (view === "dashboard" && !state.user) {
          state.pendingAction = { type: "dashboard" };
          openAuthModal("login", "Masuk ke akun Anda untuk melihat Dashboard Peserta.");
          return;
        }
        switchView(view);
      });
    });

    $("brand-home-link").addEventListener("click", (e) => {
      e.preventDefault();
      switchView("catalog");
    });

    $("btn-open-login").addEventListener("click", () => openAuthModal("login"));
    $("btn-open-register").addEventListener("click", () => openAuthModal("register"));
    $("btn-hero-register").addEventListener("click", () => openAuthModal("register"));
    $("btn-hero-dashboard").addEventListener("click", () => switchView("dashboard"));
    $("btn-goto-catalog").addEventListener("click", () => switchView("catalog"));
    $("btn-refresh-dashboard").addEventListener("click", async () => {
      await Promise.all([loadPackages(), loadUserData()]);
      showToast("Data berhasil diperbarui.", "success");
    });

    $("btn-logout").addEventListener("click", async () => {
      if (!state.sb) return;
      await state.sb.auth.signOut();
      showToast("Anda telah keluar.", "info");
      switchView("catalog");
    });

    $("btn-profile-modal").addEventListener("click", () => {
      if (!state.user) return;
      $("profile-email").value = state.user.email || "";
      $("profile-fullname").value = state.profile?.full_name || "";
      openModal("modal-profile");
    });
    $("profile-form").addEventListener("submit", handleSaveProfile);

    // Auth modal tabs & submit
    document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
      btn.addEventListener("click", () => openAuthModal(btn.dataset.authMode));
    });
    $("auth-form").addEventListener("submit", handleAuthSubmit);
    $("btn-google-login").addEventListener("click", handleGoogleLogin);

    // Katalog filter & search
    $("category-pills").addEventListener("click", (e) => {
      const pill = e.target.closest("[data-cat]");
      if (!pill) return;
      state.selectedCategory = pill.dataset.cat;
      renderCategoryPills();
      renderCatalog();
    });
    $("catalog-search").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderCatalog();
    });

    // Dashboard tabs
    document.querySelectorAll("[data-dash-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchDashTab(btn.dataset.dashTab));
    });

    // Delegasi tombol aksi di katalog, dashboard, dan review
    document.addEventListener("click", (e) => {
      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) {
        closeModal(closeBtn.dataset.closeModal);
        return;
      }

      if (e.target.classList.contains("modal-backdrop")) {
        closeModal(e.target.id);
        return;
      }

      const zoomImg = e.target.closest("[data-zoom-src]");
      if (zoomImg) {
        $("zoomed-image").src = zoomImg.dataset.zoomSrc;
        openModal("modal-image-zoom");
        return;
      }

      const actBtn = e.target.closest("[data-act]");
      if (!actBtn) return;
      const act = actBtn.dataset.act;
      const id = actBtn.dataset.id;

      if (act === "buy-pkg") openCheckoutModal(id);
      else if (act === "start-pkg") startExamFlow(id);
      else if (act === "open-review") openReviewPage(id);
      else if (act === "report-review-q") {
        openReportModal(actBtn.dataset.pkgId, actBtn.dataset.qId, actBtn.dataset.qNum);
      }
    });

    // Checkout events
    document.querySelectorAll("[data-pay-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchPayTab(btn.dataset.payTab));
    });
    $("btn-pay-midtrans").addEventListener("click", handleMidtransPay);
    $("btn-check-order-status").addEventListener("click", handleManualCheckStatus);
    $("qris-manual-form").addEventListener("submit", handleQrisManualSubmit);

    // Exam events
    $("q-options").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-opt]");
      if (!btn || !state.exam.active) return;
      const q = state.exam.questions[state.exam.currentIndex];
      if (!q) return;
      state.exam.answers[q.id] = btn.dataset.opt;
      saveDraftToLocal();
      renderExamQuestion();
      renderExamNavGrid();
    });

    $("chk-ragu").addEventListener("change", (e) => {
      const q = state.exam.questions[state.exam.currentIndex];
      if (!q) return;
      if (e.target.checked) state.exam.ragu[q.id] = true;
      else delete state.exam.ragu[q.id];
      saveDraftToLocal();
      renderExamNavGrid();
    });

    $("btn-prev-q").addEventListener("click", () => {
      if (state.exam.currentIndex > 0) {
        state.exam.currentIndex -= 1;
        saveDraftToLocal();
        renderExamQuestion();
        renderExamNavGrid();
      }
    });

    $("btn-next-q").addEventListener("click", () => {
      if (state.exam.currentIndex < state.exam.questions.length - 1) {
        state.exam.currentIndex += 1;
        saveDraftToLocal();
        renderExamQuestion();
        renderExamNavGrid();
      } else {
        openSubmitExamModal();
      }
    });

    $("exam-nav-grid").addEventListener("click", (e) => {
      const numBtn = e.target.closest("[data-q-idx]");
      if (!numBtn) return;
      state.exam.currentIndex = Number(numBtn.dataset.qIdx);
      saveDraftToLocal();
      renderExamQuestion();
      renderExamNavGrid();
      $("exam-nav-panel").classList.remove("open");
    });

    $("btn-toggle-nav-drawer").addEventListener("click", () => {
      $("exam-nav-panel").classList.toggle("open");
    });
    $("btn-close-nav-drawer").addEventListener("click", () => {
      $("exam-nav-panel").classList.remove("open");
    });

    $("q-image").addEventListener("click", () => {
      const src = $("q-image").src;
      if (src) {
        $("zoomed-image").src = src;
        openModal("modal-image-zoom");
      }
    });

    $("btn-open-submit-modal").addEventListener("click", openSubmitExamModal);
    $("btn-sidebar-submit").addEventListener("click", openSubmitExamModal);
    $("btn-confirm-submit-exam").addEventListener("click", () => submitExamNow(false));

    $("btn-exit-exam").addEventListener("click", () => {
      const ok = window.confirm(
        "Keluar dari tampilan ujian? Tenang, jawaban sementara tersimpan dan Anda bisa melanjutkan selama sisa waktu belum habis."
      );
      if (ok) {
        switchView("dashboard");
        switchDashTab("my-packages");
      }
    });

    $("btn-report-exam-question").addEventListener("click", () => {
      const q = state.exam.questions[state.exam.currentIndex];
      if (!q || !state.exam.pkg) return;
      openReportModal(state.exam.pkg.id, q.id, q.question_number ?? state.exam.currentIndex + 1);
    });

    $("report-form").addEventListener("submit", handleReportSubmit);

    // Review events
    $("btn-back-from-review").addEventListener("click", () => {
      switchView("dashboard");
      switchDashTab("my-history");
    });
    $("btn-retake-from-review").addEventListener("click", () => {
      const pkgId = state.review.data?.attempt?.package_id;
      if (pkgId) startExamFlow(pkgId);
    });
    $("review-filter-pills").addEventListener("click", (e) => {
      const p = e.target.closest("[data-rev-filter]");
      if (!p) return;
      state.review.filter = p.dataset.revFilter;
      document.querySelectorAll("[data-rev-filter]").forEach((el) => {
        el.classList.toggle("active", el === p);
      });
      renderReviewItems();
    });

    // Peringatan jika tutup tab saat sedang ujian
    window.addEventListener("beforeunload", (e) => {
      if (state.exam.active && !state.exam.submitting) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
  }

  // ==================== INISIALISASI ====================
  async function runPendingActionIfAny() {
    if (!state.pendingAction || !state.user) return;
    const act = state.pendingAction;
    state.pendingAction = null;
    if (act.type === "buy") openCheckoutModal(act.packageId);
    else if (act.type === "start") startExamFlow(act.packageId);
    else if (act.type === "dashboard") switchView("dashboard");
  }

  async function init() {
    bindEvents();
    getTrafficSource();

    if (!isSupabaseConfigured()) {
      $("config-warning").classList.remove("hidden");
      $("packages-grid").innerHTML =
        `<div class="empty-state">Silakan isi <code>SUPABASE_PUBLISHABLE_KEY</code> di file <code>config.js</code> terlebih dahulu.</div>`;
      return;
    }

    state.sb = window.supabase.createClient(
      String(CFG.SUPABASE_URL).trim(),
      String(CFG.SUPABASE_PUBLISHABLE_KEY).trim()
    );

    logTrafficOnce();
    ensureMidtransSnapLoaded();

    await Promise.all([loadSiteSettings(), loadPackages()]);

    const {
      data: { session },
    } = await state.sb.auth.getSession();
    state.user = session?.user || null;
    await loadUserData();

    // Pantau perubahan sesi login/logout
    let lastUserId = state.user?.id || null;
    state.sb.auth.onAuthStateChange(async (_event, newSession) => {
      const nextUser = newSession?.user || null;
      const nextId = nextUser?.id || null;
      state.user = nextUser;
      if (nextId !== lastUserId) {
        lastUserId = nextId;
        await loadUserData();
        await runPendingActionIfAny();
      }
    });

    // Buka langsung paket jika ada parameter ?paket=slug
    const slugParam = new URLSearchParams(window.location.search).get("paket");
    if (slugParam) {
      const target = state.packages.find((p) => p.slug === slugParam);
      if (target) {
        if (hasPackageAccess(target)) startExamFlow(target.id);
        else openCheckoutModal(target.id);
      }
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();

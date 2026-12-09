/* ==========================================================================
   CineHub Cinema — Frontend Application Controller (Vanilla ES6+)
   Role-Aware Workspaces (Guest / Customer / Staff / Manager) + Native <dialog>
   ========================================================================== */

(() => {
    "use strict";

    const TOKEN_KEY = "cinehub_session_token";
    const ROLE_LABELS = {
        GUEST: "Khách",
        CUSTOMER: "Khách hàng",
        STAFF: "Nhân viên",
        MANAGER: "Quản lý rạp"
    };
    const DEFAULT_VIEW_BY_ROLE = {
        GUEST: "view-movies",
        CUSTOMER: "view-movies",
        STAFF: "view-pos",
        MANAGER: "view-dashboard"
    };
    const PAYMENT_LABELS = {
        VIETQR: "VietQR",
        E_WALLET: "Ví điện tử",
        CARD: "Thẻ quốc tế / POS",
        CASH: "Tiền mặt"
    };
    const STATUS_LABELS = {
        SHOWING: "Đang chiếu",
        COMING_SOON: "Sắp chiếu",
        ENDED: "Ngừng chiếu",
        AVAILABLE: "Đang bán",
        OUT_OF_STOCK: "Hết hàng",
        DISCONTINUED: "Ngừng bán",
        ISSUED: "Hiệu lực",
        CHECKED_IN: "Đã soát",
        CANCELLED: "Đã hủy",
        PAID: "Đã thanh toán",
        REFUNDED: "Đã hoàn tiền",
        ACTIVE: "Hoạt động",
        LOCKED: "Đã khóa"
    };

    const state = {
        token: localStorage.getItem(TOKEN_KEY) || "",
        user: null,
        activeView: "view-movies",

        movies: [],
        allMovies: [],
        auditoriums: [],
        showtimes: [],
        combos: [],
        activeCombos: [],
        tickets: [],
        myInvoices: [],
        dashboardReport: null,
        users: [],

        // Online booking flow (dedicated view + 3 steps)
        heroMovieId: null,
        detailMovieId: null,
        bookingMovieId: null,
        bookingStep: 1,
        bookingDateFilter: "ALL",
        selectedShowtimeId: null,
        seatMap: [],
        selectedSeatIds: new Set(),
        heldSeatIds: new Set(),
        holdExpiresAt: null,
        holdTimerHandle: null,
        bookingCombos: {},

        // POS flow (3 steps)
        posStep: 1,
        posShowtimeId: null,
        posSeatMap: [],
        posSelectedSeatIds: new Set(),
        posCombos: {},

        // Pending post-auth action
        pendingAuthAction: null,
        confirmResolver: null
    };

    /* ==================== UTILITIES ==================== */
    const $ = (id) => document.getElementById(id);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    function esc(str) {
        return String(str == null ? "" : str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function fmtVnd(num) {
        const val = Math.round(Number(num) || 0);
        return val.toLocaleString("vi-VN") + " ₫";
    }

    function fmtDateTimeVi(ts) {
        if (!ts || ts.length < 16) return ts || "—";
        const y = ts.slice(0, 4), m = ts.slice(5, 7), d = ts.slice(8, 10), hm = ts.slice(11, 16);
        return `${d}/${m}/${y} · ${hm}`;
    }

    function fmtTimeOnly(ts) {
        return ts && ts.length >= 16 ? ts.slice(11, 16) : "--:--";
    }

    function fmtDateVi(isoDate) {
        if (!isoDate || isoDate.length < 10) return isoDate || "—";
        return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
    }

    function todayIso() {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }

    function initialsOf(name) {
        const clean = String(name || "CH").replace(/\([^)]*\)/g, "").trim();
        const parts = clean.split(/\s+/).filter(Boolean);
        if (parts.length === 0) return "CH";
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function showToast(message, type = "info") {
        const stack = $("toast-container");
        if (!stack) return;
        const item = document.createElement("div");
        item.className = `toast-item is-${type}`;
        item.textContent = message;
        stack.appendChild(item);
        setTimeout(() => {
            item.style.opacity = "0";
            item.style.transition = "opacity 0.2s ease";
            setTimeout(() => item.remove(), 220);
        }, 4200);
    }

    async function apiFetch(url, options = {}) {
        const headers = Object.assign({ "Accept": "application/json" }, options.headers || {});
        if (state.token) {
            headers["Authorization"] = `Bearer ${state.token}`;
        }
        if (options.body && typeof options.body === "object") {
            headers["Content-Type"] = "application/json; charset=UTF-8";
            options = Object.assign({}, options, { body: JSON.stringify(options.body), headers });
        } else {
            options = Object.assign({}, options, { headers });
        }
        const resp = await fetch(url, options);
        const text = await resp.text();
        let data;
        try {
            data = text ? JSON.parse(text) : {};
        } catch {
            data = { success: false, message: text || "Phản hồi máy chủ không hợp lệ." };
        }
        if (resp.status === 401 && state.token && !url.includes("/api/auth/login")) {
            clearSession();
            showToast("Phiên làm việc đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.", "warning");
        }
        return { status: resp.status, ok: resp.ok, data };
    }

    function setSession(token, user, options = {}) {
        state.token = token || "";
        state.user = user || null;
        if (state.token) {
            localStorage.setItem(TOKEN_KEY, state.token);
        } else {
            localStorage.removeItem(TOKEN_KEY);
        }
        syncAuthUI(options);
    }

    function clearSession() {
        state.token = "";
        state.user = null;
        localStorage.removeItem(TOKEN_KEY);
        stopHoldTimer();
        state.heldSeatIds.clear();
        state.selectedSeatIds.clear();
        state.bookingStep = 1;
        state.posStep = 1;
        syncAuthUI();
        navigateTo(DEFAULT_VIEW_BY_ROLE.GUEST);
    }

    function currentRole() {
        return state.user && state.user.role ? state.user.role.toUpperCase() : "GUEST";
    }

    function validateForm(form) {
        form.classList.add("was-submitted");
        if (!form.checkValidity()) {
            const firstInvalid = form.querySelector(":invalid");
            if (firstInvalid) firstInvalid.focus();
            return false;
        }
        return true;
    }

    /* ==================== NATIVE <dialog> HELPERS ==================== */
    function openDialog(id) {
        const dlg = $(id);
        if (dlg && !dlg.open) dlg.showModal();
    }

    function closeDialog(id) {
        const dlg = $(id);
        if (dlg && dlg.open) dlg.close();
    }

    function confirmDialog(title, message, okLabel = "Xác nhận") {
        $("confirm-modal-title").textContent = title;
        $("confirm-modal-message").textContent = message;
        $("btn-confirm-ok").textContent = okLabel;
        openDialog("confirm-modal");
        return new Promise((resolve) => {
            state.confirmResolver = resolve;
        });
    }

    function resolveConfirm(answer) {
        closeDialog("confirm-modal");
        if (state.confirmResolver) {
            const fn = state.confirmResolver;
            state.confirmResolver = null;
            fn(answer);
        }
    }

    /* ==================== QR RENDERER (CDN + DETERMINISTIC SVG FALLBACK) ==================== */
    function renderQrInto(container, payload) {
        container.innerHTML = "";
        if (window.QRCode) {
            try {
                new window.QRCode(container, {
                    text: payload,
                    width: 128,
                    height: 128,
                    colorDark: "#090C12",
                    colorLight: "#FFFFFF",
                    correctLevel: window.QRCode.CorrectLevel.M
                });
                return;
            } catch {
                // fallback below
            }
        }
        // Deterministic 21x21 QR-like visual matrix fallback when offline
        const size = 21;
        let hash = 2166136261;
        for (let i = 0; i < payload.length; i++) {
            hash ^= payload.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        const cells = [];
        const isFinder = (r, c) =>
            (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                let on = false;
                if (isFinder(r, c)) {
                    const lr = r < 7 ? r : r - (size - 7);
                    const lc = c < 7 ? c : c - (size - 7);
                    on = lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
                } else {
                    hash ^= (r * 31 + c * 17);
                    hash = Math.imul(hash, 2654435761);
                    on = ((hash >>> 24) & 1) === 1;
                }
                if (on) cells.push(`<rect x="${c}" y="${r}" width="1" height="1"/>`);
            }
        }
        container.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="128" height="128" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><g fill="#090C12">${cells.join("")}</g></svg>`;
    }

    /* ==================== ROLE-AWARE NAVIGATION ==================== */
    function syncAuthUI(options = {}) {
        const role = currentRole();
        const isAuth = Boolean(state.user);

        $("guest-actions").hidden = isAuth;
        $("user-menu").hidden = !isAuth;

        if (isAuth) {
            $("header-user-avatar").textContent = initialsOf(state.user.fullName);
            $("header-user-name").textContent = state.user.fullName;
            $("header-user-role").textContent = ROLE_LABELS[role] || role;
            if (!$("cust-name-input").value) $("cust-name-input").value = state.user.fullName || "";
            if (!$("cust-phone-input").value) $("cust-phone-input").value = state.user.phone || "";
            syncProfileForm();
        }

        $$("#primary-nav .nav-link").forEach((btn) => {
            const allowed = (btn.dataset.roles || "").split(",").map((r) => r.trim());
            btn.hidden = !allowed.includes(role);
        });

        // Verify active view is still allowed for current role (skip when caller will navigate explicitly)
        if (options.autoNavigate !== false) {
            const allowedViews = $$("#primary-nav .nav-link:not([hidden])").map((b) => b.dataset.view);
            if (role === "GUEST" || role === "CUSTOMER") allowedViews.push("view-booking");
            if (isAuth) allowedViews.push("view-profile");
            if (!allowedViews.includes(state.activeView)) {
                navigateTo(DEFAULT_VIEW_BY_ROLE[role] || "view-movies", { skipHistory: true });
            }
        }
    }

    function runViewTransition(domUpdate, focusEl = null, instant = false) {
        const applyFocus = () => {
            if (focusEl && typeof focusEl.focus === "function") {
                focusEl.focus({ preventScroll: true });
            }
        };
        if (instant || !document.startViewTransition) {
            domUpdate();
            applyFocus();
            return;
        }
        try {
            const transition = document.startViewTransition(() => {
                domUpdate();
            });
            transition.finished.finally(applyFocus);
        } catch {
            domUpdate();
            applyFocus();
        }
    }

    function getSelectedRadioValue(name, fallback) {
        const checked = document.querySelector(`input[name="${name}"]:checked`);
        return checked ? checked.value : fallback;
    }

    function navigateTo(viewId, options = {}) {
        const target = $(viewId);
        if (!target) return;
        const prevView = state.activeView;
        state.activeView = viewId;

        const updateDom = () => {
            $$(".app-view").forEach((sec) => {
                const active = sec.id === viewId;
                sec.hidden = !active;
                sec.classList.toggle("is-active", active);
            });

            // Highlight "Phim & Đặt vé" when inside the dedicated booking page
            const navMatchView = viewId === "view-booking" ? "view-movies" : viewId;
            $$("#primary-nav .nav-link").forEach((btn) => {
                const active = btn.dataset.view === navMatchView;
                btn.classList.toggle("is-active", active);
                if (active) btn.setAttribute("aria-current", "page");
                else btn.removeAttribute("aria-current");
            });

            $("primary-nav").classList.remove("is-open");
            $("btn-nav-toggle").setAttribute("aria-expanded", "false");
            window.scrollTo({ top: 0, behavior: "instant" });
        };

        const focusTarget = viewId === "view-booking" ? $("booking-heading")
            : viewId === "view-pos" ? $("pos-heading") : null;
        runViewTransition(updateDom, focusTarget, options.instant || prevView === viewId);

        // Sync browser history hash for dedicated booking page
        if (!options.skipHistory) {
            const nextHash = options.pushHash || (viewId === "view-movies" ? "#home" : `#${viewId.replace("view-", "")}`);
            if (window.location.hash !== nextHash) {
                history.pushState({ viewId, bookingMovieId: state.bookingMovieId }, "", nextHash);
            }
        }

        // Trigger fresh data loading per view
        if (viewId === "view-movies") {
            loadPublicCatalog();
        } else if (viewId === "view-my-tickets") {
            loadMyTicketsAndInvoices();
        } else if (viewId === "view-dashboard") {
            loadDashboardReport();
        } else if (viewId === "view-pos") {
            loadPosWorkspace();
        } else if (viewId === "view-checkin") {
            loadAllTickets();
            setTimeout(() => $("qr-code-input")?.focus(), 80);
        } else if (viewId === "view-schedule") {
            loadScheduleWorkspace();
        } else if (viewId === "view-combos") {
            loadCombosAdmin();
        } else if (viewId === "view-users") {
            loadUsersAdmin();
        } else if (viewId === "view-profile") {
            syncProfileForm();
        }
    }

    /* ==================== AUTH MODAL (LOGIN & REGISTER) ==================== */
    function openAuthModal(mode = "login", notice = "", onSuccess = null) {
        state.pendingAuthAction = onSuccess;
        switchAuthMode(mode);
        const noticeEl = $("auth-context-notice");
        if (notice) {
            noticeEl.textContent = notice;
            noticeEl.hidden = false;
        } else {
            noticeEl.hidden = true;
        }
        $("login-error-banner").hidden = true;
        $("register-error-banner").hidden = true;
        openDialog("auth-modal");
    }

    function switchAuthMode(mode) {
        const isLogin = mode === "login";
        $("auth-tab-login").classList.toggle("is-active", isLogin);
        $("auth-tab-login").setAttribute("aria-selected", String(isLogin));
        $("auth-tab-register").classList.toggle("is-active", !isLogin);
        $("auth-tab-register").setAttribute("aria-selected", String(!isLogin));
        $("login-dialog-form").hidden = !isLogin;
        $("register-dialog-form").hidden = isLogin;
        $("auth-modal-title").textContent = isLogin ? "Đăng nhập CineHub" : "Đăng ký tài khoản thành viên";
    }

    async function handleLoginSubmit(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const errBox = $("login-error-banner");
        errBox.hidden = true;

        const { data } = await apiFetch("/api/auth/login", {
            method: "POST",
            body: {
                username: $("login-username-input").value.trim(),
                password: $("login-password-input").value
            }
        });
        if (!data.success) {
            errBox.textContent = data.message || "Đăng nhập thất bại.";
            errBox.hidden = false;
            return;
        }

        setSession(data.token, data.user, { autoNavigate: false });
        form.reset();
        form.classList.remove("was-submitted");
        closeDialog("auth-modal");
        showToast(data.message || `Xin chào ${data.user.fullName}!`, "success");

        const pending = state.pendingAuthAction;
        state.pendingAuthAction = null;
        if (pending && currentRole() === "CUSTOMER") {
            pending();
        } else if (currentRole() === "CUSTOMER" && state.activeView === "view-booking") {
            refreshBookingSeatMap();
        } else {
            navigateTo(DEFAULT_VIEW_BY_ROLE[currentRole()] || "view-movies");
        }
    }

    async function handleRegisterSubmit(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const errBox = $("register-error-banner");
        errBox.hidden = true;

        const { data } = await apiFetch("/api/auth/register", {
            method: "POST",
            body: {
                fullName: $("reg-fullname").value.trim(),
                username: $("reg-username").value.trim(),
                phone: $("reg-phone").value.trim(),
                email: $("reg-email").value.trim(),
                password: $("reg-password").value
            }
        });
        if (!data.success) {
            errBox.textContent = data.message || "Đăng ký không thành công.";
            errBox.hidden = false;
            return;
        }

        setSession(data.token, data.user, { autoNavigate: false });
        form.reset();
        form.classList.remove("was-submitted");
        closeDialog("auth-modal");
        showToast(data.message || "Đăng ký tài khoản thành công!", "success");

        const pending = state.pendingAuthAction;
        state.pendingAuthAction = null;
        if (pending) pending();
        else if (state.activeView === "view-booking") refreshBookingSeatMap();
        else navigateTo("view-movies");
    }

    async function handleLogout() {
        await apiFetch("/api/auth/logout", { method: "POST" });
        clearSession();
        showToast("Đã đăng xuất an toàn.", "info");
    }

    /* ==================== PUBLIC CATALOG & ONLINE BOOKING ==================== */
    async function loadPublicCatalog() {
        const kw = $("search-movie-kw")?.value.trim() || "";
        const st = $("filter-movie-status")?.value || "SHOWING";
        const [mRes, allMRes, sRes, cRes] = await Promise.all([
            apiFetch(`/api/movies?keyword=${encodeURIComponent(kw)}&status=${encodeURIComponent(st)}`),
            apiFetch("/api/movies?status=ALL"),
            apiFetch("/api/showtimes"),
            apiFetch("/api/combos?activeOnly=true")
        ]);
        state.movies = Array.isArray(mRes.data) ? mRes.data : [];
        state.allMovies = Array.isArray(allMRes.data) ? allMRes.data : [];
        state.showtimes = Array.isArray(sRes.data) ? sRes.data : [];
        state.activeCombos = Array.isArray(cRes.data) ? cRes.data : [];

        renderHeroSpotlight();
        renderMovieCatalog();
        renderBookingCombos();
        if (state.bookingMovieId) {
            renderBookingShowtimes();
        }
    }

    function renderHeroSpotlight() {
        const showing = state.allMovies.filter((m) => m.status === "SHOWING");
        const featured = showing[0] || state.allMovies[0];
        if (!featured) return;
        state.heroMovieId = featured.movieId;
        $("hero-movie-title").textContent = featured.title;
        $("hero-age-rating").textContent = featured.ageRating || "P";
        $("hero-duration").textContent = `${featured.durationMinutes} phút`;
        $("hero-movie-genre").textContent = `${featured.genre} · Đạo diễn ${featured.director || "Đang cập nhật"}`;
        $("hero-movie-desc").textContent = featured.description || "Đặt vé trực tuyến dễ dàng, chọn ghế thời gian thực tại CineHub.";
        $("hero-poster-img").src = featured.posterUrl || "/posters/default.svg";
        $("hero-poster-img").alt = `Áp phích phim ${featured.title}`;
    }

    function renderMovieCatalog() {
        const grid = $("movies-grid");
        if (!state.movies.length) {
            grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Không tìm thấy bộ phim phù hợp với bộ lọc hiện tại.</div>`;
            return;
        }
        grid.innerHTML = state.movies.map((m) => {
            const count = state.showtimes.filter((s) => s.movieId === m.movieId).length;
            const statusText = m.status === "COMING_SOON"
                ? `Khởi chiếu ${fmtDateVi(m.releaseDate)}`
                : count > 0 ? `${count} suất chiếu đang mở` : "Chưa có suất chiếu";
            const statusCls = m.status === "COMING_SOON" || count === 0 ? "is-soon" : "";
            const ratingCls = `rating-${esc(m.ageRating || "P")}`;
            const poster = esc(m.posterUrl || "/posters/default.svg");
            return `
                <article class="movie-card">
                    <div class="movie-poster-wrap">
                        <img src="${poster}" alt="Áp phích ${esc(m.title)}" loading="lazy" width="400" height="600">
                        ${m.status === "COMING_SOON" ? `<div class="poster-badges"><span></span><span class="badge badge-gold">Sắp chiếu</span></div>` : ""}
                    </div>
                    <div class="movie-card-body">
                        <h3 class="movie-card-title" title="${esc(m.title)}">${esc(m.title)}</h3>
                        <p class="movie-card-meta">${esc(m.ageRating || "P")} · ${esc(m.genre)} · ${m.durationMinutes} phút</p>
                        <p class="movie-card-showcount ${statusCls}">${esc(statusText)}</p>
                        <div class="movie-card-actions">
                            <button type="button" class="btn btn-primary btn-sm" data-book-movie="${m.movieId}" ${count === 0 ? "disabled" : ""}>
                                ${count > 0 ? "Đặt vé" : "Sắp mở bán"}
                            </button>
                            <button type="button" class="btn btn-secondary btn-sm" data-detail-movie="${m.movieId}">Chi tiết</button>
                        </div>
                    </div>
                </article>`;
        }).join("");
    }

    function openMovieDetail(movieId) {
        const m = state.allMovies.find((x) => x.movieId === Number(movieId));
        if (!m) return;
        state.detailMovieId = m.movieId;
        const count = state.showtimes.filter((s) => s.movieId === m.movieId).length;
        $("movie-detail-title").textContent = m.title;
        $("movie-detail-body").innerHTML = `
            <div class="detail-grid">
                <div class="detail-poster">
                    <img src="${esc(m.posterUrl || "/posters/default.svg")}" alt="${esc(m.title)}">
                </div>
                <div>
                    <div class="hero-eyebrow">
                        <span class="badge ${m.status === "SHOWING" ? "badge-emerald" : "badge-gold"}">${esc(STATUS_LABELS[m.status] || m.status)}</span>
                        <span class="hero-meta-pill">${esc(m.ageRating)}</span>
                        <span class="hero-meta-text">${m.durationMinutes} phút</span>
                    </div>
                    <p style="margin:0 0 12px;color:var(--text-secondary)">${esc(m.description || "Đang cập nhật nội dung phim.")}</p>
                    <ul class="detail-meta-list">
                        <li><strong>Thể loại:</strong> ${esc(m.genre)}</li>
                        <li><strong>Đạo diễn:</strong> ${esc(m.director || "Đang cập nhật")}</li>
                        <li><strong>Diễn viên:</strong> ${esc(m.castList || "Đang cập nhật")}</li>
                        <li><strong>Khởi chiếu:</strong> ${fmtDateVi(m.releaseDate)}</li>
                        <li><strong>Suất chiếu hiện có:</strong> ${count} suất đang mở bán</li>
                    </ul>
                </div>
            </div>`;
        const bookBtn = $("btn-detail-book");
        bookBtn.disabled = count === 0;
        bookBtn.textContent = count > 0 ? "Chọn suất & Đặt vé" : "Chưa mở suất chiếu";
        openDialog("movie-detail-modal");
    }

    async function openBookingForMovie(movieId, options = {}) {
        let m = state.allMovies.find((x) => x.movieId === Number(movieId));
        if (!m) {
            await loadPublicCatalog();
            m = state.allMovies.find((x) => x.movieId === Number(movieId));
        }
        if (!m) return;

        // Ensure fresh showtimes & combos when entering dedicated booking page
        if (!state.showtimes.length || !state.activeCombos.length) {
            const [sRes, cRes] = await Promise.all([
                apiFetch("/api/showtimes"),
                apiFetch("/api/combos?activeOnly=true")
            ]);
            state.showtimes = Array.isArray(sRes.data) ? sRes.data : [];
            state.activeCombos = Array.isArray(cRes.data) ? cRes.data : [];
        }

        state.bookingMovieId = m.movieId;
        state.bookingStep = 1;
        state.bookingDateFilter = "ALL";
        state.selectedSeatIds.clear();
        state.heldSeatIds.clear();
        state.bookingCombos = {};
        stopHoldTimer();

        $("booking-poster-thumb").src = m.posterUrl || "/posters/default.svg";
        $("booking-heading").textContent = m.title;
        $("booking-movie-meta").textContent = `${m.genre} · ${m.durationMinutes} phút · Phân loại ${m.ageRating}`;
        $("rail-booking-movie").textContent = m.title;

        if (state.user) {
            $("cust-name-input").value = state.user.fullName || "";
            $("cust-phone-input").value = state.user.phone || "";
        }

        renderBookingShowtimes();
        renderBookingCombos();
        setBookingStep(1, { focus: false, instant: true });
        navigateTo("view-booking", {
            pushHash: `#booking/${m.movieId}`,
            skipHistory: Boolean(options.skipHistory)
        });

        const movieShows = state.showtimes.filter((s) => s.movieId === m.movieId);
        if (movieShows.length) {
            await selectBookingShowtime(movieShows[0].showtimeId);
        } else {
            state.selectedShowtimeId = null;
            $("seat-grid-container").innerHTML = `<p class="muted-text">Phim này hiện chưa có suất chiếu mở bán.</p>`;
            updateBookingSummary();
        }
    }

    function setBookingStep(step, options = {}) {
        const clamped = Math.max(1, Math.min(3, Number(step) || 1));
        state.bookingStep = clamped;

        const updateDom = () => {
            [1, 2, 3].forEach((n) => {
                const panel = $(`booking-step-${n}`);
                if (panel) panel.hidden = n !== clamped;
            });
            $$("#booking-stepper .step-item").forEach((li) => {
                const n = Number(li.dataset.stepItem);
                const btn = li.querySelector(".step-btn");
                li.classList.toggle("is-active", n === clamped);
                li.classList.toggle("is-done", n < clamped);
                if (btn) {
                    if (n === clamped) btn.setAttribute("aria-current", "step");
                    else btn.removeAttribute("aria-current");
                }
            });
            $("booking-step-badge").textContent = `Bước ${clamped} / 3`;
            if (clamped === 3) renderOnlineReviewSummary();
            updateBookingSummary();
            if (!options.keepScroll) {
                window.scrollTo({ top: 0, behavior: "smooth" });
            }
        };

        const focusTarget = options.focus === false ? null
            : clamped === 2 ? $("booking-step2-heading")
            : clamped === 3 ? $("booking-step3-heading")
            : $("booking-heading");
        runViewTransition(updateDom, focusTarget, Boolean(options.instant));
    }

    async function advanceOnlineToStep(targetStep) {
        if (targetStep === 1) {
            setBookingStep(1, { focus: true });
            return;
        }
        const ids = Array.from(state.selectedSeatIds);
        if (!ids.length) {
            showToast("Vui lòng chọn ít nhất 1 ghế trước khi tiếp tục.", "warning");
            return;
        }
        // Require login before holding seats & moving to F&B / Payment
        if (!state.user) {
            openAuthModal(
                "login",
                "Đăng nhập hoặc đăng ký tài khoản để hệ thống giữ ghế 5 phút và tiếp tục chọn bắp nước / thanh toán.",
                () => advanceOnlineToStep(targetStep)
            );
            return;
        }
        // Ensure seats are actively held (BR03) before moving beyond Step 1
        const allHeld = ids.every((id) => state.heldSeatIds.has(id));
        if (!allHeld) {
            const holdRes = await apiFetch("/api/booking/hold", {
                method: "POST",
                body: { showtimeId: state.selectedShowtimeId, seatIds: ids.join(",") }
            });
            if (!holdRes.data.success) {
                showToast(holdRes.data.message || "Không thể giữ ghế đã chọn.", "error");
                await refreshBookingSeatMap();
                return;
            }
            showToast(holdRes.data.message || "Đã giữ ghế 5 phút.", "success");
            await refreshBookingSeatMap();
        }
        if (state.user) {
            if (!$("cust-name-input").value) $("cust-name-input").value = state.user.fullName || "";
            if (!$("cust-phone-input").value) $("cust-phone-input").value = state.user.phone || "";
        }
        setBookingStep(targetStep, { focus: true });
    }

    function renderOnlineReviewSummary() {
        const box = $("online-review-summary");
        if (!box) return;
        const m = state.allMovies.find((x) => x.movieId === state.bookingMovieId);
        const st = state.showtimes.find((x) => x.showtimeId === state.selectedShowtimeId);
        const { chosen, comboItems } = computeTotals(state.seatMap, state.selectedSeatIds, state.bookingCombos);
        const comboText = comboItems.length
            ? comboItems.map((it) => `${it.qty}× ${it.name}`).join(", ")
            : "Không chọn bắp nước";
        box.innerHTML = `
            <div>
                <span class="review-cell-label">Phim &amp; Suất chiếu</span>
                <span class="review-cell-val">${esc(m ? m.title : "—")}<br><span class="muted-text">${st ? `${esc(st.auditoriumName)} · ${fmtDateTimeVi(st.startTime)}` : "—"}</span></span>
            </div>
            <div>
                <span class="review-cell-label">Ghế đã giữ (${chosen.length})</span>
                <span class="review-cell-val" style="color:var(--accent-gold)">${chosen.length ? esc(chosen.map((s) => `${s.seatCode} (${s.seatType})`).join(", ")) : "—"}</span>
            </div>
            <div>
                <span class="review-cell-label">Combo Bắp nước</span>
                <span class="review-cell-val">${esc(comboText)}</span>
            </div>`;
    }

    function renderBookingShowtimes() {
        const movieShows = state.showtimes.filter((s) => s.movieId === state.bookingMovieId);
        const dates = [...new Set(movieShows.map((s) => (s.startTime || "").slice(0, 10)).filter(Boolean))];

        const dateWrap = $("booking-date-pills");
        dateWrap.innerHTML = [
            `<button type="button" class="pill-btn ${state.bookingDateFilter === "ALL" ? "is-active" : ""}" data-booking-date="ALL">Tất cả ngày</button>`,
            ...dates.map((d) => `<button type="button" class="pill-btn ${state.bookingDateFilter === d ? "is-active" : ""}" data-booking-date="${d}">${fmtDateVi(d)}</button>`)
        ].join("");

        const filtered = state.bookingDateFilter === "ALL"
            ? movieShows
            : movieShows.filter((s) => (s.startTime || "").startsWith(state.bookingDateFilter));

        const list = $("booking-showtimes-list");
        if (!filtered.length) {
            list.innerHTML = `<p class="muted-text">Chưa có suất chiếu cho ngày đã chọn.</p>`;
            return;
        }
        list.innerHTML = filtered.map((s) => `
            <button type="button" class="showtime-card-btn ${s.showtimeId === state.selectedShowtimeId ? "is-active" : ""}" data-select-showtime="${s.showtimeId}">
                <span class="st-time">${fmtTimeOnly(s.startTime)}</span>
                <span class="st-room">${esc(s.auditoriumName)}</span>
                <span class="st-foot">
                    <span>${fmtDateVi((s.startTime || "").slice(0, 10))} · ${fmtVnd(s.basePrice)}</span>
                    <span class="st-avail">${s.availableSeats}/${s.totalSeats} ghế</span>
                </span>
            </button>`).join("");
    }

    async function selectBookingShowtime(showtimeId) {
        state.selectedShowtimeId = Number(showtimeId);
        state.selectedSeatIds.clear();
        state.heldSeatIds.clear();
        stopHoldTimer();
        renderBookingShowtimes();

        const st = state.showtimes.find((x) => x.showtimeId === state.selectedShowtimeId);
        if (st) {
            $("selected-showtime-meta").textContent = `${st.auditoriumName} (${st.roomType}) · ${fmtDateTimeVi(st.startTime)}`;
            $("legend-price-STANDARD").textContent = fmtVnd(st.basePrice);
            $("legend-price-VIP").textContent = fmtVnd(st.basePrice + 20000);
            $("legend-price-COUPLE").textContent = fmtVnd(Math.round((st.basePrice * 2.2) / 1000) * 1000);
        }
        await refreshBookingSeatMap();
    }

    async function refreshBookingSeatMap() {
        if (!state.selectedShowtimeId) return;
        const { data } = await apiFetch(`/api/booking/seats?showtimeId=${state.selectedShowtimeId}`);
        state.seatMap = Array.isArray(data) ? data : [];

        // Detect any seats currently held by logged-in user
        state.heldSeatIds.clear();
        let earliestExpiry = null;
        if (state.user) {
            state.seatMap.forEach((s) => {
                if (s.status === "HELD" && s.heldByUserId === state.user.userId) {
                    state.heldSeatIds.add(s.showtimeSeatId);
                    state.selectedSeatIds.add(s.showtimeSeatId);
                    if (s.lockedUntil && (!earliestExpiry || s.lockedUntil < earliestExpiry)) {
                        earliestExpiry = s.lockedUntil;
                    }
                }
            });
        }
        if (earliestExpiry && state.heldSeatIds.size > 0) {
            startHoldTimer(earliestExpiry);
        } else {
            stopHoldTimer();
        }
        renderSeatGrid($("seat-grid-container"), state.seatMap, state.selectedSeatIds, false);
        updateBookingSummary();
    }

    function renderSeatGrid(container, seats, selectedSet, isPos) {
        if (!seats.length) {
            container.innerHTML = `<p class="muted-text">Chưa có dữ liệu sơ đồ ghế.</p>`;
            return;
        }
        const byRow = new Map();
        seats.forEach((s) => {
            if (!byRow.has(s.rowLabel)) byRow.set(s.rowLabel, []);
            byRow.get(s.rowLabel).push(s);
        });

        const myId = state.user ? state.user.userId : -1;
        let html = "";
        byRow.forEach((rowSeats, rowLabel) => {
            html += `<div class="seat-row"><span class="seat-row-label" aria-hidden="true">${esc(rowLabel)}</span>`;
            rowSeats.forEach((s) => {
                const isBooked = s.status === "BOOKED";
                const isHeldMe = s.status === "HELD" && s.heldByUserId === myId && !isPos;
                const isHeldOther = s.status === "HELD" && !isHeldMe;
                const isSelected = selectedSet.has(s.showtimeSeatId);
                const disabled = isBooked || isHeldOther;

                const cls = ["seat-btn", `tier-${s.seatType}`];
                if (isBooked) cls.push("is-booked");
                else if (isHeldOther) cls.push("is-held-other");
                else if (isHeldMe) cls.push("is-held-me");
                else if (isSelected) cls.push("is-selected");

                const stateText = isBooked ? "Đã bán"
                    : isHeldOther ? "Đang được người khác giữ"
                    : isHeldMe ? "Đang giữ cho bạn"
                    : isSelected ? "Đang chọn" : "Còn trống";
                const title = `Ghế ${s.seatCode} (${s.seatType}) · ${fmtVnd(s.finalPrice)} · ${stateText}`;
                html += `<button type="button" class="${cls.join(" ")}" data-seat-id="${s.showtimeSeatId}" data-pos="${isPos ? "1" : "0"}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${isSelected ? "true" : "false"}" ${disabled ? "disabled" : ""}>${esc(s.seatCode)}</button>`;
            });
            html += `<span class="seat-row-label" aria-hidden="true">${esc(rowLabel)}</span></div>`;
        });
        container.innerHTML = html;
    }

    function toggleOnlineSeat(seatId) {
        const seat = state.seatMap.find((s) => s.showtimeSeatId === seatId);
        if (!seat) return;
        if (state.heldSeatIds.has(seatId)) {
            showToast(`Ghế ${seat.seatCode} đang được giữ. Nhấn "Hủy giữ" nếu bạn muốn đổi ghế.`, "info");
            return;
        }
        if (state.selectedSeatIds.has(seatId)) {
            state.selectedSeatIds.delete(seatId);
        } else {
            if (state.selectedSeatIds.size >= 8) {
                showToast("Mỗi giao dịch được chọn tối đa 8 ghế.", "warning");
                return;
            }
            state.selectedSeatIds.add(seatId);
        }
        renderSeatGrid($("seat-grid-container"), state.seatMap, state.selectedSeatIds, false);
        updateBookingSummary();
    }

    function renderBookingCombos() {
        renderComboCardsGrid($("booking-combo-grid"), state.bookingCombos, "online");
    }

    function renderComboCardsGrid(container, qtyMap, scope) {
        if (!container) return;
        if (!state.activeCombos.length) {
            container.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Hiện chưa có combo bắp nước khả dụng.</div>`;
            return;
        }
        container.innerHTML = state.activeCombos.map((c) => {
            const qty = qtyMap[c.comboId] || 0;
            const pickedCls = qty > 0 ? " is-picked" : "";
            const subLine = qty > 0 ? `Thành tiền: ${fmtVnd(c.price * qty)}` : `Còn ${c.stockQuantity} suất`;
            return `
                <article class="combo-card${pickedCls}">
                    <div class="combo-card-top">
                        <div>
                            <span class="badge badge-gold">${esc(c.comboCode || "F&B")}</span>
                            <h3 class="combo-card-title">${esc(c.name)}</h3>
                        </div>
                        <span class="badge ${c.stockQuantity > 10 ? "badge-emerald" : "badge-muted"}">Còn ${c.stockQuantity}</span>
                    </div>
                    <p class="combo-card-items">${esc(c.itemsIncluded || "")}</p>
                    ${c.description ? `<p class="combo-card-desc">${esc(c.description)}</p>` : ""}
                    <div class="combo-card-foot">
                        <div>
                            <span class="combo-card-price">${fmtVnd(c.price)}</span>
                            <span class="combo-card-sub">${esc(subLine)}</span>
                        </div>
                        <div class="qty-stepper">
                            <button type="button" class="qty-btn" data-combo-step="${scope}:${c.comboId}:-1" aria-label="Giảm ${esc(c.name)}" ${qty <= 0 ? "disabled" : ""}>−</button>
                            <span class="qty-val mono">${qty}</span>
                            <button type="button" class="qty-btn" data-combo-step="${scope}:${c.comboId}:1" aria-label="Tăng ${esc(c.name)}" ${qty >= c.stockQuantity ? "disabled" : ""}>+</button>
                        </div>
                    </div>
                </article>`;
        }).join("");
    }

    function renderRailComboList(ul, comboItems) {
        if (!ul) return;
        if (!comboItems.length) {
            ul.innerHTML = `<li class="muted-text">Chưa chọn combo bắp nước.</li>`;
            return;
        }
        ul.innerHTML = comboItems.map((it) => `
            <li class="rail-item-row">
                <span><strong>${it.qty}×</strong> ${esc(it.name)}</span>
                <strong class="mono">${fmtVnd(it.subtotal)}</strong>
            </li>`).join("");
    }

    function computeTotals(seats, selectedSet, comboQtyMap) {
        const chosen = seats.filter((s) => selectedSet.has(s.showtimeSeatId));
        const seatTotal = chosen.reduce((acc, s) => acc + (Number(s.finalPrice) || 0), 0);
        let comboTotal = 0;
        const specParts = [];
        const comboItems = [];
        Object.entries(comboQtyMap).forEach(([cid, qty]) => {
            const q = Number(qty) || 0;
            if (q > 0) {
                const c = state.activeCombos.find((x) => x.comboId === Number(cid));
                if (c) {
                    const subtotal = c.price * q;
                    comboTotal += subtotal;
                    specParts.push(`${cid}:${q}`);
                    comboItems.push({ comboId: c.comboId, name: c.name, qty: q, price: c.price, subtotal });
                }
            }
        });
        return { chosen, seatTotal, comboTotal, grandTotal: seatTotal + comboTotal, comboSpec: specParts.join(","), comboItems };
    }

    function updateBookingSummary() {
        const st = state.showtimes.find((x) => x.showtimeId === state.selectedShowtimeId);
        const { chosen, seatTotal, comboTotal, grandTotal, comboItems } = computeTotals(state.seatMap, state.selectedSeatIds, state.bookingCombos);

        $("cart-showtime-label").textContent = st ? `${fmtTimeOnly(st.startTime)} · ${st.auditoriumName}` : "Chưa chọn";
        $("cart-seat-count").textContent = String(chosen.length);
        $("cart-seat-codes").textContent = chosen.length ? chosen.map((s) => s.seatCode).join(", ") : "Chưa chọn ghế";
        $("cart-seat-subtotal").textContent = fmtVnd(seatTotal);
        $("final-seat-total").textContent = fmtVnd(seatTotal);
        $("final-combo-total").textContent = fmtVnd(comboTotal);
        $("final-grand-total").textContent = fmtVnd(grandTotal);

        renderRailComboList($("rail-booking-combos"), comboItems);
        $("btn-clear-booking-combos").hidden = comboItems.length === 0;
        $("btn-rail-edit-combos").hidden = state.bookingStep === 2 || chosen.length === 0;

        $("btn-hold-seats").disabled = chosen.length === 0;
        $("btn-hold-seats").textContent = state.heldSeatIds.size > 0 && state.heldSeatIds.size === chosen.length
            ? "Gia hạn giữ chỗ 5 phút"
            : "Giữ chỗ 5 phút";
        $("btn-release-seats").hidden = state.heldSeatIds.size === 0;

        $("btn-booking-to-step2").disabled = chosen.length === 0;

        const payLabel = grandTotal > 0 ? `Thanh toán ${fmtVnd(grandTotal)} & Xuất vé QR` : "Thanh toán & Xuất vé QR";
        $("btn-confirm-online").textContent = payLabel;

        const railCta = $("rail-booking-cta");
        railCta.hidden = state.bookingStep === 3;
        railCta.disabled = chosen.length === 0;
        if (state.bookingStep === 1) {
            railCta.textContent = "Tiếp tục: Chọn Bắp nước →";
        } else if (state.bookingStep === 2) {
            railCta.textContent = "Tiếp tục: Thanh toán →";
        } else {
            railCta.textContent = payLabel;
        }
        if (state.bookingStep === 3) renderOnlineReviewSummary();
    }

    function startHoldTimer(lockedUntilStr) {
        stopHoldTimer();
        const target = new Date(lockedUntilStr.replace(" ", "T")).getTime();
        if (Number.isNaN(target)) return;
        state.holdExpiresAt = target;
        $("hold-timer-pill").hidden = false;
        const tick = () => {
            const leftSec = Math.max(0, Math.floor((state.holdExpiresAt - Date.now()) / 1000));
            const mm = String(Math.floor(leftSec / 60)).padStart(2, "0");
            const ss = String(leftSec % 60).padStart(2, "0");
            $("hold-countdown-text").textContent = `${mm}:${ss}`;
            if (leftSec <= 0) {
                stopHoldTimer();
                showToast("Hết thời gian giữ ghế 5 phút. Sơ đồ ghế đã được làm mới.", "warning");
                if (state.bookingStep > 1) setBookingStep(1, { focus: false, instant: true });
                refreshBookingSeatMap();
            }
        };
        tick();
        state.holdTimerHandle = setInterval(tick, 1000);
    }

    function stopHoldTimer() {
        if (state.holdTimerHandle) {
            clearInterval(state.holdTimerHandle);
            state.holdTimerHandle = null;
        }
        state.holdExpiresAt = null;
        const pill = $("hold-timer-pill");
        if (pill) pill.hidden = true;
    }

    async function handleHoldSeats() {
        if (!state.user) {
            openAuthModal("login", "Vui lòng đăng nhập hoặc đăng ký tài khoản để giữ ghế trực tuyến.", () => handleHoldSeats());
            return;
        }
        const ids = Array.from(state.selectedSeatIds);
        if (!ids.length) return;
        const { data } = await apiFetch("/api/booking/hold", {
            method: "POST",
            body: { showtimeId: state.selectedShowtimeId, seatIds: ids.join(",") }
        });
        if (!data.success) {
            showToast(data.message || "Không thể giữ ghế.", "error");
            await refreshBookingSeatMap();
            return;
        }
        showToast(data.message, "success");
        await refreshBookingSeatMap();
    }

    async function handleReleaseHeldSeats() {
        if (!state.user || !state.selectedShowtimeId) return;
        const { data } = await apiFetch("/api/booking/release", {
            method: "POST",
            body: { showtimeId: state.selectedShowtimeId, seatIds: Array.from(state.heldSeatIds).join(",") }
        });
        state.selectedSeatIds.clear();
        state.heldSeatIds.clear();
        stopHoldTimer();
        showToast(data.message || "Đã giải phóng ghế đang giữ.", "info");
        if (state.bookingStep > 1) setBookingStep(1, { focus: false, instant: true });
        await refreshBookingSeatMap();
    }

    async function handleOnlineCheckout(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!state.user) {
            openAuthModal("login", "Đăng nhập để hoàn tất thanh toán và lưu vé điện tử QR vào tài khoản của bạn.", () => {
                $("online-checkout-form").requestSubmit();
            });
            return;
        }
        if (!validateForm(form)) return;
        const ids = Array.from(state.selectedSeatIds);
        if (!ids.length) {
            showToast("Vui lòng chọn ít nhất 1 ghế trước khi thanh toán.", "warning");
            setBookingStep(1, { focus: true });
            return;
        }

        const submitBtn = $("btn-confirm-online");
        submitBtn.disabled = true;
        try {
            // Auto-hold seats if not already held (BR03 safety check)
            const allHeld = ids.every((id) => state.heldSeatIds.has(id));
            if (!allHeld) {
                const holdRes = await apiFetch("/api/booking/hold", {
                    method: "POST",
                    body: { showtimeId: state.selectedShowtimeId, seatIds: ids.join(",") }
                });
                if (!holdRes.data.success) {
                    showToast(holdRes.data.message || "Ghế đã thay đổi trạng thái.", "error");
                    setBookingStep(1, { focus: false });
                    await refreshBookingSeatMap();
                    return;
                }
            }

            const { comboSpec } = computeTotals(state.seatMap, state.selectedSeatIds, state.bookingCombos);
            const paymentMethod = getSelectedRadioValue("onlinePaymentMethod", "VIETQR");
            const { data } = await apiFetch("/api/booking/checkout", {
                method: "POST",
                body: {
                    showtimeId: state.selectedShowtimeId,
                    seatIds: ids.join(","),
                    comboSpec,
                    customerName: $("cust-name-input").value.trim(),
                    customerPhone: $("cust-phone-input").value.trim(),
                    bookingChannel: "ONLINE",
                    paymentMethod
                }
            });
            if (!data.success) {
                showToast(data.message || "Thanh toán thất bại.", "error");
                await refreshBookingSeatMap();
                return;
            }

            stopHoldTimer();
            state.selectedSeatIds.clear();
            state.heldSeatIds.clear();
            state.bookingCombos = {};
            form.classList.remove("was-submitted");
            showToast(data.message, "success");
            openTicketsModal(data.tickets || [], data.invoice || null);
            setBookingStep(1, { focus: false, instant: true });
            await loadPublicCatalog();
            await refreshBookingSeatMap();
        } finally {
            submitBtn.disabled = false;
        }
    }

    function openTicketsModal(tickets, invoice = null) {
        const container = $("ticket-modal-content");
        const invHtml = invoice ? `
            <div class="summary-box" style="margin-bottom:16px">
                <dl class="summary-dl" style="margin:0">
                    <div><dt>Mã hóa đơn</dt><dd class="mono">${esc(invoice.invoiceCode)}</dd></div>
                    <div><dt>Khách hàng</dt><dd>${esc(invoice.customerName)} (${esc(invoice.customerPhone)})</dd></div>
                    <div><dt>Combo bắp nước</dt><dd>${esc(invoice.comboSummary || "Không chọn Combo")}</dd></div>
                    <div><dt>Tổng thanh toán (${esc(PAYMENT_LABELS[invoice.paymentMethod] || invoice.paymentMethod)})</dt><dd class="mono" style="color:var(--accent-gold)">${fmtVnd(invoice.totalAmount)}</dd></div>
                </dl>
            </div>` : "";

        container.innerHTML = invHtml + `<div class="eticket-stack">${tickets.map((t, idx) => `
            <article class="eticket-box">
                <div class="qr-canvas-box" id="qr-slot-${idx}"></div>
                <div>
                    <p class="eticket-code">${esc(t.ticketCode)} · <span class="badge ${ticketStatusBadge(t.ticketStatus)}">${esc(STATUS_LABELS[t.ticketStatus] || t.ticketStatus)}</span></p>
                    <h3 class="eticket-movie">${esc(t.movieTitle)}</h3>
                    <p class="eticket-meta"><strong>Phòng:</strong> ${esc(t.auditoriumName)} · <strong>Suất:</strong> ${fmtDateTimeVi(t.startTime)}</p>
                    <p class="eticket-meta"><strong>Ghế:</strong> ${esc(t.seatCode)} (${esc(t.seatType)}) · <strong>Giá vé:</strong> ${fmtVnd(t.ticketPrice)}</p>
                    <p class="eticket-payload">${esc(t.qrPayload)}</p>
                </div>
            </article>`).join("")}</div>`;

        tickets.forEach((t, idx) => {
            const slot = $(`qr-slot-${idx}`);
            if (slot) renderQrInto(slot, t.qrPayload || t.ticketCode);
        });
        openDialog("ticket-modal");
    }

    function ticketStatusBadge(status) {
        if (status === "ISSUED") return "badge-emerald";
        if (status === "CHECKED_IN") return "badge-sky";
        return "badge-danger";
    }

    /* ==================== CUSTOMER: MY TICKETS & INVOICES ==================== */
    async function loadMyTicketsAndInvoices() {
        const [tRes, iRes] = await Promise.all([
            apiFetch("/api/booking/tickets"),
            apiFetch("/api/booking/invoices")
        ]);
        state.tickets = Array.isArray(tRes.data) ? tRes.data : [];
        state.myInvoices = Array.isArray(iRes.data) ? iRes.data : [];
        renderMyTicketsGrid();
        renderMyInvoicesTable();
    }

    function renderMyTicketsGrid() {
        const grid = $("my-tickets-grid");
        if (!state.tickets.length) {
            grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Bạn chưa có vé điện tử nào. Hãy chọn phim và đặt vé ngay!</div>`;
            return;
        }
        grid.innerHTML = state.tickets.map((t) => {
            const canCancel = t.ticketStatus === "ISSUED" && new Date(t.startTime.replace(" ", "T")).getTime() > Date.now();
            return `
                <article class="ticket-pass-card">
                    <div class="ticket-pass-head">
                        <span class="ticket-pass-code">${esc(t.ticketCode)}</span>
                        <span class="badge ${ticketStatusBadge(t.ticketStatus)}">${esc(STATUS_LABELS[t.ticketStatus] || t.ticketStatus)}</span>
                    </div>
                    <div class="ticket-pass-body">
                        <h3 class="ticket-pass-title">${esc(t.movieTitle)}</h3>
                        <div class="ticket-pass-meta">
                            <div><span class="muted-text">Suất chiếu</span><br><strong>${fmtDateTimeVi(t.startTime)}</strong></div>
                            <div><span class="muted-text">Phòng</span><br><strong>${esc(t.auditoriumName)}</strong></div>
                            <div><span class="muted-text">Ghế</span><br><strong>${esc(t.seatCode)} (${esc(t.seatType)})</strong></div>
                            <div><span class="muted-text">Giá vé</span><br><strong class="mono">${fmtVnd(t.ticketPrice)}</strong></div>
                        </div>
                    </div>
                    <div class="ticket-pass-foot">
                        <button type="button" class="btn btn-secondary btn-sm" data-view-qr="${esc(t.ticketCode)}">Xem mã QR</button>
                        ${canCancel ? `<button type="button" class="btn btn-ghost btn-sm" data-cancel-ticket="${esc(t.ticketCode)}">Hủy vé</button>` : ""}
                    </div>
                </article>`;
        }).join("");
    }

    function renderMyInvoicesTable() {
        const tbody = $("my-invoices-body");
        if (!state.myInvoices.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="muted-text" style="text-align:center;padding:24px">Chưa có lịch sử hóa đơn.</td></tr>`;
            return;
        }
        tbody.innerHTML = state.myInvoices.map((inv) => `
            <tr>
                <td data-label="Mã hóa đơn" class="mono"><strong>${esc(inv.invoiceCode)}</strong></td>
                <td data-label="Phim & Suất">${esc(inv.movieTitle)}<br><span class="muted-text">${esc(inv.auditoriumName)} · ${fmtDateTimeVi(inv.startTime)}</span></td>
                <td data-label="Combo">${esc(inv.comboSummary)}</td>
                <td data-label="Thanh toán">${esc(PAYMENT_LABELS[inv.paymentMethod] || inv.paymentMethod)}</td>
                <td data-label="Tổng tiền" class="num mono"><strong>${fmtVnd(inv.totalAmount)}</strong></td>
                <td data-label="Trạng thái"><span class="badge ${inv.paymentStatus === "PAID" ? "badge-emerald" : "badge-danger"}">${esc(STATUS_LABELS[inv.paymentStatus] || inv.paymentStatus)}</span></td>
            </tr>`).join("");
    }

    /* ==================== STAFF & MANAGER: POS COUNTER (3 STEPS) ==================== */
    async function loadPosWorkspace() {
        const [sRes, cRes] = await Promise.all([
            apiFetch("/api/showtimes"),
            apiFetch("/api/combos?activeOnly=true")
        ]);
        state.showtimes = Array.isArray(sRes.data) ? sRes.data : [];
        state.activeCombos = Array.isArray(cRes.data) ? cRes.data : [];

        const sel = $("pos-showtime-select");
        sel.innerHTML = state.showtimes.map((s) =>
            `<option value="${s.showtimeId}">${fmtDateTimeVi(s.startTime)} — ${esc(s.movieTitle)} (${esc(s.auditoriumName)} · còn ${s.availableSeats}/${s.totalSeats} ghế)</option>`
        ).join("");

        if (state.showtimes.length) {
            if (!state.posShowtimeId || !state.showtimes.some((s) => s.showtimeId === state.posShowtimeId)) {
                state.posShowtimeId = state.showtimes[0].showtimeId;
            }
            sel.value = String(state.posShowtimeId);
            await refreshPosSeatMap();
        }
        renderComboCardsGrid($("pos-combo-grid"), state.posCombos, "pos");
        setPosStep(state.posSelectedSeatIds.size ? state.posStep : 1, { focus: false, instant: true });
        updatePosTotals();
    }

    function setPosStep(step, options = {}) {
        const target = Math.max(1, Math.min(3, Number(step) || 1));
        if (target > 1 && state.posSelectedSeatIds.size === 0) {
            showToast("Vui lòng chọn ít nhất 1 ghế trống trên sơ đồ POS trước khi tiếp tục.", "warning");
            return;
        }
        state.posStep = target;

        const updateDom = () => {
            [1, 2, 3].forEach((n) => {
                const panel = $(`pos-step-${n}`);
                if (panel) panel.hidden = n !== target;
            });
            $$("#pos-stepper .step-item").forEach((li) => {
                const n = Number(li.dataset.posStepItem);
                const btn = li.querySelector(".step-btn");
                li.classList.toggle("is-active", n === target);
                li.classList.toggle("is-done", n < target);
                if (btn) {
                    if (n === target) btn.setAttribute("aria-current", "step");
                    else btn.removeAttribute("aria-current");
                }
            });
            $("pos-step-badge").textContent = `Bước ${target} / 3`;
            if (target === 3) renderPosReviewSummary();
            updatePosTotals();
        };

        const focusTarget = options.focus === false ? null
            : target === 2 ? $("pos-step2-heading")
            : target === 3 ? $("pos-pay-heading")
            : $("pos-seat-heading");
        runViewTransition(updateDom, focusTarget, Boolean(options.instant));
    }

    function renderPosReviewSummary() {
        const box = $("pos-review-summary");
        if (!box) return;
        const st = state.showtimes.find((x) => x.showtimeId === state.posShowtimeId);
        const { chosen, comboItems } = computeTotals(state.posSeatMap, state.posSelectedSeatIds, state.posCombos);
        const comboText = comboItems.length
            ? comboItems.map((it) => `${it.qty}× ${it.name}`).join(", ")
            : "Không mua bắp nước";
        box.innerHTML = `
            <div>
                <span class="review-cell-label">Phim &amp; Suất chiếu</span>
                <span class="review-cell-val">${st ? esc(st.movieTitle) : "—"}<br><span class="muted-text">${st ? `${esc(st.auditoriumName)} · ${fmtDateTimeVi(st.startTime)}` : "—"}</span></span>
            </div>
            <div>
                <span class="review-cell-label">Ghế tại quầy (${chosen.length})</span>
                <span class="review-cell-val" style="color:var(--accent-gold)">${chosen.length ? esc(chosen.map((s) => `${s.seatCode} (${s.seatType})`).join(", ")) : "—"}</span>
            </div>
            <div>
                <span class="review-cell-label">Combo Bắp nước</span>
                <span class="review-cell-val">${esc(comboText)}</span>
            </div>`;
    }

    async function refreshPosSeatMap() {
        if (!state.posShowtimeId) return;
        const { data } = await apiFetch(`/api/booking/seats?showtimeId=${state.posShowtimeId}`);
        state.posSeatMap = Array.isArray(data) ? data : [];
        // Remove any no-longer-available seats from selection
        state.posSelectedSeatIds.forEach((id) => {
            const seat = state.posSeatMap.find((s) => s.showtimeSeatId === id);
            if (!seat || seat.status !== "AVAILABLE") state.posSelectedSeatIds.delete(id);
        });
        renderSeatGrid($("pos-seat-grid"), state.posSeatMap, state.posSelectedSeatIds, true);
        updatePosTotals();
    }

    function togglePosSeat(seatId) {
        if (state.posSelectedSeatIds.has(seatId)) {
            state.posSelectedSeatIds.delete(seatId);
        } else {
            if (state.posSelectedSeatIds.size >= 8) {
                showToast("Mỗi hóa đơn POS tối đa 8 ghế.", "warning");
                return;
            }
            state.posSelectedSeatIds.add(seatId);
        }
        renderSeatGrid($("pos-seat-grid"), state.posSeatMap, state.posSelectedSeatIds, true);
        updatePosTotals();
    }

    function updatePosTotals() {
        const st = state.showtimes.find((x) => x.showtimeId === state.posShowtimeId);
        const { chosen, seatTotal, comboTotal, grandTotal, comboItems } = computeTotals(state.posSeatMap, state.posSelectedSeatIds, state.posCombos);

        $("pos-rail-showtime").textContent = st ? `${fmtTimeOnly(st.startTime)} · ${st.movieTitle}` : "—";
        $("pos-rail-seat-count").textContent = String(chosen.length);
        $("pos-rail-seat-codes").textContent = chosen.length ? chosen.map((s) => s.seatCode).join(", ") : "Chưa chọn ghế";
        $("pos-rail-seat-sub").textContent = fmtVnd(seatTotal);
        $("pos-seat-summary").textContent = chosen.length
            ? `Đã chọn ${chosen.length} ghế: ${chosen.map((s) => s.seatCode).join(", ")}`
            : "Chưa chọn ghế";
        $("pos-seat-total").textContent = fmtVnd(seatTotal);
        $("pos-combo-total").textContent = fmtVnd(comboTotal);
        $("pos-grand-total").textContent = fmtVnd(grandTotal);

        renderRailComboList($("pos-rail-combos"), comboItems);
        $("btn-clear-pos-combos").hidden = comboItems.length === 0;
        $("btn-pos-rail-edit-combos").hidden = state.posStep === 2 || chosen.length === 0;

        $("btn-pos-to-step2").disabled = chosen.length === 0;
        $("btn-pos-skip-to-pay").disabled = chosen.length === 0;

        const payLabel = grandTotal > 0 ? `Thu ${fmtVnd(grandTotal)} & In vé QR` : "Thu tiền & In vé QR";
        $("btn-confirm-pos").textContent = payLabel;

        const railCta = $("rail-pos-cta");
        railCta.hidden = state.posStep === 3;
        railCta.disabled = chosen.length === 0;
        if (state.posStep === 1) {
            railCta.textContent = "Tiếp tục: Chọn Bắp nước →";
        } else if (state.posStep === 2) {
            railCta.textContent = "Tiếp tục: Thu ngân & Thanh toán →";
        } else {
            railCta.textContent = payLabel;
        }

        const isCash = getSelectedRadioValue("posPaymentMethod", "CASH") === "CASH";
        $("pos-cash-box").hidden = !isCash;
        if (isCash) {
            const received = Number($("pos-cash-received").value) || 0;
            const diff = received - grandTotal;
            const el = $("pos-cash-change");
            if (received <= 0) {
                el.textContent = "0 ₫";
                el.style.color = "var(--text-muted)";
            } else if (diff < 0) {
                el.textContent = `Thiếu ${fmtVnd(Math.abs(diff))}`;
                el.style.color = "var(--state-danger)";
            } else {
                el.textContent = fmtVnd(diff);
                el.style.color = "var(--state-emerald)";
            }
        }
        if (state.posStep === 3) renderPosReviewSummary();
    }

    async function handlePosCheckout(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const ids = Array.from(state.posSelectedSeatIds);
        if (!ids.length) {
            showToast("Vui lòng chọn ít nhất 1 ghế trống trên sơ đồ POS.", "warning");
            setPosStep(1, { focus: true });
            return;
        }
        const { comboSpec, grandTotal } = computeTotals(state.posSeatMap, state.posSelectedSeatIds, state.posCombos);
        const payMethod = getSelectedRadioValue("posPaymentMethod", "CASH");
        if (payMethod === "CASH") {
            const received = Number($("pos-cash-received").value) || 0;
            if (received > 0 && received < grandTotal) {
                showToast("Số tiền khách đưa nhỏ hơn tổng tiền cần thu.", "error");
                return;
            }
        }

        const submitBtn = $("btn-confirm-pos");
        submitBtn.disabled = true;
        try {
            const { data } = await apiFetch("/api/booking/checkout", {
                method: "POST",
                body: {
                    showtimeId: state.posShowtimeId,
                    seatIds: ids.join(","),
                    comboSpec,
                    customerName: $("pos-customer-name").value.trim(),
                    customerPhone: $("pos-customer-phone").value.trim() || "0900000000",
                    bookingChannel: "POS",
                    paymentMethod: payMethod
                }
            });
            if (!data.success) {
                showToast(data.message || "Bán vé thất bại.", "error");
                await refreshPosSeatMap();
                return;
            }

            const inv = data.invoice;
            const tkts = data.tickets || [];
            state.posSelectedSeatIds.clear();
            state.posCombos = {};
            $("pos-cash-received").value = "";
            form.classList.remove("was-submitted");
            showToast(data.message, "success");

            $("pos-latest-receipt").innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
                    <strong class="mono" style="color:var(--accent-gold)">${esc(inv.invoiceCode)}</strong>
                    <span class="badge badge-emerald">Đã thu ${fmtVnd(inv.totalAmount)}</span>
                </div>
                <p class="muted-text" style="margin-bottom:6px">${esc(inv.movieTitle)} · ${esc(inv.auditoriumName)}</p>
                <p class="muted-text" style="margin-bottom:10px">Vé: ${tkts.map((t) => `<strong class="mono">${esc(t.ticketCode)}</strong>`).join(", ")}</p>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-pos-reopen-qr">Mở vé QR để in</button>`;
            $("btn-pos-reopen-qr").onclick = () => openTicketsModal(tkts, inv);

            openTicketsModal(tkts, inv);
            state.posStep = 1;
            await loadPosWorkspace();
        } finally {
            submitBtn.disabled = false;
        }
    }

    /* ==================== STAFF & MANAGER: GATE QR CHECK-IN ==================== */
    async function loadAllTickets() {
        const { data } = await apiFetch("/api/booking/tickets");
        state.tickets = Array.isArray(data) ? data : [];
        renderAllTicketsTable();
    }

    function renderAllTicketsTable() {
        const kw = ($("tickets-search-input")?.value || "").trim().toLowerCase();
        const stFilter = $("tickets-status-filter")?.value || "ALL";
        const filtered = state.tickets.filter((t) => {
            if (stFilter !== "ALL" && t.ticketStatus !== stFilter) return false;
            if (!kw) return true;
            return `${t.ticketCode} ${t.customerName} ${t.movieTitle} ${t.seatCode}`.toLowerCase().includes(kw);
        });

        const tbody = $("tickets-table-body");
        if (!filtered.length) {
            tbody.innerHTML = `<tr><td colspan="7" class="muted-text" style="text-align:center;padding:24px">Không có vé phù hợp.</td></tr>`;
            return;
        }
        tbody.innerHTML = filtered.map((t) => `
            <tr>
                <td data-label="Mã vé" class="mono"><strong>${esc(t.ticketCode)}</strong></td>
                <td data-label="Khách hàng">${esc(t.customerName)}</td>
                <td data-label="Phim & Suất">${esc(t.movieTitle)}<br><span class="muted-text">${esc(t.auditoriumName)} · ${fmtDateTimeVi(t.startTime)}</span></td>
                <td data-label="Ghế"><span class="badge badge-gold">${esc(t.seatCode)}</span> <span class="muted-text">${esc(t.seatType)}</span></td>
                <td data-label="Giá vé" class="num mono">${fmtVnd(t.ticketPrice)}</td>
                <td data-label="Trạng thái"><span class="badge ${ticketStatusBadge(t.ticketStatus)}">${esc(STATUS_LABELS[t.ticketStatus] || t.ticketStatus)}</span>${t.checkedInAt ? `<br><span class="muted-text">${fmtDateTimeVi(t.checkedInAt)}</span>` : ""}</td>
                <td data-label="Thao tác" class="actions-col">
                    <div class="row-actions">
                        <button type="button" class="btn btn-ghost btn-sm" data-view-qr="${esc(t.ticketCode)}">QR</button>
                        ${t.ticketStatus === "ISSUED" ? `<button type="button" class="btn btn-secondary btn-sm" data-quick-checkin="${esc(t.ticketCode)}">Soát vé</button>` : ""}
                        ${t.ticketStatus === "ISSUED" ? `<button type="button" class="btn btn-ghost btn-sm" data-cancel-ticket="${esc(t.ticketCode)}">Hủy</button>` : ""}
                    </div>
                </td>
            </tr>`).join("");
    }

    async function performCheckIn(code) {
        const box = $("checkin-result-box");
        const { data } = await apiFetch("/api/booking/checkin", {
            method: "POST",
            body: { code }
        });
        const t = data.ticket;
        const statusCls = data.success ? "status-valid"
            : (data.code === "ALREADY_CHECKED_IN" || data.code === "WRONG_DAY") ? "status-warn" : "status-invalid";
        const verdictMap = {
            CHECKIN_SUCCESS: "HỢP LỆ — MỜI VÀO PHÒNG CHIẾU",
            ALREADY_CHECKED_IN: "CẢNH BÁO TRÙNG VÉ",
            WRONG_DAY: "TỪ CHỐI — SAI NGÀY CHIẾU",
            TICKET_CANCELLED: "TỪ CHỐI — VÉ ĐÃ BỊ HỦY",
            TICKET_NOT_FOUND: "TỪ CHỐI — KHÔNG TÌM THẤY MÃ VÉ"
        };
        box.className = `gate-result-box ${statusCls}`;
        box.innerHTML = `
            <p class="gate-verdict">${esc(verdictMap[data.code] || (data.success ? "HỢP LỆ" : "KHÔNG HỢP LỆ"))}</p>
            <p style="margin:0;color:var(--text-primary)">${esc(data.message)}</p>
            ${t ? `<p class="muted-text">Khách: <strong>${esc(t.customerName)}</strong> · ${esc(t.movieTitle)} · ${esc(t.auditoriumName)} · Ghế <strong>${esc(t.seatCode)}</strong></p>` : ""}`;

        showToast(data.message, data.success ? "success" : "error");
        await loadAllTickets();
    }

    async function handleCancelTicket(ticketCode) {
        const ok = await confirmDialog(
            "Xác nhận hủy vé",
            `Bạn chắc chắn muốn hủy vé ${ticketCode}? Ghế sẽ được trả về trạng thái trống và hoàn tiền trên hóa đơn.`,
            "Hủy vé"
        );
        if (!ok) return;
        const { data } = await apiFetch("/api/booking/cancel", {
            method: "POST",
            body: { ticketCode }
        });
        showToast(data.message || "Đã xử lý hủy vé.", data.success ? "success" : "error");
        if (state.activeView === "view-my-tickets") await loadMyTicketsAndInvoices();
        else if (state.activeView === "view-checkin") await loadAllTickets();
    }

    /* ==================== MANAGER: EXECUTIVE DASHBOARD ==================== */
    async function loadDashboardReport() {
        const { ok, data } = await apiFetch("/api/reports/dashboard");
        if (!ok || !data || typeof data.totalRevenue === "undefined") return;
        state.dashboardReport = data;

        const tot = Number(data.totalRevenue) || 0;
        const seat = Number(data.seatRevenue) || 0;
        const combo = Number(data.comboRevenue) || 0;
        const online = Number(data.onlineRevenue) || 0;
        const pos = Number(data.posRevenue) || 0;
        const sold = Number(data.ticketsSold) || 0;
        const checked = Number(data.checkedInTickets) || 0;

        $("kpi-total-revenue").textContent = fmtVnd(tot);
        $("kpi-channel-split").textContent = `Online ${fmtVnd(online)} · Quầy POS ${fmtVnd(pos)}`;
        $("kpi-seat-revenue").textContent = fmtVnd(seat);
        $("kpi-tickets-sub").textContent = `${sold} vé hiệu lực · ${data.cancelledTickets || 0} đã hủy`;
        $("kpi-combo-revenue").textContent = fmtVnd(combo);
        const comboPct = tot > 0 ? Math.round((combo / tot) * 100) : 0;
        $("kpi-combo-share").textContent = `${comboPct}% tổng doanh thu`;
        const checkinPct = sold > 0 ? Math.round((checked / sold) * 100) : 0;
        $("kpi-checkin-rate").textContent = `${checkinPct}%`;
        $("kpi-invoices-sub").textContent = `${data.totalInvoices || 0} hóa đơn đã thu (${checked}/${sold} vé đã soát)`;

        // Channel & Source mix bars
        const onlinePct = tot > 0 ? Math.round((online / tot) * 100) : 0;
        const posPct = tot > 0 ? 100 - onlinePct : 0;
        const seatPct = tot > 0 ? Math.round((seat / tot) * 100) : 0;
        const fnbPct = tot > 0 ? 100 - seatPct : 0;

        $("mix-channel-pct").textContent = `${onlinePct}% / ${posPct}%`;
        $("bar-online-share").style.width = `${onlinePct}%`;
        $("bar-pos-share").style.width = `${posPct}%`;
        $("val-online-rev").textContent = fmtVnd(online);
        $("val-pos-rev").textContent = fmtVnd(pos);

        $("mix-source-pct").textContent = `${seatPct}% / ${fnbPct}%`;
        $("bar-seat-share").style.width = `${seatPct}%`;
        $("bar-combo-share").style.width = `${fnbPct}%`;
        $("val-seat-rev").textContent = fmtVnd(seat);
        $("val-combo-rev").textContent = fmtVnd(combo);

        // Movie breakdown bar chart
        const breakdown = Array.isArray(data.movieBreakdown) ? data.movieBreakdown : [];
        const maxRev = Math.max(1, ...breakdown.map((m) => Number(m.revenue) || 0));
        $("movie-revenue-bars").innerHTML = breakdown.map((m) => {
            const pct = Math.max(2, Math.round(((Number(m.revenue) || 0) / maxRev) * 100));
            return `
                <div class="bar-row">
                    <div class="bar-row-head">
                        <span><strong>${esc(m.title)}</strong> <span class="muted-text">(${m.showtimeCount} suất · ${m.ticketsSold} vé)</span></span>
                        <strong class="mono">${fmtVnd(m.revenue)}</strong>
                    </div>
                    <div class="bar-track"><div class="bar-fill" style="width:${m.revenue > 0 ? pct : 0}%"></div></div>
                </div>`;
        }).join("");

        renderInvoiceLedger();
    }

    function renderInvoiceLedger() {
        const tbody = $("ledger-table-body");
        const invoices = state.dashboardReport && Array.isArray(state.dashboardReport.invoices)
            ? state.dashboardReport.invoices : [];
        const kw = ($("ledger-search-input")?.value || "").trim().toLowerCase();
        const ch = $("ledger-channel-filter")?.value || "ALL";
        const filtered = invoices.filter((inv) => {
            if (ch !== "ALL" && inv.bookingChannel !== ch) return false;
            if (!kw) return true;
            return `${inv.invoiceCode} ${inv.customerName} ${inv.movieTitle}`.toLowerCase().includes(kw);
        });
        if (!filtered.length) {
            tbody.innerHTML = `<tr><td colspan="9" class="muted-text" style="text-align:center;padding:24px">Chưa có hóa đơn phù hợp.</td></tr>`;
            return;
        }
        tbody.innerHTML = filtered.map((inv) => `
            <tr>
                <td data-label="Mã hóa đơn" class="mono"><strong>${esc(inv.invoiceCode)}</strong></td>
                <td data-label="Khách hàng">${esc(inv.customerName)}<br><span class="muted-text">${esc(inv.customerPhone)}</span></td>
                <td data-label="Phim & Phòng">${esc(inv.movieTitle)}<br><span class="muted-text">${esc(inv.auditoriumName)}</span></td>
                <td data-label="Kênh"><span class="badge ${inv.bookingChannel === "ONLINE" ? "badge-sky" : "badge-gold"}">${inv.bookingChannel === "ONLINE" ? "Online" : "POS"}</span><br><span class="muted-text">${esc(PAYMENT_LABELS[inv.paymentMethod] || inv.paymentMethod)}</span></td>
                <td data-label="Combo">${esc(inv.comboSummary)}</td>
                <td data-label="Tiền vé" class="num mono">${fmtVnd(inv.seatTotal)}</td>
                <td data-label="Tiền F&B" class="num mono">${fmtVnd(inv.comboTotal)}</td>
                <td data-label="Tổng thu" class="num mono"><strong>${fmtVnd(inv.totalAmount)}</strong></td>
                <td data-label="Trạng thái"><span class="badge ${inv.paymentStatus === "REFUNDED" ? "badge-danger" : "badge-emerald"}">${esc(STATUS_LABELS[inv.paymentStatus || "PAID"] || "Đã thu")}</span></td>
            </tr>`).join("");
    }

    /* ==================== MANAGER: MOVIES & SHOWTIMES ==================== */
    async function loadScheduleWorkspace() {
        const [mRes, aRes, sRes] = await Promise.all([
            apiFetch("/api/movies?status=ALL"),
            apiFetch("/api/auditoriums"),
            apiFetch("/api/showtimes")
        ]);
        state.allMovies = Array.isArray(mRes.data) ? mRes.data : [];
        state.auditoriums = Array.isArray(aRes.data) ? aRes.data : [];
        state.showtimes = Array.isArray(sRes.data) ? sRes.data : [];

        // Populate showtime creation dropdowns
        const schedMovies = state.allMovies.filter((m) => m.status !== "ENDED");
        $("sched-movie-id").innerHTML = schedMovies.map((m) =>
            `<option value="${m.movieId}" data-dur="${m.durationMinutes}">${esc(m.title)} (${m.durationMinutes} phút)</option>`
        ).join("");
        $("sched-auditorium-id").innerHTML = state.auditoriums.map((a) =>
            `<option value="${a.auditoriumId}">${esc(a.name)} — ${a.totalSeats} ghế</option>`
        ).join("");

        if (!$("sched-date").value) $("sched-date").value = todayIso();
        updateScheduleEndPreview();

        // Populate timeline date picker
        const dates = [...new Set([todayIso(), ...state.showtimes.map((s) => (s.startTime || "").slice(0, 10)).filter(Boolean)])].sort();
        const prevDate = $("timeline-date").value;
        $("timeline-date").innerHTML = dates.map((d) => `<option value="${d}">${fmtDateVi(d)}</option>`).join("");
        if (prevDate && dates.includes(prevDate)) $("timeline-date").value = prevDate;

        renderScheduleTimeline();
        renderShowtimesTable();
        renderMoviesAdminTable();
    }

    function updateScheduleEndPreview() {
        const opt = $("sched-movie-id").selectedOptions[0];
        const dur = opt ? Number(opt.dataset.dur) || 120 : 120;
        const dateVal = $("sched-date").value;
        const timeVal = $("sched-time").value;
        if (!dateVal || !timeVal) return;
        const start = new Date(`${dateVal}T${timeVal}:00`);
        if (Number.isNaN(start.getTime())) return;
        const end = new Date(start.getTime() + (dur + 15) * 60000);
        const pad = (n) => String(n).padStart(2, "0");
        const endStr = `${pad(end.getHours())}:${pad(end.getMinutes())} (${pad(end.getDate())}/${pad(end.getMonth() + 1)})`;
        $("sched-end-preview").textContent = `Khóa phòng dự kiến: ${timeVal} → ${endStr} (${dur} phút phim + 15 phút dọn phòng).`;
    }

    function renderScheduleTimeline() {
        const day = $("timeline-date").value || todayIso();
        const dayShows = state.showtimes.filter((s) => (s.startTime || "").startsWith(day));
        const dayStartMin = 8 * 60; // 08:00
        const daySpanMin = 16 * 60; // 08:00 -> 24:00

        const toMins = (ts) => {
            if (!ts || ts.length < 16) return dayStartMin;
            return Number(ts.slice(11, 13)) * 60 + Number(ts.slice(14, 16));
        };

        $("schedule-timeline").innerHTML = state.auditoriums.map((a) => {
            const roomShows = dayShows.filter((s) => s.auditoriumId === a.auditoriumId);
            const blocks = roomShows.map((s) => {
                const startM = toMins(s.startTime);
                const endM = Math.max(startM + 60, toMins(s.endTime));
                const leftPct = Math.max(0, Math.min(98, ((startM - dayStartMin) / daySpanMin) * 100));
                const widthPct = Math.max(4, Math.min(100 - leftPct, ((endM - startM) / daySpanMin) * 100));
                const bufPct = Math.min(40, (15 / Math.max(30, endM - startM)) * 100);
                const tip = `${s.movieTitle}: ${fmtTimeOnly(s.startTime)}–${fmtTimeOnly(s.endTime)} (gồm 15p dọn)`;
                return `<div class="tl-block" style="left:${leftPct}%;width:${widthPct}%" title="${esc(tip)}">
                    <span>${fmtTimeOnly(s.startTime)} ${esc(s.movieTitle)}</span>
                    <span class="tl-buffer" style="width:${bufPct}%"></span>
                </div>`;
            }).join("");
            return `
                <div class="tl-room">
                    <div class="tl-room-name">${esc(a.name)}</div>
                    <div class="tl-track">${blocks || `<span class="muted-text" style="padding:11px 12px;display:inline-block">Chưa có lịch chiếu</span>`}</div>
                </div>`;
        }).join("");
    }

    function renderShowtimesTable() {
        const tbody = $("showtimes-table-body");
        if (!state.showtimes.length) {
            tbody.innerHTML = `<tr><td colspan="7" class="muted-text" style="text-align:center;padding:24px">Chưa có suất chiếu nào.</td></tr>`;
            return;
        }
        tbody.innerHTML = state.showtimes.map((s) => `
            <tr>
                <td data-label="ID" class="mono">#${s.showtimeId}</td>
                <td data-label="Phim"><strong>${esc(s.movieTitle)}</strong></td>
                <td data-label="Phòng">${esc(s.auditoriumName)}</td>
                <td data-label="Khung giờ" class="mono">${fmtDateVi((s.startTime || "").slice(0, 10))} · ${fmtTimeOnly(s.startTime)}–${fmtTimeOnly(s.endTime)}</td>
                <td data-label="Giá gốc" class="num mono">${fmtVnd(s.basePrice)}</td>
                <td data-label="Ghế trống" class="num mono">${s.availableSeats}/${s.totalSeats}</td>
                <td data-label="Thao tác" class="actions-col">
                    <button type="button" class="btn btn-ghost btn-sm" data-cancel-showtime="${s.showtimeId}">Hủy suất</button>
                </td>
            </tr>`).join("");
    }

    async function handleCreateShowtime(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const startTime = `${$("sched-date").value} ${$("sched-time").value}:00`;
        const { data } = await apiFetch("/api/showtimes", {
            method: "POST",
            body: {
                movieId: $("sched-movie-id").value,
                auditoriumId: $("sched-auditorium-id").value,
                startTime,
                basePrice: $("sched-base-price").value
            }
        });
        showToast(data.message || "Đã xử lý lịch chiếu.", data.success ? "success" : "error");
        if (data.success) {
            form.classList.remove("was-submitted");
            await loadScheduleWorkspace();
        }
    }

    async function handleCancelShowtime(showtimeId) {
        const ok = await confirmDialog(
            "Hủy suất chiếu",
            `Bạn muốn hủy suất chiếu #${showtimeId}? Hệ thống chỉ cho phép hủy khi suất chưa có vé đã bán.`,
            "Hủy suất chiếu"
        );
        if (!ok) return;
        const { data } = await apiFetch("/api/showtimes", {
            method: "POST",
            body: { action: "cancel", showtimeId }
        });
        showToast(data.message || "Đã xử lý hủy suất chiếu.", data.success ? "success" : "error");
        await loadScheduleWorkspace();
    }

    function renderMoviesAdminTable() {
        const tbody = $("movies-admin-table-body");
        tbody.innerHTML = state.allMovies.map((m) => `
            <tr>
                <td data-label="Phim"><strong>${esc(m.title)}</strong><br><span class="muted-text">${esc(m.ageRating)} · ĐD: ${esc(m.director || "—")}</span></td>
                <td data-label="Thể loại">${esc(m.genre)}</td>
                <td data-label="Thời lượng" class="num mono">${m.durationMinutes}p</td>
                <td data-label="Trạng thái"><span class="badge ${m.status === "SHOWING" ? "badge-emerald" : m.status === "COMING_SOON" ? "badge-gold" : "badge-muted"}">${esc(STATUS_LABELS[m.status] || m.status)}</span></td>
                <td data-label="Thao tác" class="actions-col">
                    <div class="row-actions">
                        <button type="button" class="btn btn-secondary btn-sm" data-edit-movie="${m.movieId}">Sửa</button>
                        ${m.status !== "ENDED" ? `<button type="button" class="btn btn-ghost btn-sm" data-discontinue-movie="${m.movieId}">Ngừng</button>` : ""}
                    </div>
                </td>
            </tr>`).join("");
    }

    function fillMovieForm(movieId) {
        const m = state.allMovies.find((x) => x.movieId === Number(movieId));
        if (!m) return;
        $("movie-id-input").value = m.movieId;
        $("movie-title-input").value = m.title || "";
        $("movie-genre-input").value = m.genre || "";
        $("movie-duration-input").value = m.durationMinutes || 120;
        $("movie-rating-input").value = m.ageRating || "T13";
        $("movie-release-input").value = (m.releaseDate || "2026-06-01").slice(0, 10);
        $("movie-status-input").value = m.status || "SHOWING";
        $("movie-director-input").value = m.director || "";
        $("movie-cast-input").value = m.castList || "";
        $("movie-desc-input").value = m.description || "";
        $("movie-poster-input").value = m.posterUrl || "/posters/default.svg";
        $("btn-save-movie").textContent = "Cập nhật phim";
    }

    function resetMovieForm() {
        $("save-movie-form").reset();
        $("save-movie-form").classList.remove("was-submitted");
        $("movie-id-input").value = "0";
        $("btn-save-movie").textContent = "Lưu phim";
    }

    async function handleSaveMovie(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const { data } = await apiFetch("/api/movies", {
            method: "POST",
            body: {
                movieId: $("movie-id-input").value,
                title: $("movie-title-input").value.trim(),
                genre: $("movie-genre-input").value.trim(),
                durationMinutes: $("movie-duration-input").value,
                ageRating: $("movie-rating-input").value,
                releaseDate: $("movie-release-input").value,
                status: $("movie-status-input").value,
                director: $("movie-director-input").value.trim(),
                castList: $("movie-cast-input").value.trim(),
                description: $("movie-desc-input").value.trim(),
                posterUrl: $("movie-poster-input").value
            }
        });
        showToast(data.message || "Đã lưu phim.", data.success ? "success" : "error");
        if (data.success) {
            resetMovieForm();
            await loadScheduleWorkspace();
        }
    }

    async function handleDiscontinueMovie(movieId) {
        const m = state.allMovies.find((x) => x.movieId === Number(movieId));
        const ok = await confirmDialog(
            "Ngừng chiếu / Xóa phim",
            `Chuyển phim "${m ? m.title : "#" + movieId}" sang Ngừng chiếu (hoặc xóa nếu chưa có lịch chiếu)?`,
            "Xác nhận"
        );
        if (!ok) return;
        const { data } = await apiFetch("/api/movies", {
            method: "POST",
            body: { action: "delete", movieId }
        });
        showToast(data.message || "Đã cập nhật trạng thái phim.", data.success ? "success" : "error");
        await loadScheduleWorkspace();
    }

    /* ==================== STAFF & MANAGER: COMBOS F&B ==================== */
    async function loadCombosAdmin() {
        const { data } = await apiFetch("/api/combos?activeOnly=false");
        state.combos = Array.isArray(data) ? data : [];
        const tbody = $("combos-table-body");
        tbody.innerHTML = state.combos.map((c) => {
            const stCls = c.status === "AVAILABLE" ? "badge-emerald" : c.status === "OUT_OF_STOCK" ? "badge-gold" : "badge-muted";
            const toggleLabel = c.status === "DISCONTINUED" ? "Mở lại" : "Ngừng bán";
            return `
                <tr>
                    <td data-label="Mã" class="mono"><strong>${esc(c.comboCode)}</strong></td>
                    <td data-label="Tên & Thành phần"><strong>${esc(c.name)}</strong><br><span class="muted-text">${esc(c.itemsIncluded)}</span></td>
                    <td data-label="Đơn giá" class="num mono">${fmtVnd(c.price)}</td>
                    <td data-label="Tồn kho" class="num mono">${c.stockQuantity}</td>
                    <td data-label="Trạng thái"><span class="badge ${stCls}">${esc(STATUS_LABELS[c.status] || c.status)}</span></td>
                    <td data-label="Thao tác" class="actions-col">
                        <div class="row-actions">
                            <button type="button" class="btn btn-secondary btn-sm" data-edit-combo="${c.comboId}">Sửa</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-toggle-combo="${c.comboId}">${toggleLabel}</button>
                        </div>
                    </td>
                </tr>`;
        }).join("");
    }

    function fillComboForm(comboId) {
        const c = state.combos.find((x) => x.comboId === Number(comboId));
        if (!c) return;
        $("combo-id-input").value = c.comboId;
        $("combo-code-input").value = c.comboCode || "";
        $("combo-name-input").value = c.name || "";
        $("combo-items-input").value = c.itemsIncluded || "";
        $("combo-desc-input").value = c.description || "";
        $("combo-price-input").value = c.price || 0;
        $("combo-stock-input").value = c.stockQuantity || 0;
        $("btn-save-combo").textContent = "Cập nhật Combo";
    }

    function resetComboForm() {
        $("save-combo-form").reset();
        $("save-combo-form").classList.remove("was-submitted");
        $("combo-id-input").value = "0";
        $("btn-save-combo").textContent = "Lưu Combo";
    }

    async function handleSaveCombo(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const { data } = await apiFetch("/api/combos", {
            method: "POST",
            body: {
                comboId: $("combo-id-input").value,
                comboCode: $("combo-code-input").value.trim(),
                name: $("combo-name-input").value.trim(),
                itemsIncluded: $("combo-items-input").value.trim(),
                description: $("combo-desc-input").value.trim(),
                price: $("combo-price-input").value,
                stockQuantity: $("combo-stock-input").value
            }
        });
        showToast(data.message || "Đã lưu Combo.", data.success ? "success" : "error");
        if (data.success) {
            resetComboForm();
            await loadCombosAdmin();
        }
    }

    async function handleToggleCombo(comboId) {
        const { data } = await apiFetch("/api/combos", {
            method: "POST",
            body: { action: "toggle", comboId }
        });
        showToast(data.message || "Đã đổi trạng thái Combo.", data.success ? "success" : "error");
        await loadCombosAdmin();
    }

    /* ==================== MANAGER: USER MANAGEMENT ==================== */
    async function loadUsersAdmin() {
        const role = $("users-role-filter")?.value || "ALL";
        const kw = ($("users-search-input")?.value || "").trim();
        const { ok, data } = await apiFetch(`/api/users?role=${encodeURIComponent(role)}&keyword=${encodeURIComponent(kw)}`);
        if (!ok || !Array.isArray(data)) return;
        state.users = data;

        const tbody = $("users-table-body");
        if (!state.users.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="muted-text" style="text-align:center;padding:24px">Không tìm thấy tài khoản nào.</td></tr>`;
            return;
        }
        const myId = state.user ? state.user.userId : -1;
        tbody.innerHTML = state.users.map((u) => {
            const roleBadge = u.role === "MANAGER" ? "badge-danger" : u.role === "STAFF" ? "badge-gold" : "badge-sky";
            const isSelf = u.userId === myId;
            return `
                <tr>
                    <td data-label="Tài khoản" class="mono"><strong>@${esc(u.username)}</strong>${isSelf ? ` <span class="badge badge-muted">Bạn</span>` : ""}</td>
                    <td data-label="Họ tên"><strong>${esc(u.fullName)}</strong></td>
                    <td data-label="Liên hệ">${esc(u.email)}<br><span class="muted-text mono">${esc(u.phone)}</span></td>
                    <td data-label="Vai trò"><span class="badge ${roleBadge}">${esc(ROLE_LABELS[u.role] || u.role)}</span></td>
                    <td data-label="Trạng thái"><span class="badge ${u.status === "ACTIVE" ? "badge-emerald" : "badge-danger"}">${esc(STATUS_LABELS[u.status] || u.status)}</span></td>
                    <td data-label="Thao tác" class="actions-col">
                        <div class="row-actions">
                            <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${u.userId}">Sửa</button>
                            <button type="button" class="btn btn-ghost btn-sm" data-reset-pwd="${u.userId}">Đổi MK</button>
                            ${!isSelf ? `<button type="button" class="btn btn-ghost btn-sm" data-toggle-user="${u.userId}">${u.status === "LOCKED" ? "Mở khóa" : "Khóa"}</button>` : ""}
                        </div>
                    </td>
                </tr>`;
        }).join("");
    }

    function openUserModal(user = null) {
        const form = $("user-modal-form");
        form.reset();
        form.classList.remove("was-submitted");
        $("um-error-banner").hidden = true;

        if (user) {
            $("user-modal-title").textContent = `Chỉnh sửa tài khoản @${user.username}`;
            $("um-user-id").value = user.userId;
            $("um-username").value = user.username;
            $("um-username").disabled = true;
            $("um-username").required = false;
            $("um-role").value = user.role;
            $("um-fullname").value = user.fullName;
            $("um-email").value = user.email;
            $("um-phone").value = user.phone;
            $("um-password-group").hidden = true;
            $("um-password").required = false;
            $("um-submit-btn").textContent = "Cập nhật";
        } else {
            $("user-modal-title").textContent = "Tạo tài khoản nhân sự / thành viên";
            $("um-user-id").value = "0";
            $("um-username").disabled = false;
            $("um-username").required = true;
            $("um-role").value = "STAFF";
            $("um-password-group").hidden = false;
            $("um-password").required = true;
            $("um-submit-btn").textContent = "Tạo tài khoản";
        }
        openDialog("user-modal");
    }

    async function handleUserModalSubmit(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const errBox = $("um-error-banner");
        errBox.hidden = true;
        const userId = Number($("um-user-id").value) || 0;
        const payload = userId > 0
            ? {
                action: "update",
                userId,
                fullName: $("um-fullname").value.trim(),
                email: $("um-email").value.trim(),
                phone: $("um-phone").value.trim(),
                role: $("um-role").value
            }
            : {
                action: "create",
                username: $("um-username").value.trim(),
                password: $("um-password").value,
                fullName: $("um-fullname").value.trim(),
                email: $("um-email").value.trim(),
                phone: $("um-phone").value.trim(),
                role: $("um-role").value
            };

        const { data } = await apiFetch("/api/users", { method: "POST", body: payload });
        if (!data.success) {
            errBox.textContent = data.message || "Không thể lưu tài khoản.";
            errBox.hidden = false;
            return;
        }
        closeDialog("user-modal");
        showToast(data.message, "success");
        await loadUsersAdmin();
    }

    async function handleToggleUserStatus(userId) {
        const u = state.users.find((x) => x.userId === Number(userId));
        if (!u) return;
        const locking = u.status !== "LOCKED";
        const ok = await confirmDialog(
            locking ? "Khóa tài khoản" : "Mở khóa tài khoản",
            locking
                ? `Khóa tài khoản @${u.username} (${u.fullName})? Toàn bộ phiên đăng nhập hiện tại của tài khoản này sẽ bị thu hồi ngay lập tức.`
                : `Mở khóa tài khoản @${u.username} để cho phép đăng nhập trở lại?`,
            locking ? "Khóa ngay" : "Mở khóa"
        );
        if (!ok) return;
        const { data } = await apiFetch("/api/users", {
            method: "POST",
            body: { action: "toggleStatus", userId }
        });
        showToast(data.message, data.success ? "success" : "error");
        await loadUsersAdmin();
    }

    function openResetPwdModal(userId) {
        const u = state.users.find((x) => x.userId === Number(userId));
        if (!u) return;
        $("reset-pwd-form").reset();
        $("reset-pwd-form").classList.remove("was-submitted");
        $("rp-user-id").value = u.userId;
        $("rp-target-desc").textContent = `Đặt lại mật khẩu mới cho tài khoản @${u.username} (${u.fullName}). Các phiên đăng nhập cũ sẽ bị đăng xuất.`;
        openDialog("reset-pwd-modal");
    }

    async function handleResetPwdSubmit(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const { data } = await apiFetch("/api/users", {
            method: "POST",
            body: {
                action: "resetPassword",
                userId: $("rp-user-id").value,
                newPassword: $("rp-new-password").value
            }
        });
        showToast(data.message, data.success ? "success" : "error");
        if (data.success) closeDialog("reset-pwd-modal");
    }

    /* ==================== PROFILE & CHANGE PASSWORD ==================== */
    function syncProfileForm() {
        if (!state.user) return;
        $("profile-avatar-lg").textContent = initialsOf(state.user.fullName);
        $("profile-meta-line").textContent = `@${state.user.username} · ${ROLE_LABELS[state.user.role] || state.user.role}`;
        $("prof-fullname").value = state.user.fullName || "";
        $("prof-email").value = state.user.email || "";
        $("prof-phone").value = state.user.phone || "";
    }

    async function handleProfileUpdate(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const { data } = await apiFetch("/api/auth/profile", {
            method: "POST",
            body: {
                fullName: $("prof-fullname").value.trim(),
                email: $("prof-email").value.trim(),
                phone: $("prof-phone").value.trim()
            }
        });
        if (!data.success) {
            showToast(data.message || "Cập nhật thất bại.", "error");
            return;
        }
        state.user = data.user;
        syncAuthUI();
        form.classList.remove("was-submitted");
        showToast(data.message, "success");
    }

    async function handleChangePassword(e) {
        e.preventDefault();
        const form = e.currentTarget;
        if (!validateForm(form)) return;
        const newPwd = $("pwd-new").value;
        const confirmPwd = $("pwd-confirm").value;
        if (newPwd !== confirmPwd) {
            showToast("Mật khẩu xác nhận không trùng khớp.", "error");
            $("pwd-confirm").focus();
            return;
        }
        const { data } = await apiFetch("/api/auth/change-password", {
            method: "POST",
            body: {
                currentPassword: $("pwd-current").value,
                newPassword: newPwd
            }
        });
        showToast(data.message, data.success ? "success" : "error");
        if (data.success) {
            form.reset();
            form.classList.remove("was-submitted");
        }
    }

    /* ==================== EVENT WIRING ==================== */
    function bindEvents() {
        // Mobile nav toggle
        $("btn-nav-toggle").addEventListener("click", () => {
            const nav = $("primary-nav");
            const open = nav.classList.toggle("is-open");
            $("btn-nav-toggle").setAttribute("aria-expanded", String(open));
        });

        $("brand-home-link").addEventListener("click", (e) => {
            e.preventDefault();
            navigateTo(DEFAULT_VIEW_BY_ROLE[currentRole()] || "view-movies");
        });

        // Primary role-based nav links
        $$("#primary-nav .nav-link").forEach((btn) => {
            btn.addEventListener("click", () => navigateTo(btn.dataset.view));
        });

        // Header Auth & Profile buttons
        $("btn-open-login").addEventListener("click", () => openAuthModal("login"));
        $("btn-open-register").addEventListener("click", () => openAuthModal("register"));
        $("btn-open-profile").addEventListener("click", () => navigateTo("view-profile"));
        $("btn-logout").addEventListener("click", handleLogout);

        // Auth modal tabs & submits
        $$("[data-auth-mode]").forEach((btn) => {
            btn.addEventListener("click", () => switchAuthMode(btn.dataset.authMode));
        });
        $("login-dialog-form").addEventListener("submit", handleLoginSubmit);
        $("register-dialog-form").addEventListener("submit", handleRegisterSubmit);

        // Close buttons & backdrop click on all native <dialog>s
        $$("dialog.app-dialog").forEach((dlg) => {
            dlg.addEventListener("click", (e) => {
                if (e.target === dlg) {
                    if (dlg.id === "confirm-modal") resolveConfirm(false);
                    else dlg.close();
                }
            });
            dlg.addEventListener("cancel", () => {
                if (dlg.id === "confirm-modal" && state.confirmResolver) {
                    const fn = state.confirmResolver;
                    state.confirmResolver = null;
                    fn(false);
                }
            });
        });
        $$("[data-close-dialog]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const id = btn.dataset.closeDialog;
                if (id === "confirm-modal") resolveConfirm(false);
                else closeDialog(id);
            });
        });
        $("btn-confirm-cancel").addEventListener("click", () => resolveConfirm(false));
        $("btn-confirm-ok").addEventListener("click", () => resolveConfirm(true));
        $("btn-print-ticket").addEventListener("click", () => window.print());

        // Password visibility toggles
        document.addEventListener("click", (e) => {
            const toggle = e.target.closest("[data-toggle-pwd]");
            if (toggle) {
                const input = $(toggle.dataset.togglePwd);
                if (!input) return;
                const showing = input.type === "text";
                input.type = showing ? "password" : "text";
                toggle.textContent = showing ? "Hiện" : "Ẩn";
                toggle.setAttribute("aria-pressed", String(!showing));
            }
        });

        // Hero & Movie Catalog actions
        $("btn-hero-book").addEventListener("click", () => state.heroMovieId && openBookingForMovie(state.heroMovieId));
        $("btn-hero-detail").addEventListener("click", () => state.heroMovieId && openMovieDetail(state.heroMovieId));
        $("btn-detail-book").addEventListener("click", () => {
            closeDialog("movie-detail-modal");
            if (state.detailMovieId) openBookingForMovie(state.detailMovieId);
        });
        $("movie-search-form").addEventListener("submit", (e) => {
            e.preventDefault();
            loadPublicCatalog();
        });
        $("filter-movie-status").addEventListener("change", () => loadPublicCatalog());
        $("btn-close-booking").addEventListener("click", () => {
            navigateTo("view-movies");
        });

        // Browser Back / Forward support for dedicated booking page
        window.addEventListener("popstate", () => {
            const hash = window.location.hash || "";
            const match = hash.match(/^#booking\/(\d+)$/);
            if (match && (currentRole() === "GUEST" || currentRole() === "CUSTOMER")) {
                openBookingForMovie(Number(match[1]), { skipHistory: true });
            } else if (state.activeView === "view-booking") {
                navigateTo("view-movies", { skipHistory: true });
            }
        });

        // Online Booking 3-step interactions
        $("btn-hold-seats").addEventListener("click", handleHoldSeats);
        $("btn-release-seats").addEventListener("click", handleReleaseHeldSeats);
        $("btn-booking-to-step2").addEventListener("click", () => advanceOnlineToStep(2));
        $("btn-booking-back-to-step1").addEventListener("click", () => setBookingStep(1, { focus: true }));
        $("btn-booking-to-step3").addEventListener("click", () => advanceOnlineToStep(3));
        $("btn-booking-back-to-step2").addEventListener("click", () => setBookingStep(2, { focus: true }));
        $("btn-rail-edit-combos").addEventListener("click", () => advanceOnlineToStep(2));
        $("btn-clear-booking-combos").addEventListener("click", () => {
            state.bookingCombos = {};
            renderBookingCombos();
            updateBookingSummary();
        });
        $("rail-booking-cta").addEventListener("click", () => {
            if (state.bookingStep === 1) advanceOnlineToStep(2);
            else if (state.bookingStep === 2) advanceOnlineToStep(3);
            else $("online-checkout-form").requestSubmit();
        });
        $$("[data-booking-step]").forEach((btn) => {
            btn.addEventListener("click", () => advanceOnlineToStep(Number(btn.dataset.bookingStep)));
        });
        $("online-checkout-form").addEventListener("submit", handleOnlineCheckout);

        // Customer My Tickets sub-tabs
        $$("[data-mytickets-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const mode = btn.dataset.myticketsTab;
                $$("[data-mytickets-tab]").forEach((b) => {
                    const active = b.dataset.myticketsTab === mode;
                    b.classList.toggle("is-active", active);
                    b.setAttribute("aria-selected", String(active));
                });
                $("my-tickets-panel").hidden = mode !== "tickets";
                $("my-invoices-panel").hidden = mode !== "invoices";
            });
        });

        // POS Counter 3-step events
        $("pos-showtime-select").addEventListener("change", (e) => {
            state.posShowtimeId = Number(e.target.value);
            state.posSelectedSeatIds.clear();
            refreshPosSeatMap();
        });
        $("btn-pos-to-step2").addEventListener("click", () => setPosStep(2, { focus: true }));
        $("btn-pos-skip-to-pay").addEventListener("click", () => setPosStep(3, { focus: true }));
        $("btn-pos-back-to-step1").addEventListener("click", () => setPosStep(1, { focus: true }));
        $("btn-pos-to-step3").addEventListener("click", () => setPosStep(3, { focus: true }));
        $("btn-pos-back-to-step2").addEventListener("click", () => setPosStep(2, { focus: true }));
        $("btn-pos-rail-edit-combos").addEventListener("click", () => setPosStep(2, { focus: true }));
        $("btn-clear-pos-combos").addEventListener("click", () => {
            state.posCombos = {};
            renderComboCardsGrid($("pos-combo-grid"), state.posCombos, "pos");
            updatePosTotals();
        });
        $("rail-pos-cta").addEventListener("click", () => {
            if (state.posStep === 1) setPosStep(2, { focus: true });
            else if (state.posStep === 2) setPosStep(3, { focus: true });
            else $("pos-checkout-form").requestSubmit();
        });
        $$("[data-pos-step]").forEach((btn) => {
            btn.addEventListener("click", () => setPosStep(Number(btn.dataset.posStep), { focus: true }));
        });
        $$('input[name="posPaymentMethod"]').forEach((radio) => {
            radio.addEventListener("change", updatePosTotals);
        });
        $("pos-cash-received").addEventListener("input", updatePosTotals);
        $$("[data-cash-preset]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const val = btn.dataset.cashPreset;
                if (val === "EXACT") {
                    const { grandTotal } = computeTotals(state.posSeatMap, state.posSelectedSeatIds, state.posCombos);
                    $("pos-cash-received").value = String(Math.round(grandTotal));
                } else {
                    $("pos-cash-received").value = val;
                }
                updatePosTotals();
            });
        });
        $("pos-checkout-form").addEventListener("submit", handlePosCheckout);

        // Gate Check-in events
        $("qr-checkin-form").addEventListener("submit", (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            if (!validateForm(form)) return;
            const code = $("qr-code-input").value.trim();
            form.reset();
            form.classList.remove("was-submitted");
            performCheckIn(code);
        });
        $("tickets-search-input").addEventListener("input", renderAllTicketsTable);
        $("tickets-status-filter").addEventListener("change", renderAllTicketsTable);

        // Dashboard events
        $("btn-refresh-dashboard").addEventListener("click", loadDashboardReport);
        $("ledger-search-input").addEventListener("input", renderInvoiceLedger);
        $("ledger-channel-filter").addEventListener("change", renderInvoiceLedger);

        // Schedule & Movie Admin events
        $$("[data-sched-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const tab = btn.dataset.schedTab;
                $$("[data-sched-tab]").forEach((b) => {
                    const active = b.dataset.schedTab === tab;
                    b.classList.toggle("is-active", active);
                    b.setAttribute("aria-selected", String(active));
                });
                $("sched-sub-showtimes").hidden = tab !== "showtimes";
                $("sched-sub-movies").hidden = tab !== "movies";
            });
        });
        $("timeline-date").addEventListener("change", renderScheduleTimeline);
        ["sched-movie-id", "sched-date", "sched-time"].forEach((id) => {
            $(id).addEventListener("change", updateScheduleEndPreview);
        });
        $("create-showtime-form").addEventListener("submit", handleCreateShowtime);
        $("save-movie-form").addEventListener("submit", handleSaveMovie);
        $("btn-reset-movie-form").addEventListener("click", resetMovieForm);

        // Combos Admin events
        $("save-combo-form").addEventListener("submit", handleSaveCombo);
        $("btn-reset-combo-form").addEventListener("click", resetComboForm);

        // Users Admin events
        $("btn-open-create-user").addEventListener("click", () => openUserModal(null));
        $("users-search-input").addEventListener("input", loadUsersAdmin);
        $("users-role-filter").addEventListener("change", loadUsersAdmin);
        $("user-modal-form").addEventListener("submit", handleUserModalSubmit);
        $("reset-pwd-form").addEventListener("submit", handleResetPwdSubmit);

        // Profile events
        $("profile-update-form").addEventListener("submit", handleProfileUpdate);
        $("change-password-form").addEventListener("submit", handleChangePassword);

        // Delegated click handlers for dynamic lists & tables
        document.addEventListener("click", (e) => {
            const bookBtn = e.target.closest("[data-book-movie]");
            if (bookBtn) { openBookingForMovie(bookBtn.dataset.bookMovie); return; }

            const detBtn = e.target.closest("[data-detail-movie]");
            if (detBtn) { openMovieDetail(detBtn.dataset.detailMovie); return; }

            const datePill = e.target.closest("[data-booking-date]");
            if (datePill) {
                state.bookingDateFilter = datePill.dataset.bookingDate;
                renderBookingShowtimes();
                return;
            }

            const showBtn = e.target.closest("[data-select-showtime]");
            if (showBtn) { selectBookingShowtime(showBtn.dataset.selectShowtime); return; }

            const seatBtn = e.target.closest("[data-seat-id]");
            if (seatBtn && !seatBtn.disabled) {
                const sid = Number(seatBtn.dataset.seatId);
                if (seatBtn.dataset.pos === "1") togglePosSeat(sid);
                else toggleOnlineSeat(sid);
                return;
            }

            const comboStep = e.target.closest("[data-combo-step]");
            if (comboStep) {
                const [scope, cidStr, deltaStr] = comboStep.dataset.comboStep.split(":");
                const cid = Number(cidStr);
                const delta = Number(deltaStr);
                const combo = state.activeCombos.find((x) => x.comboId === cid);
                if (!combo) return;
                const map = scope === "pos" ? state.posCombos : state.bookingCombos;
                const next = Math.max(0, Math.min(combo.stockQuantity, (map[cid] || 0) + delta));
                if (next === 0) delete map[cid];
                else map[cid] = next;
                if (scope === "pos") {
                    renderComboCardsGrid($("pos-combo-grid"), state.posCombos, "pos");
                    updatePosTotals();
                } else {
                    renderBookingCombos();
                    updateBookingSummary();
                }
                return;
            }

            const qrBtn = e.target.closest("[data-view-qr]");
            if (qrBtn) {
                const t = state.tickets.find((x) => x.ticketCode === qrBtn.dataset.viewQr);
                if (t) openTicketsModal([t]);
                return;
            }

            const quickCi = e.target.closest("[data-quick-checkin]");
            if (quickCi) { performCheckIn(quickCi.dataset.quickCheckin); return; }

            const cancelTkt = e.target.closest("[data-cancel-ticket]");
            if (cancelTkt) { handleCancelTicket(cancelTkt.dataset.cancelTicket); return; }

            const cancelSt = e.target.closest("[data-cancel-showtime]");
            if (cancelSt) { handleCancelShowtime(cancelSt.dataset.cancelShowtime); return; }

            const editMovie = e.target.closest("[data-edit-movie]");
            if (editMovie) { fillMovieForm(editMovie.dataset.editMovie); return; }

            const discMovie = e.target.closest("[data-discontinue-movie]");
            if (discMovie) { handleDiscontinueMovie(discMovie.dataset.discontinueMovie); return; }

            const editCombo = e.target.closest("[data-edit-combo]");
            if (editCombo) { fillComboForm(editCombo.dataset.editCombo); return; }

            const toggleCombo = e.target.closest("[data-toggle-combo]");
            if (toggleCombo) { handleToggleCombo(toggleCombo.dataset.toggleCombo); return; }

            const editUser = e.target.closest("[data-edit-user]");
            if (editUser) {
                const u = state.users.find((x) => x.userId === Number(editUser.dataset.editUser));
                if (u) openUserModal(u);
                return;
            }

            const resetPwd = e.target.closest("[data-reset-pwd]");
            if (resetPwd) { openResetPwdModal(resetPwd.dataset.resetPwd); return; }

            const toggleUser = e.target.closest("[data-toggle-user]");
            if (toggleUser) { handleToggleUserStatus(toggleUser.dataset.toggleUser); return; }
        });
    }

    /* ==================== INITIALIZATION ==================== */
    async function init() {
        bindEvents();
        if (state.token) {
            const { ok, data } = await apiFetch("/api/auth/me");
            if (ok && data.success && data.user) {
                state.user = data.user;
            } else {
                state.token = "";
                localStorage.removeItem(TOKEN_KEY);
            }
        }
        syncAuthUI();
        const role = currentRole();
        const bookingHash = (window.location.hash || "").match(/^#booking\/(\d+)$/);
        if (bookingHash && (role === "GUEST" || role === "CUSTOMER")) {
            await loadPublicCatalog();
            await openBookingForMovie(Number(bookingHash[1]), { skipHistory: true });
        } else {
            navigateTo(DEFAULT_VIEW_BY_ROLE[role] || "view-movies", { skipHistory: true, instant: true });
        }
    }

    document.addEventListener("DOMContentLoaded", init);
})();

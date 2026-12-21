/* Breeze Zone Platform — shared Supabase data layer for admin + technician.
 *
 * Honesty rules enforced here:
 *  - No config  -> no client, apps show the "Not Connected" setup screen.
 *  - No fake/local database, no hardcoded statistics. Every number shown
 *    comes from a live Supabase query; failures surface as errors.
 *  - Only the public anon/publishable key is used in the browser; RLS and
 *    RPCs in Supabase are the security boundary. Service-role work
 *    (invites, sending notifications) belongs in Edge Functions.
 *
 * Schema (supabase/migrations): profiles, customers, service_categories,
 * services, staff, bookings, booking_status_history, assignments,
 * invoices, invoice_items, payments, expenses, notifications,
 * notification_templates, reviews, portfolio_projects, portfolio_images,
 * site_settings, activity_logs, booking_photos, job_photos.
 * RPCs: create_booking, assign_booking, technician_update_job_status.
 */
(function () {
  "use strict";

  var raw = window.BZ_CONFIG || window.BREEZE_CONFIG || {};
  var config = {
    supabaseUrl: (raw.supabaseUrl || "").replace(/\/+$/, ""),
    supabaseAnonKey: raw.supabaseAnonKey || raw.supabasePublishableKey || "",
    businessName: raw.businessName || "Breeze Zone",
    currency: raw.currency || "AED",
    locale: raw.locale || "en-AE",
    timezone: raw.timezone || "Asia/Dubai",
    whatsappNumber: raw.whatsappNumber || "",
    bookingBucket: raw.bookingBucket || "booking-photos",
    buckets: Object.assign(
      { jobPhotos: "job-photos", receipts: "receipts", portfolio: "portfolio" },
      raw.buckets || {}
    ),
    edgeFunctions: Object.assign(
      { inviteUser: "invite-user", sendNotification: "send-notification" },
      raw.edgeFunctions || {}
    )
  };

  function isPlaceholder(v) {
    return !v || /YOUR[-_]|example|placeholder/i.test(String(v));
  }
  var connected =
    /^https:\/\/.+\.supabase\.(co|in)$/i.test(config.supabaseUrl) &&
    !isPlaceholder(config.supabaseUrl) &&
    !isPlaceholder(config.supabaseAnonKey) &&
    config.supabaseAnonKey.length >= 20;

  var supabase = null;
  if (connected && window.supabase && window.supabase.createClient) {
    supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }

  /* ---------------- small utilities ---------------- */
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(v) {
    var n = Number(v);
    if (!isFinite(n)) return "—";
    try {
      return new Intl.NumberFormat(config.locale, {
        style: "currency", currency: config.currency, maximumFractionDigits: 2
      }).format(n);
    } catch (e) { return config.currency + " " + n.toFixed(2); }
  }
  function fmtDate(v) {
    if (!v) return "—";
    var d = new Date(v);
    if (isNaN(d)) return String(v);
    return d.toLocaleDateString(config.locale, { timeZone: config.timezone, day: "2-digit", month: "short", year: "numeric" });
  }
  function fmtDateTime(v) {
    if (!v) return "—";
    var d = new Date(v);
    if (isNaN(d)) return String(v);
    return d.toLocaleString(config.locale, { timeZone: config.timezone, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function todayISO() {
    return new Date().toLocaleDateString("en-CA", { timeZone: config.timezone });
  }
  function titleCase(s) {
    return String(s || "").replace(/[_-]+/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function badge(status) {
    var s = String(status || "—").toLowerCase();
    var cls = "badge";
    if (["completed", "paid", "confirmed", "approved", "active", "published", "sent", "done", "resolved", "converted", "present", "work_completed", "customer_approval", "invoice_generated"].indexOf(s) >= 0) cls += " ok";
    else if (["pending", "draft", "in_progress", "en_route", "assigned", "accepted", "partially_paid", "contacted", "quotation_sent", "late", "half_day", "arrived", "work_started", "rescheduled"].indexOf(s) >= 0) cls += " warn";
    else if (["cancelled", "no_show", "failed", "rejected", "refunded", "overdue", "inactive", "void", "lost", "absent"].indexOf(s) >= 0) cls += " bad";
    else if (["new", "open"].indexOf(s) >= 0) cls += " goldb";
    return '<span class="' + cls + '">' + esc(titleCase(s)) + "</span>";
  }
  function errText(e) {
    if (!e) return "Unknown error";
    return e.message || e.error_description || e.details || String(e);
  }
  function toast(msg, kind) {
    var box = document.getElementById("toasts");
    if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
    var t = document.createElement("div");
    t.className = "toast " + (kind || "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(function () { t.remove(); }, kind === "err" ? 8000 : 4500);
  }
  function emptyState(title, sub) {
    return '<div class="empty"><div class="big">○</div><strong>' + esc(title || "Nothing here yet") +
      "</strong>" + (sub ? '<div class="small">' + esc(sub) + "</div>" : "") + "</div>";
  }
  function errorBox(msg) {
    return '<div class="notice err"><strong>Could not load real data.</strong><br>' + esc(msg) +
      '<div class="small">Check the Supabase table/RLS policy for this module — no sample data is shown instead.</div></div>';
  }
  function loading() { return '<div class="spinner" aria-label="Loading"></div>'; }

  /* ---------------- modal ---------------- */
  var modalCleanup = null;
  function openModal(html, opts) {
    closeModal();
    var ov = document.createElement("div");
    ov.className = "overlay"; ov.id = "bzOverlay";
    ov.innerHTML = '<div class="modal' + (opts && opts.wide ? " wide" : "") + '" role="dialog" aria-modal="true">' + html + "</div>";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeModal(); });
    document.body.appendChild(ov);
    var first = ov.querySelector("input,select,textarea,button:not(.xbtn)");
    if (first) first.focus();
    return ov;
  }
  function closeModal() {
    var ov = document.getElementById("bzOverlay");
    if (ov) ov.remove();
    if (modalCleanup) { modalCleanup(); modalCleanup = null; }
  }
  function confirmDialog(title, body, confirmLabel) {
    return new Promise(function (resolve) {
      var ov = openModal(
        '<div class="modalhead"><h2>' + esc(title) + '</h2><button class="xbtn" data-x aria-label="Close">×</button></div>' +
        "<p>" + esc(body) + "</p>" +
        '<div class="modalfoot"><button class="btn" data-no>Cancel</button>' +
        '<button class="btn danger" data-yes>' + esc(confirmLabel || "Confirm") + "</button></div>"
      );
      ov.querySelector("[data-yes]").onclick = function () { closeModal(); resolve(true); };
      ov.querySelector("[data-no]").onclick = function () { closeModal(); resolve(false); };
      ov.querySelector("[data-x]").onclick = function () { closeModal(); resolve(false); };
    });
  }

  /* ---------------- table resolution with fallbacks ---------------- */
  var resolvedTables = {}; // candidatesKey -> table name (memory only)
  function isMissingTable(e) {
    if (!e) return false;
    var m = (e.message || "") + " " + (e.code || "");
    return /42P01|PGRST205|PGRST202|does not exist|Could not find the table|schema cache/i.test(m);
  }
  function isMissingColumn(e) {
    if (!e) return false;
    var m = (e.message || "") + " " + (e.code || "");
    return /42703|PGRST204|column .* does not exist|Could not find the '.*' column/i.test(m);
  }
  async function resolveTable(candidates) {
    var list = Array.isArray(candidates) ? candidates : [candidates];
    var key = list.join("|");
    if (resolvedTables[key]) return resolvedTables[key];
    for (var i = 0; i < list.length; i++) {
      var r = await supabase.from(list[i]).select("*", { head: true, count: "exact" }).limit(0);
      if (!r.error) { resolvedTables[key] = list[i]; return list[i]; }
      if (!isMissingTable(r.error)) { resolvedTables[key] = list[i]; return list[i]; } // exists but RLS/permission — surface real error later
    }
    return list[0]; // none exist: use first so the real error is shown
  }

  /* Query helper: build(q) receives the PostgREST builder and returns it.
     Returns {data, error, table}. Never fabricates rows. */
  async function query(candidates, build) {
    if (!supabase) return { data: null, error: { message: "Not connected to Supabase." }, table: null };
    var table = await resolveTable(candidates);
    var q = supabase.from(table).select("*");
    if (build) q = build(q) || q;
    var r = await q;
    return { data: r.data, error: r.error, count: r.count, table: table };
  }
  async function countRows(candidates, build) {
    if (!supabase) return { count: null, error: { message: "Not connected." } };
    var table = await resolveTable(candidates);
    var q = supabase.from(table).select("*", { head: true, count: "exact" });
    if (build) q = build(q) || q;
    var r = await q;
    return { count: r.error ? null : (r.count || 0), error: r.error, table: table };
  }
  async function insertRow(candidates, payload) {
    var table = await resolveTable(candidates);
    var r = await supabase.from(table).insert(payload).select().single();
    return { data: r.data, error: r.error, table: table };
  }
  async function updateRow(candidates, id, payload, idCol) {
    var table = await resolveTable(candidates);
    var r = await supabase.from(table).update(payload).eq(idCol || "id", id).select().single();
    return { data: r.data, error: r.error, table: table };
  }
  async function deleteRow(candidates, id, idCol) {
    var table = await resolveTable(candidates);
    var r = await supabase.from(table).delete().eq(idCol || "id", id);
    return { error: r.error, table: table };
  }
  /* Activity logs are written by database triggers (append-only, no
     client insert policy), so this is intentionally a no-op kept for
     call-site clarity. */
  async function logActivity() { return; }

  /* ---------------- storage ---------------- */
  async function uploadFile(bucketCandidates, path, file) {
    var list = Array.isArray(bucketCandidates) ? bucketCandidates : [bucketCandidates];
    var lastErr = null;
    for (var i = 0; i < list.length; i++) {
      var r = await supabase.storage.from(list[i]).upload(path, file, { upsert: false, contentType: file.type || undefined });
      if (!r.error) return { bucket: list[i], path: path, error: null };
      lastErr = r.error;
      if (!/not found|Bucket/i.test(r.error.message || "")) break;
    }
    return { bucket: null, path: null, error: lastErr };
  }
  async function signedUrl(bucket, path, seconds) {
    if (!bucket || !path) return null;
    var r = await supabase.storage.from(bucket).createSignedUrl(path, seconds || 3600);
    return r.error ? null : r.data.signedUrl;
  }
  function safeFileName(name) {
    return String(name || "file").toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").slice(-80) || "file";
  }

  /* ---------------- export / print ---------------- */
  function downloadCSV(filename, rows) {
    if (!rows || !rows.length) { toast("No rows to export.", "warn"); return; }
    var cols = Object.keys(rows[0]);
    var lines = [cols.join(",")].concat(rows.map(function (r) {
      return cols.map(function (c) {
        var v = r[c] == null ? "" : (typeof r[c] === "object" ? JSON.stringify(r[c]) : String(r[c]));
        return '"' + v.replace(/"/g, '""') + '"';
      }).join(",");
    }));
    var blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  /* Excel opens this HTML table as a spreadsheet (.xls). Labelled as
     Excel export in the UI; CSV export remains available separately. */
  function downloadExcel(filename, title, rows) {
    if (!rows || !rows.length) { toast("No rows to export.", "warn"); return; }
    var cols = Object.keys(rows[0]);
    var html = "<html><head><meta charset=\"utf-8\"></head><body><h3>" + esc(title || filename) +
      "</h3><table border=\"1\"><thead><tr>" +
      cols.map(function (c) { return "<th>" + esc(titleCase(c)) + "</th>"; }).join("") +
      "</tr></thead><tbody>" + rows.map(function (r) {
        return "<tr>" + cols.map(function (c) {
          var v = r[c] == null ? "" : (typeof r[c] === "object" ? JSON.stringify(r[c]) : String(r[c]));
          return "<td>" + esc(v) + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table></body></html>";
    var blob = new Blob(["\ufeff" + html], { type: "application/vnd.ms-excel;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function printHTML(html) {
    var area = document.getElementById("printArea");
    if (!area) { area = document.createElement("div"); area.id = "printArea"; document.body.appendChild(area); }
    area.innerHTML = html;
    window.print(); // user chooses "Save as PDF" in the print dialog
  }

  /* ---------------- charts (canvas, real data only) ---------------- */
  function setupCanvas(cv) {
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || 600, h = cv.clientHeight || 240;
    cv.width = w * dpr; cv.height = h * dpr;
    var ctx = cv.getContext("2d"); ctx.scale(dpr, dpr);
    return { ctx: ctx, w: w, h: h };
  }
  function drawBarChart(cv, labels, values, color) {
    if (!cv) return;
    var s = setupCanvas(cv), ctx = s.ctx, pad = 34, base = s.h - 28, top = 14;
    var max = Math.max.apply(null, values.concat([1]));
    ctx.strokeStyle = "#dbe5f1"; ctx.fillStyle = "#64748b"; ctx.font = "11px system-ui";
    for (var g = 0; g <= 4; g++) {
      var y = base - (base - top) * g / 4;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(s.w - 8, y); ctx.stroke();
      ctx.fillText(String(Math.round(max * g / 4)), 4, y + 4);
    }
    var slot = (s.w - pad - 12) / Math.max(labels.length, 1);
    values.forEach(function (v, i) {
      var bh = (base - top) * v / max, x = pad + i * slot + slot * 0.18, bw = slot * 0.64;
      ctx.fillStyle = color || "#1673e6";
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, base - bh, bw, bh, [4, 4, 0, 0]); else ctx.rect(x, base - bh, bw, bh);
      ctx.fill();
      ctx.fillStyle = "#16283f"; ctx.textAlign = "center";
      if (v) ctx.fillText(String(v), x + bw / 2, base - bh - 4);
      ctx.fillStyle = "#64748b";
      if (labels.length <= 16 || i % 2 === 0) ctx.fillText(labels[i], x + bw / 2, base + 16);
      ctx.textAlign = "left";
    });
  }
  function drawLineChart(cv, labels, series) {
    if (!cv) return;
    var s = setupCanvas(cv), ctx = s.ctx, pad = 44, base = s.h - 28, top = 14;
    var max = 1;
    series.forEach(function (sr) { sr.values.forEach(function (v) { if (v > max) max = v; }); });
    ctx.strokeStyle = "#dbe5f1"; ctx.fillStyle = "#64748b"; ctx.font = "11px system-ui";
    for (var g = 0; g <= 4; g++) {
      var y = base - (base - top) * g / 4;
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(s.w - 8, y); ctx.stroke();
      ctx.fillText(String(Math.round(max * g / 4)), 4, y + 4);
    }
    var step = (s.w - pad - 16) / Math.max(labels.length - 1, 1);
    labels.forEach(function (lb, i) {
      ctx.fillStyle = "#64748b"; ctx.textAlign = "center";
      ctx.fillText(lb, pad + i * step, base + 16); ctx.textAlign = "left";
    });
    series.forEach(function (sr) {
      ctx.strokeStyle = sr.color; ctx.lineWidth = 2.5; ctx.beginPath();
      sr.values.forEach(function (v, i) {
        var x = pad + i * step, y = base - (base - top) * v / max;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      sr.values.forEach(function (v, i) {
        var x = pad + i * step, y = base - (base - top) * v / max;
        ctx.fillStyle = sr.color; ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill();
      });
      ctx.lineWidth = 1;
    });
  }

  /* ---------------- auth / setup screen ---------------- */
  function setupScreenHTML(appLabel) {
    return '<div class="authwrap"><div class="authcard wide">' +
      '<div class="brandmark"><div class="logo">BZ</div><div><div class="name">' + esc(config.businessName) +
      '</div><div class="sub">' + esc(appLabel) + "</div></div></div>" +
      '<span class="badge bad">Not Connected</span>' +
      "<h2 style=\"margin-top:.7rem\">Supabase is not configured yet</h2>" +
      "<p class=\"muted\">This app runs only on real Supabase data — there is no demo mode and no sample data. " +
      "Login stays disabled until the project is connected.</p>" +
      '<div class="setupsteps"><strong>Setup (one time)</strong><ol>' +
      "<li>Create/open your project at <code>supabase.com</code> and run the platform schema migration (tables + RLS + RPCs).</li>" +
      "<li>Copy <code>assets/config.example.js</code> to <code>assets/config.js</code>.</li>" +
      "<li>In Supabase → Settings → API, copy the <strong>Project URL</strong> and the <strong>anon / publishable key</strong> into <code>config.js</code>. Never use the service_role key in the browser.</li>" +
      "<li>Create the private Storage buckets named in the config (job photos, receipts, portfolio).</li>" +
      "<li>Create staff users in Supabase Auth and give each a <code>profiles</code> row with the right role (admin / technician).</li>" +
      "<li>Reload this page.</li></ol></div>" +
      '<div class="field"><label>Email</label><input type="email" disabled placeholder="Login disabled — not connected"></div>' +
      '<div class="field"><label>Password</label><input type="password" disabled placeholder="Login disabled — not connected"></div>' +
      '<button class="btn primary" disabled style="width:100%;justify-content:center">Sign in (disabled)</button>' +
      '<p class="small muted" style="margin-top:.8rem">Current config: ' +
      (isPlaceholder(config.supabaseUrl) ? "no project URL set" : esc(config.supabaseUrl)) + ".</p>" +
      "</div></div>";
  }
  function loginScreenHTML(appLabel) {
    return '<div class="authwrap"><div class="authcard">' +
      '<div class="brandmark"><div class="logo">BZ</div><div><div class="name">' + esc(config.businessName) +
      '</div><div class="sub">' + esc(appLabel) + "</div></div></div>" +
      "<h2>Sign in</h2><p class=\"muted small\">Use the staff account created for you in Supabase Auth.</p>" +
      '<form id="bzLoginForm">' +
      '<div class="field"><label for="bzEmail">Email</label><input id="bzEmail" type="email" required autocomplete="username"></div>' +
      '<div class="field"><label for="bzPassword">Password</label><input id="bzPassword" type="password" required autocomplete="current-password"></div>' +
      '<div id="bzLoginError"></div>' +
      '<button class="btn primary" type="submit" id="bzLoginBtn" style="width:100%;justify-content:center">Sign in</button>' +
      '<button class="btn" type="button" id="bzForgot" style="width:100%;justify-content:center;margin-top:.5rem">Forgot password</button>' +
      "</form></div></div>";
  }
  async function getProfile(userId) {
    var r = await query(["profiles"], function (q) { return q.eq("id", userId).limit(1); });
    if (r.error) return { profile: null, error: r.error };
    return { profile: (r.data && r.data[0]) || null, error: null };
  }
  /* Boots an app: renders setup/login as needed, else calls onReady(user, profile).
     allowedRoles: array; if profile role is outside it, access is refused
     in the UI as well (RLS remains the real boundary). */
  async function boot(rootEl, appLabel, allowedRoles, onReady) {
    if (!connected || !supabase) { rootEl.innerHTML = setupScreenHTML(appLabel); return; }
    var sess = await supabase.auth.getSession();
    var user = sess.data && sess.data.session && sess.data.session.user;
    if (!user) {
      rootEl.innerHTML = loginScreenHTML(appLabel);
      var form = document.getElementById("bzLoginForm");
      form.onsubmit = async function (e) {
        e.preventDefault();
        var btn = document.getElementById("bzLoginBtn");
        btn.disabled = true; btn.textContent = "Signing in…";
        var r = await supabase.auth.signInWithPassword({
          email: document.getElementById("bzEmail").value.trim(),
          password: document.getElementById("bzPassword").value
        });
        if (r.error) {
          document.getElementById("bzLoginError").innerHTML =
            '<div class="notice err">' + esc(errText(r.error)) + "</div>";
          btn.disabled = false; btn.textContent = "Sign in";
          return;
        }
        boot(rootEl, appLabel, allowedRoles, onReady);
      };
      document.getElementById("bzForgot").onclick = async function () {
        var email = document.getElementById("bzEmail").value.trim();
        if (!email) { toast("Enter your email first.", "warn"); return; }
        var r = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.href });
        toast(r.error ? errText(r.error) : "Password reset email sent (if the account exists).", r.error ? "err" : "ok");
      };
      return;
    }
    var pr = await getProfile(user.id);
    var profile = pr.profile;
    var role = profile && String(profile.role || "").toLowerCase();
    if (allowedRoles && role && allowedRoles.indexOf(role) < 0) {
      rootEl.innerHTML = '<div class="authwrap"><div class="authcard">' +
        '<div class="brandmark"><div class="logo">BZ</div><div><div class="name">' + esc(config.businessName) +
        '</div><div class="sub">' + esc(appLabel) + "</div></div></div>" +
        '<div class="notice err"><strong>Access denied.</strong> Your account role is “' + esc(role) +
        '”, which cannot use this app. Ask an admin to update your profile role.</div>' +
        '<button class="btn" id="bzSignOut" style="width:100%;justify-content:center">Sign out</button></div></div>';
      document.getElementById("bzSignOut").onclick = async function () {
        await supabase.auth.signOut(); location.reload();
      };
      return;
    }
    onReady(user, profile, pr.error);
  }
  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    location.reload();
  }
  async function setPassword() {
    var pw = prompt("Enter a new password (at least 8 characters):");
    if (!pw) return;
    if (pw.length < 8) { alert("Password must be at least 8 characters."); return; }
    var pw2 = prompt("Enter the same password again:");
    if (pw !== pw2) { alert("Passwords do not match. Please try again."); return; }
    var r = await supabase.auth.updateUser({ password: pw });
    if (r.error) alert("Could not set password: " + r.error.message);
    else alert("Password set. Use it to sign in from now on.");
  }

  window.BZ = {
    config: config, connected: connected && !!supabase, supabase: supabase,
    esc: esc, money: money, fmtDate: fmtDate, fmtDateTime: fmtDateTime,
    todayISO: todayISO, titleCase: titleCase, badge: badge, errText: errText,
    toast: toast, emptyState: emptyState, errorBox: errorBox, loading: loading,
    openModal: openModal, closeModal: closeModal, confirmDialog: confirmDialog,
    resolveTable: resolveTable, query: query, countRows: countRows,
    insertRow: insertRow, updateRow: updateRow, deleteRow: deleteRow,
    logActivity: logActivity, uploadFile: uploadFile, signedUrl: signedUrl,
    safeFileName: safeFileName, downloadCSV: downloadCSV, downloadExcel: downloadExcel, printHTML: printHTML,
    drawBarChart: drawBarChart, drawLineChart: drawLineChart,
    isMissingTable: isMissingTable, isMissingColumn: isMissingColumn,
    boot: boot, signOut: signOut, setPassword: setPassword, getProfile: getProfile
  };
})();

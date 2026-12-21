/* Breeze Zone — Technician app.
 * Shows only the signed-in technician's own assignments — enforced by
 * Supabase RLS (assignments_own_select / bookings_technician_select via
 * current_staff_id()); the staff_id filter here is for usability.
 * Status changes go through the technician_update_job_status RPC, which
 * validates transitions server-side (technicians have no direct UPDATE
 * on bookings/assignments). Before/after photos go to the private
 * job-photos bucket with a row in job_photos; customer photos are read
 * from booking_photos. */
(function () {
  "use strict";
  var BZ = window.BZ, esc = BZ.esc;
  var root = document.getElementById("app");
  var state = { user: null, profile: null, staff: null, filter: "active", jobs: [] };

  var FLOW = ["assigned", "accepted", "en_route", "in_progress", "completed"];
  var NEXT_LABEL = {
    assigned: "Accept job", accepted: "On the way", en_route: "Start work", in_progress: "Mark completed"
  };

  function bookingOf(job) { return job.booking || {}; }
  function bookingDate(b) {
    return (b.scheduled_start ? String(b.scheduled_start).slice(0, 10) : null) || b.preferred_date || null;
  }
  function bookingTime(b) {
    if (b.scheduled_start) return BZ.fmtDateTime(b.scheduled_start);
    return [b.preferred_time_from, b.preferred_time_to].filter(Boolean)
      .map(function (x) { return String(x).slice(0, 5); }).join("–");
  }
  function custOf(job) { return job.customer || {}; }
  function serviceOf(job) { return (job.service && job.service.name_en) || (job.category && job.category.name_en) || "Service job"; }

  async function findStaff() {
    var r = await BZ.query(["staff"], function (q) { return q.eq("profile_id", state.user.id).limit(1); });
    return (!r.error && r.data && r.data[0]) || null;
  }

  async function loadJobs() {
    if (!state.staff) { state.jobs = []; return { error: null }; }
    var r = await BZ.query(["assignments"], function (q) {
      return q.eq("staff_id", state.staff.id).order("assigned_at", { ascending: false }).limit(200);
    });
    if (r.error) return { error: r.error };
    var assignments = r.data || [];
    var ids = assignments.map(function (a) { return a.booking_id; }).filter(Boolean);
    var bookings = {}, customers = {}, services = {}, categories = {};
    if (ids.length) {
      var br = await BZ.query(["bookings"], function (q) { return q.in("id", ids).limit(200); });
      if (br.error) return { error: br.error };
      (br.data || []).forEach(function (b) { bookings[b.id] = b; });
      var custIds = (br.data || []).map(function (b) { return b.customer_id; }).filter(Boolean);
      var svcIds = (br.data || []).map(function (b) { return b.service_id; }).filter(Boolean);
      var catIds = (br.data || []).map(function (b) { return b.category_id; }).filter(Boolean);
      var joins = await Promise.all([
        custIds.length ? BZ.query(["customers"], function (q) { return q.in("id", custIds).limit(200); }) : { data: [] },
        svcIds.length ? BZ.query(["services"], function (q) { return q.in("id", svcIds).limit(200); }) : { data: [] },
        catIds.length ? BZ.query(["service_categories"], function (q) { return q.in("id", catIds).limit(200); }) : { data: [] }
      ]);
      (joins[0].data || []).forEach(function (c) { customers[c.id] = c; });
      (joins[1].data || []).forEach(function (x) { services[x.id] = x; });
      (joins[2].data || []).forEach(function (x) { categories[x.id] = x; });
    }
    state.jobs = assignments.map(function (a) {
      var b = bookings[a.booking_id] || null;
      return Object.assign({}, a, {
        booking: b,
        customer: b ? customers[b.customer_id] || null : null,
        service: b ? services[b.service_id] || null : null,
        category: b ? categories[b.category_id] || null : null
      });
    });
    return { error: null };
  }

  function renderShell() {
    var who = (state.profile && (state.profile.full_name || state.profile.email)) || state.user.email;
    root.innerHTML =
      '<div class="shell"><div class="main">' +
      '<header class="topbar"><div class="brandmark" style="margin:0"><div class="logo">BZ</div>' +
      '<div><div class="name">' + esc(BZ.config.businessName) + '</div><div class="sub">Technician</div></div></div>' +
      '<div class="spacer"></div><span class="small muted hide-sm">' + esc(who) + "</span>" +
      '<button class="btn sm" id="refresh">↻ Refresh</button>' +
      '<button class="btn sm" id="signOut">Sign out</button></header>' +
      '<main class="content" id="content" style="max-width:900px">' + BZ.loading() + "</main></div></div>";
    document.getElementById("signOut").onclick = BZ.signOut;
    document.getElementById("refresh").onclick = renderJobs;
  }

  async function renderJobs() {
    var el = document.getElementById("content");
    el.innerHTML = BZ.loading();
    var r = await loadJobs();
    if (r.error) { el.innerHTML = BZ.errorBox(BZ.errText(r.error)); return; }
    var today = BZ.todayISO();
    var counts = {
      today: state.jobs.filter(function (j) { return bookingDate(bookingOf(j)) === today && j.status !== "completed" && j.status !== "cancelled"; }).length,
      active: state.jobs.filter(function (j) { return ["completed", "cancelled"].indexOf(j.status) < 0; }).length,
      completed: state.jobs.filter(function (j) { return j.status === "completed"; }).length
    };
    var list = state.jobs.filter(function (j) {
      if (state.filter === "today") return bookingDate(bookingOf(j)) === today;
      if (state.filter === "active") return ["completed", "cancelled"].indexOf(j.status) < 0;
      if (state.filter === "completed") return j.status === "completed";
      return true;
    });
    el.innerHTML =
      (!state.staff ? '<div class="notice warn"><strong>No staff record is linked to your login yet</strong>, so no jobs can be shown. ' +
        "Ask an admin to link your staff record (Admin → Staff → Linked login profile) to this account.</div>" : "") +
      '<div class="cards" style="grid-template-columns:repeat(3,1fr)">' +
      '<div class="stat goldtop"><div class="label">Today</div><div class="value">' + counts.today + '</div><div class="sub">Jobs scheduled</div></div>' +
      '<div class="stat"><div class="label">Active</div><div class="value">' + counts.active + '</div><div class="sub">Not completed</div></div>' +
      '<div class="stat"><div class="label">Completed</div><div class="value">' + counts.completed + '</div><div class="sub">All time shown</div></div></div>' +
      '<div class="tabs">' + [["today", "Today"], ["active", "Active"], ["completed", "Completed"], ["all", "All"]].map(function (t) {
        return '<button data-filter="' + t[0] + '"' + (state.filter === t[0] ? ' class="active"' : "") + ">" + t[1] + "</button>";
      }).join("") + "</div>" +
      (list.length ? list.map(jobCard).join("")
        : BZ.emptyState("No jobs here", state.filter === "today" ? "Nothing scheduled for you today." : "Assignments from the office will appear here."));
    el.querySelector(".tabs").onclick = function (e) {
      var b = e.target.closest("[data-filter]"); if (!b) return;
      state.filter = b.dataset.filter; renderJobs();
    };
    el.querySelectorAll("[data-open]").forEach(function (b) {
      b.onclick = function () {
        var job = state.jobs.filter(function (j) { return String(j.id) === b.dataset.open; })[0];
        if (job) openJob(job);
      };
    });
  }

  function jobCard(job) {
    var b = bookingOf(job), c = custOf(job);
    var phone = c.whatsapp || c.phone || "";
    return '<article class="jobcard"><div style="display:flex;gap:.6rem;align-items:flex-start;flex-wrap:wrap">' +
      "<h3 style=\"flex:1\">" + esc(serviceOf(job)) + "</h3>" + BZ.badge(job.status) + "</div>" +
      '<div class="muted small">' + esc(b.reference || String(job.booking_id || "").slice(0, 8)) +
      " · " + esc(BZ.fmtDate(bookingDate(b))) + (bookingTime(b) ? " · " + esc(bookingTime(b)) : "") + "</div>" +
      "<div style=\"margin:.4rem 0\">" + esc(c.full_name || "Customer") +
      (phone ? ' · <a href="tel:' + esc(phone) + '">' + esc(phone) + "</a>" : "") + "</div>" +
      '<div class="small muted">' + esc([b.address, b.area, b.city].filter(Boolean).join(", ") || "Address not provided") + "</div>" +
      (b.description ? '<p class="small">' + esc(b.description) + "</p>" : "") +
      '<div class="statusrow"><button class="btn primary sm" data-open="' + esc(job.id) + '">Open job</button>' +
      (phone ? '<a class="btn sm" href="https://wa.me/' + esc(phone.replace(/[^0-9]/g, "")) + '" target="_blank" rel="noopener">WhatsApp customer</a>' : "") +
      "</div></article>";
  }

  /* Status via technician_update_job_status RPC. Accepting sends booking
     status 'assigned' (assignment becomes 'accepted' server-side). */
  async function setStatus(job, nextAssignmentStatus, note) {
    var bookingStatus = nextAssignmentStatus === "accepted" ? "assigned" : nextAssignmentStatus;
    var r = await BZ.supabase.rpc("technician_update_job_status", {
      p_booking_id: job.booking_id, p_new_status: bookingStatus, p_note: note || null
    });
    if (r.error) { BZ.toast(BZ.errText(r.error), "err"); return false; }
    BZ.toast("Status updated: " + BZ.titleCase(nextAssignmentStatus), "ok");
    return true;
  }

  async function openJob(job) {
    var b = bookingOf(job), c = custOf(job);
    var ov = BZ.openModal(
      '<div class="modalhead"><h2>' + esc(serviceOf(job)) + " " + BZ.badge(job.status) +
      '</h2><button class="xbtn" data-x aria-label="Close">×</button></div><div id="jobBody">' + BZ.loading() + "</div>",
      { wide: true });
    ov.querySelector("[data-x]").onclick = BZ.closeModal;
    var parts = await Promise.all([
      BZ.query(["booking_status_history"], function (q) { return q.eq("booking_id", job.booking_id).order("created_at", { ascending: false }).limit(50); }),
      BZ.query(["job_photos"], function (q) { return q.eq("booking_id", job.booking_id).limit(50); }),
      BZ.query(["booking_photos"], function (q) { return q.eq("booking_id", job.booking_id).limit(50); })
    ]);
    var history = parts[0];
    var photos = { error: parts[1].error && parts[2].error ? parts[1].error : null,
      data: (parts[1].data || []).map(function (x) { return Object.assign({ _bucket: BZ.config.buckets.jobPhotos }, x); })
        .concat((parts[2].data || []).map(function (x) { return Object.assign({ _bucket: BZ.config.bookingBucket }, x); })) };
    var body = document.getElementById("jobBody");
    if (!body) return;
    var idx = FLOW.indexOf(job.status);
    var next = idx >= 0 && idx < FLOW.length - 1 ? FLOW[idx + 1] : null;
    var phone = c.whatsapp || c.phone || "";
    body.innerHTML =
      '<dl class="kv">' +
      "<dt>Reference</dt><dd>" + esc(b.reference || String(job.booking_id || "").slice(0, 8)) + "</dd>" +
      "<dt>Customer</dt><dd>" + esc(c.full_name || "—") + (phone ? ' · <a href="tel:' + esc(phone) + '">' + esc(phone) + "</a>" : "") + "</dd>" +
      "<dt>When</dt><dd>" + esc(BZ.fmtDate(bookingDate(b))) + " " + esc(bookingTime(b)) + "</dd>" +
      "<dt>Address</dt><dd>" + esc([b.address, b.area, b.city].filter(Boolean).join(", ") || "—") + "</dd>" +
      "<dt>Problem</dt><dd>" + esc(b.description || "—") + "</dd></dl>" +

      "<h3 style=\"margin-top:1.1rem\">Job status</h3><div class=\"statusrow\">" +
      FLOW.map(function (s, i) {
        return '<span class="badge' + (i <= idx ? " ok" : " grey") + '">' + BZ.titleCase(s) + "</span>";
      }).join('<span class="muted">→</span>') + "</div>" +
      (next ? '<button class="btn primary" id="jobNext">' + esc(NEXT_LABEL[job.status] || ("Mark " + BZ.titleCase(next))) + "</button>"
        : '<p class="small muted">This job is ' + esc(BZ.titleCase(job.status)) + ".</p>") +

      "<h3 style=\"margin-top:1.2rem\">Photos — before / after</h3><div id=\"jobPhotos\">" +
      (photos.error ? BZ.errorBox(BZ.errText(photos.error))
        : (photos.data && photos.data.length ? BZ.loading() : '<p class="small muted">No photos yet. Add before photos when you arrive and after photos when done.</p>')) +
      "</div>" +
      '<div class="grid2" style="margin-top:.6rem">' +
      '<div class="field"><label>Before photo</label><input type="file" id="photoBefore" accept="image/*" capture="environment"></div>' +
      '<div class="field"><label>After photo</label><input type="file" id="photoAfter" accept="image/*" capture="environment"></div></div>' +
      '<button class="btn" id="uploadPhotos">Upload selected photos</button> <span id="upResult" class="small muted"></span>' +

      "<h3 style=\"margin-top:1.2rem\">Office notes</h3>" +
      (b.internal_notes ? '<p class="small" style="white-space:pre-wrap">' + esc(b.internal_notes) + "</p>"
        : '<p class="small muted">No office notes.</p>') +
      (job.notes ? '<p class="small">Assignment note: ' + esc(job.notes) + "</p>" : "") +
      "<h3 style=\"margin-top:1rem\">History</h3>" +
      (history.error ? BZ.errorBox(BZ.errText(history.error))
        : (history.data && history.data.length
          ? '<ul class="timeline">' + history.data.map(function (h) {
              return "<li>" + esc(BZ.titleCase(h.old_status || "—")) + " → <strong>" + esc(BZ.titleCase(h.new_status || "")) + "</strong>" +
                (h.note ? " — " + esc(h.note) : "") +
                '<div class="small muted">' + esc(BZ.fmtDateTime(h.created_at)) + "</div></li>";
            }).join("") + "</ul>"
          : '<p class="small muted">No history yet.</p>')) +
      '<div class="field" style="margin-top:.8rem"><label>Note for the office (sent with your next status update)</label>' +
      '<input type="text" id="jobNote" placeholder="e.g. Customer not home, gate locked…"></div>' +
      '<div class="modalfoot"><button class="btn" data-x2>Close</button></div>';
    body.querySelector("[data-x2]").onclick = BZ.closeModal;

    if (!photos.error && photos.data && photos.data.length) {
      var html = '<div class="photogrid">';
      for (var i = 0; i < photos.data.length; i++) {
        var p = photos.data[i];
        var url = await BZ.signedUrl(p._bucket, p.storage_path);
        html += "<figure>" + (url ? '<img src="' + esc(url) + '" alt="Job photo">' : '<div class="empty">No preview</div>') +
          "<figcaption>" + esc(BZ.titleCase(p.photo_type || "photo")) + " · " + esc(BZ.fmtDate(p.created_at)) + "</figcaption></figure>";
      }
      var ph = document.getElementById("jobPhotos");
      if (ph) ph.innerHTML = html + "</div>";
    }

    var nextBtn = document.getElementById("jobNext");
    if (nextBtn) nextBtn.onclick = async function () {
      nextBtn.disabled = true;
      if (await setStatus(job, next, document.getElementById("jobNote").value.trim() || null)) { job.status = next; BZ.closeModal(); renderJobs(); }
      else nextBtn.disabled = false;
    };

    document.getElementById("uploadPhotos").onclick = async function () {
      var picks = [
        ["before", document.getElementById("photoBefore").files[0]],
        ["after", document.getElementById("photoAfter").files[0]]
      ].filter(function (p) { return p[1]; });
      var out = document.getElementById("upResult");
      if (!picks.length) { BZ.toast("Choose a before and/or after photo first.", "warn"); return; }
      out.textContent = "Uploading…";
      for (var i = 0; i < picks.length; i++) {
        var type = picks[i][0], file = picks[i][1];
        var path = job.booking_id + "/" + type + "-" + Date.now() + "-" + BZ.safeFileName(file.name);
        var up = await BZ.uploadFile([BZ.config.buckets.jobPhotos], path, file);
        if (up.error) { out.textContent = "Upload failed: " + BZ.errText(up.error); return; }
        var ins = await BZ.insertRow(["job_photos"], {
          booking_id: job.booking_id, assignment_id: job.id,
          staff_id: state.staff ? state.staff.id : null, photo_type: type,
          storage_path: up.path, uploaded_by: state.user.id
        });
        if (ins.error) {
          out.textContent = "Photo uploaded to storage but its database row failed: " + BZ.errText(ins.error);
          return;
        }
        if (ins.error) {
          out.textContent = "Photo uploaded to storage but its database row failed: " + BZ.errText(ins.error);
          return;
        }
      }
      BZ.toast("Photos uploaded.", "ok");
      openJob(job);
    };
  }

  BZ.boot(root, "Technician", ["technician", "admin", "manager"], async function (user, profile) {
    state.user = user; state.profile = profile;
    renderShell();
    state.staff = await findStaff();
    renderJobs();
  });
})();

/*
 * Breeze Zone — booking form integration.
 *
 * Two modes, decided by assets/config.js (window.BZ_CONFIG):
 *
 * 1. DATABASE MODE (supabaseUrl + supabaseAnonKey filled in):
 *    - Calls the Supabase RPC `create_booking` (see docs/SETUP.md for the
 *      exact contract the SQL must implement). The booking is created as
 *      PENDING — never auto-confirmed. Confirmation happens only when
 *      staff reply to the customer.
 *    - If the customer attached a photo, it is uploaded AFTER the booking
 *      exists, to the PRIVATE Storage bucket (default "booking-photos")
 *      at path {booking_id}/{upload_token}/{file}. The upload_token is a
 *      one-purpose secret returned by the RPC so the storage INSERT
 *      policy can verify this upload belongs to that booking. If the RPC
 *      returns no token, the path is {booking_id}/{file}.
 *    - If the photo upload fails, the booking stays saved/pending and
 *      the customer is asked to attach the photo on WhatsApp instead.
 *    - If the RPC itself fails, nothing is claimed as saved: the
 *      customer sees an error plus a WhatsApp link carrying their
 *      details so the request is not lost.
 *
 * 2. WHATSAPP FALLBACK MODE (config empty / placeholders):
 *    - Preserves the original behaviour: builds a wa.me link with the
 *      request details and opens WhatsApp. The form clearly states that
 *      nothing is saved on the website and a selected photo must be
 *      attached inside the WhatsApp chat (wa.me links cannot carry
 *      files).
 *
 * Duplicate protection: the submit button is disabled while a request
 * is in flight, and every distinct payload gets an idempotency key
 * (UUID). Retrying the same unchanged payload reuses the same key, so
 * the RPC can return the original booking instead of creating a second
 * one. Editing the form after a success re-arms it for a new request.
 *
 * No external libraries: plain fetch against the Supabase REST APIs.
 * Only the anon (publishable) key is used; never a service_role key.
 */
(function () {
  "use strict";

  var form = document.getElementById("quoteForm");
  if (!form) return;

  var cfg = window.BZ_CONFIG || {};
  var WA_NUMBER = String(cfg.whatsappNumber || "971543026312").replace(/\D/g, "");
  var BUCKET = cfg.bookingBucket || "booking-photos";
  var MAX_PHOTO = cfg.maxPhotoBytes > 0 ? cfg.maxPhotoBytes : 10485760;

  function isPlaceholder(v) {
    return !v || /YOUR[-_]|example|placeholder|xxxx/i.test(String(v));
  }
  var SUPABASE_URL = String(cfg.supabaseUrl || "").replace(/\/+$/, "");
  var ANON_KEY = String(cfg.supabaseAnonKey || "");
  var DB_MODE =
    /^https:\/\//i.test(SUPABASE_URL) &&
    !isPlaceholder(SUPABASE_URL) &&
    ANON_KEY.length >= 20 &&
    !isPlaceholder(ANON_KEY);

  function lang() {
    return document.documentElement.lang === "ar" ? "ar" : "en";
  }
  function t(en, ar) {
    return lang() === "ar" ? ar : en;
  }
  function $(id) {
    return document.getElementById(id);
  }

  /* ---------- mode-dependent copy (kept truthful in both modes) ------ */
  function setCopy(el, en, ar) {
    if (!el) return;
    el.dataset.en = en;
    el.dataset.ar = ar;
    el.textContent = lang() === "ar" ? ar : en;
  }
  function applyModeCopy() {
    var note = $("formNote"),
      photoNote = $("photoNote"),
      consentText = $("consentText"),
      submitBtn = $("fSubmit");
    if (DB_MODE) {
      setCopy(
        note,
        "Send this form and your request is saved for our team as “pending”. It is NOT confirmed yet — your booking is confirmed only when our team replies to you.",
        "أرسل هذا النموذج وسيُحفظ طلبك لدى فريقنا بحالة «قيد الانتظار». وهو غير مؤكَّد بعد — يُؤكَّد حجزك فقط عندما يرد عليك فريقنا."
      );
      setCopy(
        photoNote,
        "Optional: attach one photo of the problem (JPG, PNG, WebP or HEIC, up to 10 MB). It is uploaded privately with your request after you send the form.",
        "اختياري: أرفق صورة واحدة للمشكلة (JPG أو PNG أو WebP أو HEIC، حتى 10 ميغابايت). تُرفع بشكل خاص مع طلبك بعد إرسال النموذج."
      );
      setCopy(
        consentText,
        "I agree that Breeze Zone may store these details and contact me by phone / WhatsApp / email to arrange this service.",
        "أوافق على أن تحفظ بريز زون هذه التفاصيل وتتواصل معي بالهاتف / واتساب / البريد لترتيب هذه الخدمة."
      );
      if (!state.done) {
        setCopy(submitBtn, "Send booking request", "إرسال طلب الحجز");
      }
    } else {
      setCopy(
        note,
        "This form opens WhatsApp with your request — nothing is saved on this website. Your booking is confirmed only when our team replies on WhatsApp.",
        "يفتح هذا النموذج واتساب مع طلبك — ولا يُحفظ شيء على هذا الموقع. ويُؤكَّد حجزك فقط عندما يرد فريقنا عبر واتساب."
      );
      setCopy(
        photoNote,
        "Have a photo? A photo cannot be attached through this form — after WhatsApp opens, attach the photo in that chat so we can see the problem.",
        "لديك صورة؟ لا يمكن إرفاق صورة عبر هذا النموذج — بعد فتح واتساب، أرفق الصورة في المحادثة لنرى المشكلة."
      );
      setCopy(
        consentText,
        "I agree that Breeze Zone may contact me by phone / WhatsApp / email about this request.",
        "أوافق على أن تتواصل معي بريز زون بالهاتف / واتساب / البريد بخصوص هذا الطلب."
      );
      if (!state.done) {
        setCopy(submitBtn, "Send request on WhatsApp", "إرسال الطلب عبر واتساب");
      }
    }
  }

  /* ---------- service preselect (unchanged behaviour) ---------------- */
  function preselect(v) {
    var sel = $("fService");
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === v) {
        sel.value = v;
        return true;
      }
    }
    return false;
  }
  try {
    var q = new URLSearchParams(location.search).get("service");
    if (q) preselect(q);
  } catch (e) {
    /* older browser: preselect simply does not happen */
  }
  document.querySelectorAll("[data-preselect]").forEach(function (a) {
    a.addEventListener("click", function () {
      preselect(a.dataset.preselect);
    });
  });

  /* ---------- validation --------------------------------------------- */
  var MSG = {
    service: { en: "Please choose a service.", ar: "يرجى اختيار خدمة." },
    name: { en: "Please add your name.", ar: "يرجى إضافة اسمك." },
    phone: {
      en: "Please add a valid phone / WhatsApp number.",
      ar: "يرجى إضافة رقم هاتف / واتساب صحيح."
    },
    email: {
      en: "That email does not look right — or leave it empty.",
      ar: "هذا البريد لا يبدو صحيحًا — أو اتركه فارغًا."
    },
    property: {
      en: "Please choose the property type.",
      ar: "يرجى اختيار نوع العقار."
    },
    area: {
      en: "Please add your area in Al Ain or Abu Dhabi.",
      ar: "يرجى إضافة منطقتك في العين أو أبوظبي."
    },
    address: {
      en: "Please add the full address (building / villa, street).",
      ar: "يرجى إضافة العنوان الكامل (المبنى / الفيلا، الشارع)."
    },
    date: {
      en: "That date is in the past — please choose today or later.",
      ar: "هذا التاريخ في الماضي — يرجى اختيار اليوم أو لاحقًا."
    },
    msg: {
      en: "Please describe the problem in a few words.",
      ar: "يرجى وصف المشكلة بكلمات قليلة."
    },
    photoType: {
      en: "That file is not a photo we can accept — please choose a JPG, PNG, WebP or HEIC image.",
      ar: "هذا الملف ليس صورة مقبولة — يرجى اختيار صورة JPG أو PNG أو WebP أو HEIC."
    },
    photoSize: {
      en: "That photo is larger than 10 MB — please choose a smaller one, or send it on WhatsApp after booking.",
      ar: "هذه الصورة أكبر من 10 ميغابايت — يرجى اختيار صورة أصغر، أو إرسالها عبر واتساب بعد الحجز."
    },
    consent: {
      en: "Please tick the consent box so we may contact you about this request.",
      ar: "يرجى تحديد مربع الموافقة حتى نتمكن من التواصل معك بخصوص هذا الطلب."
    }
  };

  function setErr(id, errId, key) {
    var el = $(id),
      er = $(errId);
    if (!el || !er) return !key;
    if (key) {
      er.textContent = MSG[key][lang()];
      er.style.display = "block";
      el.setAttribute("aria-invalid", "true");
      return false;
    }
    er.textContent = "";
    er.style.display = "none";
    el.removeAttribute("aria-invalid");
    return true;
  }

  function readForm() {
    var sel = $("fService"),
      prop = $("fProperty"),
      photoInput = $("fPhoto");
    return {
      service: sel.value,
      serviceLabel:
        sel.selectedIndex >= 0
          ? sel.options[sel.selectedIndex].dataset.en || sel.value
          : sel.value,
      name: $("fName").value.trim(),
      phone: $("fPhone").value.trim(),
      email: $("fEmail").value.trim(),
      propertyType: prop ? prop.value : "",
      propertyLabel:
        prop && prop.selectedIndex >= 0
          ? prop.options[prop.selectedIndex].dataset.en || prop.value
          : "",
      area: $("fArea").value.trim(),
      address: $("fAddress") ? $("fAddress").value.trim() : "",
      date: $("fDate").value,
      time: $("fTime").value,
      message: $("fMsg").value.trim(),
      consent: $("fConsent") ? $("fConsent").checked : false,
      photo: photoInput && photoInput.files ? photoInput.files[0] : null
    };
  }

  function validate(d) {
    var today = new Date(),
      pad = function (n) {
        return (n < 10 ? "0" : "") + n;
      },
      todayStr =
        today.getFullYear() + "-" + pad(today.getMonth() + 1) + "-" + pad(today.getDate());
    var ok = true,
      firstBad = null;
    function chk(cond, id, errId, key) {
      var r = setErr(id, errId, cond ? null : key);
      if (!r) {
        ok = false;
        if (!firstBad) firstBad = $(id);
      }
    }
    chk(!!d.service, "fService", "eService", "service");
    chk(d.name.length >= 2, "fName", "eName", "name");
    var digits = d.phone.replace(/\D/g, "");
    chk(digits.length >= 7 && digits.length <= 15, "fPhone", "ePhone", "phone");
    chk(!d.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email), "fEmail", "eEmail", "email");
    chk(!!d.propertyType, "fProperty", "eProperty", "property");
    chk(d.area.length >= 3, "fArea", "eArea", "area");
    chk(d.address.length >= 5, "fAddress", "eAddress", "address");
    chk(!d.date || d.date >= todayStr, "fDate", "eDate", "date");
    chk(d.message.length >= 3, "fMsg", "eMsg", "msg");
    if (d.photo) {
      var typeOk = /^image\/(jpeg|png|webp|heic|heif)$/i.test(d.photo.type || "");
      chk(typeOk, "fPhoto", "ePhoto", "photoType");
      if (typeOk) chk(d.photo.size <= MAX_PHOTO, "fPhoto", "ePhoto", "photoSize");
    } else {
      setErr("fPhoto", "ePhoto", null);
    }
    chk(d.consent, "fConsent", "eConsent", "consent");
    return { ok: ok, firstBad: firstBad, todayStr: todayStr };
  }

  /* ---------- WhatsApp message (fallback + follow-up) ---------------- */
  function whatsappUrl(d, reference, note) {
    var lines = ["Hello Breeze Zone, I would like to request a service."];
    if (reference) lines.push("Reference: " + reference);
    lines.push("Service: " + d.serviceLabel, "Name: " + d.name, "Phone: " + d.phone);
    if (d.email) lines.push("Email: " + d.email);
    if (d.propertyLabel) lines.push("Property type: " + d.propertyLabel);
    lines.push("Area: " + d.area);
    if (d.address) lines.push("Address: " + d.address);
    if (d.date) lines.push("Preferred date: " + d.date + (d.time ? " at " + d.time : ""));
    else if (d.time) lines.push("Preferred time: " + d.time);
    lines.push("Problem: " + d.message);
    if (note) lines.push(note);
    return "https://wa.me/" + WA_NUMBER + "?text=" + encodeURIComponent(lines.join("\n"));
  }

  function localReference(todayStr) {
    var chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789",
      code = "";
    for (var i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return "BZ-" + todayStr.replace(/-/g, "") + "-" + code;
  }

  /* ---------- result box ---------------------------------------------- */
  function showResult(html, isWarning) {
    var box = $("formSuccess");
    box.innerHTML = html;
    box.classList.toggle("form-warning", !!isWarning);
    box.style.display = "block";
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function waLink(url, en, ar) {
    return (
      '<a href="' + esc(url) + '" target="_blank" rel="noopener" ' +
      'style="text-decoration:underline;font-weight:800">' + esc(t(en, ar)) + "</a>"
    );
  }

  /* ---------- duplicate / idempotency state --------------------------- */
  var state = {
    busy: false,
    done: false,
    idempotencyKey: null,
    payloadFingerprint: null
  };

  function newUuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16);
    (window.crypto || {}).getRandomValues
      ? crypto.getRandomValues(b)
      : b.forEach(function (_, i) {
          b[i] = Math.floor(Math.random() * 256);
        });
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map
      .call(b, function (x) {
        return ("0" + x.toString(16)).slice(-2);
      })
      .join("");
    return (
      hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) +
      "-" + hex.slice(16, 20) + "-" + hex.slice(20)
    );
  }

  function idempotencyKeyFor(d) {
    var fingerprint = JSON.stringify([
      d.service, d.name, d.phone, d.email, d.propertyType, d.area,
      d.address, d.date, d.time, d.message,
      d.photo ? d.photo.name + ":" + d.photo.size : ""
    ]);
    if (state.payloadFingerprint !== fingerprint || !state.idempotencyKey) {
      state.payloadFingerprint = fingerprint;
      state.idempotencyKey = newUuid();
    }
    return state.idempotencyKey;
  }

  function setBusy(busy) {
    state.busy = busy;
    var btn = $("fSubmit");
    btn.disabled = busy || state.done;
    form.setAttribute("aria-busy", busy ? "true" : "false");
    if (busy) {
      btn.dataset.prevLabel = btn.textContent;
      btn.textContent = t("Sending… please wait", "جارٍ الإرسال… يرجى الانتظار");
    } else if (!state.done) {
      applyModeCopy();
    }
  }

  /* After a successful database booking, editing any field re-arms the
     form for a genuinely new request (new idempotency key). */
  form.addEventListener("input", function () {
    if (state.done && !state.busy) {
      state.done = false;
      state.idempotencyKey = null;
      state.payloadFingerprint = null;
      $("fSubmit").disabled = false;
      applyModeCopy();
    }
  });

  /* ---------- Supabase calls (REST, anon key only) -------------------- */
  function fetchWithTimeout(url, options, ms) {
    if (window.AbortController) {
      var ctrl = new AbortController();
      options.signal = ctrl.signal;
      var timer = setTimeout(function () {
        ctrl.abort();
      }, ms);
      return fetch(url, options).then(
        function (r) {
          clearTimeout(timer);
          return r;
        },
        function (e) {
          clearTimeout(timer);
          throw e;
        }
      );
    }
    return fetch(url, options);
  }

  function supabaseHeaders(extra) {
    var h = {
      apikey: ANON_KEY,
      Authorization: "Bearer " + ANON_KEY
    };
    if (extra) for (var k in extra) h[k] = extra[k];
    return h;
  }

  /*
   * RPC contract (docs/SETUP.md): create_booking(...) returns one row
   * { booking_id, reference, status, upload_token } — or the same as a
   * single JSON object. status must be "pending" for a new request.
   * Repeating a call with the same p_idempotency_key must return the
   * original booking, not create a duplicate.
   */
  function createBooking(d, idempotencyKey) {
    var payload = {
      p_idempotency_key: idempotencyKey,
      p_service: d.service,
      p_customer_name: d.name,
      p_phone: d.phone,
      p_email: d.email || null,
      p_property_type: d.propertyType,
      p_area: d.area,
      p_address: d.address,
      p_preferred_date: d.date || null,
      p_preferred_time: d.time || null,
      p_message: d.message,
      p_consent: true,
      p_locale: lang(),
      p_source: "website"
    };
    return fetchWithTimeout(
      SUPABASE_URL + "/rest/v1/rpc/create_booking",
      {
        method: "POST",
        headers: supabaseHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload)
      },
      20000
    ).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch (e) {
          data = null;
        }
        if (!res.ok) {
          var err = new Error("create_booking failed: HTTP " + res.status);
          err.status = res.status;
          err.detail = data;
          throw err;
        }
        var row = Array.isArray(data) ? data[0] : data;
        if (!row || !(row.booking_id || row.id)) {
          throw new Error("create_booking returned no booking id");
        }
        return {
          bookingId: row.booking_id || row.id,
          reference: row.reference || row.booking_reference || null,
          status: row.status || "pending",
          uploadToken: row.upload_token || null
        };
      });
    });
  }

  function safeFileName(name) {
    var clean = String(name || "photo")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(-80);
    return clean || "photo.jpg";
  }

  /*
   * Upload to the private bucket AFTER the booking exists.
   * Path: {booking_id}/{upload_token}/{file}  (token segment omitted
   * when the RPC did not return one). The storage INSERT policy is
   * responsible for checking the booking exists (and, when a token is
   * present, that it matches) and is recent — see docs/SETUP.md.
   */
  function uploadPhoto(booking, file) {
    var path =
      booking.bookingId +
      "/" +
      (booking.uploadToken ? encodeURIComponent(booking.uploadToken) + "/" : "") +
      Date.now() +
      "-" +
      safeFileName(file.name);
    return fetchWithTimeout(
      SUPABASE_URL +
        "/storage/v1/object/" +
        encodeURIComponent(BUCKET) +
        "/" +
        path.split("/").map(encodeURIComponent).join("/"),
      {
        method: "POST",
        headers: supabaseHeaders({
          "Content-Type": file.type || "application/octet-stream",
          "x-upsert": "false"
        }),
        body: file
      },
      60000
    ).then(function (res) {
      if (!res.ok) {
        var err = new Error("photo upload failed: HTTP " + res.status);
        err.status = res.status;
        throw err;
      }
      return path;
    });
  }

  /* ---------- submit --------------------------------------------------- */
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (state.busy || state.done) return;

    var d = readForm();
    var v = validate(d);
    var err = $("formErr");
    if (!v.ok) {
      err.style.display = "block";
      if (v.firstBad) v.firstBad.focus();
      return;
    }
    err.style.display = "none";

    if (!DB_MODE) {
      /* WhatsApp fallback — nothing is saved anywhere. */
      var ref = localReference(v.todayStr);
      var url = whatsappUrl(
        d,
        ref,
        d.photo
          ? "I have a photo of the problem — I will attach it here in this chat."
          : "I will attach a photo here if needed."
      );
      showResult(
        t(
          "<b>Your request is ready — it has NOT been saved on this website.</b> " +
            "Your reference is <b>" + esc(ref) + "</b>. WhatsApp is opening — press send there" +
            (d.photo ? ", and attach your photo in that chat" : ", and attach a photo if needed") +
            ". Your booking is confirmed only when our team replies. ",
          "<b>طلبك جاهز — ولم يُحفظ على هذا الموقع.</b> " +
            "رقمك المرجعي هو <b dir=\"ltr\">" + esc(ref) + "</b>. يفتح واتساب الآن — اضغط إرسال هناك" +
            (d.photo ? "، وأرفق صورتك في المحادثة" : "، وأرفق صورة إن لزم") +
            ". يُؤكَّد الحجز فقط عندما يرد فريقنا. "
        ) + waLink(url, "Open WhatsApp again", "فتح واتساب مجددًا")
      );
      window.__bzLastRequest = { reference: ref, url: url, saved: false };
      window.open(url, "_blank");
      return;
    }

    /* Database mode. */
    setBusy(true);
    var key = idempotencyKeyFor(d);
    createBooking(d, key)
      .then(function (booking) {
        var finish = function (photoState) {
          state.done = true;
          setBusy(false);
          var btn = $("fSubmit");
          btn.disabled = true;
          setCopy(btn, "Request received — pending", "تم استلام الطلب — قيد الانتظار");
          var refText = booking.reference
            ? t(
                " Your reference is <b>" + esc(booking.reference) + "</b>.",
                " رقمك المرجعي هو <b dir=\"ltr\">" + esc(booking.reference) + "</b>."
              )
            : "";
          var waUrl = whatsappUrl(
            d,
            booking.reference,
            photoState === "failed"
              ? "I already sent this request on the website, but my photo did not upload — I will attach it here."
              : "I already sent this request on the website."
          );
          var html = t(
            "<b>Thank you — your request has been received and is pending.</b>" +
              refText +
              " It is NOT confirmed yet: our team will contact you to confirm the time and price.",
            "<b>شكرًا — تم استلام طلبك وهو قيد الانتظار.</b>" +
              refText +
              " وهو غير مؤكَّد بعد: سيتواصل معك فريقنا لتأكيد الموعد والسعر."
          );
          if (photoState === "uploaded") {
            html += t(" Your photo was received with the request.", " وتم استلام صورتك مع الطلب.");
          } else if (photoState === "failed") {
            html += t(
              " <b>Your photo could not be uploaded</b> — your request is still saved. Please attach the photo on WhatsApp so we can see the problem: ",
              " <b>تعذّر رفع صورتك</b> — لكن طلبك محفوظ. يرجى إرفاق الصورة عبر واتساب لنرى المشكلة: "
            );
          } else {
            html += t(
              " For a faster reply you can also message us on WhatsApp: ",
              " لرد أسرع يمكنك أيضًا مراسلتنا عبر واتساب: "
            );
          }
          html += waLink(waUrl, "Message us on WhatsApp", "راسلنا عبر واتساب");
          showResult(html, photoState === "failed");
          window.__bzLastRequest = {
            reference: booking.reference,
            bookingId: booking.bookingId,
            status: booking.status,
            photo: photoState,
            saved: true
          };
        };

        if (d.photo) {
          return uploadPhoto(booking, d.photo).then(
            function () {
              finish("uploaded");
            },
            function () {
              finish("failed");
            }
          );
        }
        finish("none");
      })
      .catch(function () {
        /* Nothing was saved (or we cannot prove it was). Say so plainly
           and hand the customer a WhatsApp link with their details.
           The same idempotency key is kept, so pressing send again
           with unchanged details cannot create a duplicate. */
        setBusy(false);
        var url = whatsappUrl(
          d,
          null,
          "The website could not save my request, so I am sending it here instead." +
            (d.photo ? " I will attach my photo in this chat." : "")
        );
        showResult(
          t(
            "<b>Sorry — we could not save your request just now, so it is NOT booked yet.</b> " +
              "Please check your connection and press send again, or send the same details on WhatsApp: ",
            "<b>عذرًا — تعذّر حفظ طلبك الآن، لذا فهو غير محجوز بعد.</b> " +
              "يرجى التحقق من الاتصال والضغط على إرسال مجددًا، أو إرسال نفس التفاصيل عبر واتساب: "
          ) + waLink(url, "Send on WhatsApp instead", "الإرسال عبر واتساب بدلًا من ذلك"),
          true
        );
        window.__bzLastRequest = { saved: false, url: url };
      });
  });

  applyModeCopy();
  /* Keep mode copy correct after the EN/AR toggle rewrites [data-en]. */
  var langBtn = $("langToggle");
  if (langBtn) {
    langBtn.addEventListener("click", function () {
      setTimeout(applyModeCopy, 0);
    });
  }

  /* Exposed for manual testing / diagnostics only. */
  window.__bzBooking = { databaseMode: DB_MODE, bucket: BUCKET };
})();

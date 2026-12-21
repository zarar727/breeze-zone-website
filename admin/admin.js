/* Breeze Zone — Admin app. All data is live Supabase data (see platform.js).
   Modules: Overview, Enquiries, Bookings, Jobs / Work Orders, Customers,
   Calendar, Services, Staff (+attendance/leave/salary), Assignments,
   Invoices, Payments, Expenses, Reports, Notifications, Reviews &
   Portfolio, Website Content, Settings, Users & Roles, Activity Logs.
   Enquiries/jobs/staff-records need migration
   20261221214900_enquiries_jobs_staff_records.sql applied. */
(function () {
  "use strict";
  var BZ = window.BZ, esc = BZ.esc;
  var root = document.getElementById("app");
  var state = { user: null, profile: null, module: "overview", refs: {}, cal: null, report: null, ov: { range: "month", from: "", to: "" } };

  var BOOKING_STATUSES = ["pending", "confirmed", "assigned", "en_route", "in_progress", "completed", "cancelled", "no_show"];
  var ASSIGNMENT_STATUSES = ["assigned", "accepted", "en_route", "in_progress", "completed", "cancelled"];

  var NAV = [
    ["overview", "Overview", "▦"], ["enquiries", "Enquiries", "✉"], ["bookings", "Bookings", "▤"],
    ["jobs", "Jobs / Work Orders", "⚒"], ["customers", "Customers", "◉"],
    ["calendar", "Calendar", "▦"], ["services", "Services", "⚙"], ["staff", "Staff", "♟"],
    ["assignments", "Assignments", "⇄"], ["invoices", "Invoices", "▧"], ["payments", "Payments", "◈"],
    ["expenses", "Expenses", "▥"], ["reports", "Reports", "↗"], ["notifications", "Notifications", "✉"],
    ["reviews", "Reviews & Portfolio", "★"], ["content", "Website Content", "▨"],
    ["settings", "Settings", "⚙"], ["users", "Users & Roles", "♛"], ["activity", "Activity Logs", "☰"]
  ];

  /* ---------- generic CRUD module definitions ---------- */
  function F(name, label, type, extra) { return Object.assign({ name: name, label: label, type: type || "text" }, extra || {}); }
  var MODULES = {
    customers: {
      title: "Customers", table: ["customers"], search: ["full_name", "name", "phone", "email", "area", "city"],
      columns: [["full_name", "Name"], ["phone", "Phone"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["area", "Area"], ["city", "City"], ["created_at", "Added", "date"]],
      fields: [F("full_name", "Full name", "text", { required: true }), F("phone", "Phone", "tel", { required: true }), F("whatsapp", "WhatsApp", "tel"),
        F("email", "Email", "email"), F("address", "Address", "textarea"), F("area", "Area"), F("city", "City"),
        F("property_type", "Property type", "select", { options: ["apartment", "villa", "office", "shop", "warehouse", "other"] }),
        F("notes", "Notes", "textarea"), F("complaints", "Complaints", "textarea")]
    },
    services: {
      title: "Services", table: ["services"], search: ["name_en", "slug"],
      columns: [["name_en", "Service"], ["category_id", "Category", "ref:categories"], ["slug", "Slug"], ["price_aed", "Price (blank = quote)", "money"], ["is_active", "Active", "bool"], ["sort_order", "Order"]],
      filters: [{ name: "is_active", label: "Active", options: ["true", "false"] }],
      fields: [F("category_id", "Category", "ref", { ref: "categories", required: true }),
        F("name_en", "Service name (English)", "text", { required: true }), F("name_ar", "Service name (Arabic — after proofread)"),
        F("slug", "Slug", "text", { required: true, hint: "lowercase-with-dashes" }),
        F("description_en", "Description (English)", "textarea"), F("description_ar", "Description (Arabic)", "textarea"),
        F("price_aed", "Price AED (leave blank = quoted per job)", "money"),
        F("duration_minutes", "Typical duration (minutes)", "number"),
        F("sort_order", "Sort order", "number"), F("is_active", "Active on website", "checkbox")]
    },
    staff: {
      title: "Staff", table: ["staff"], search: ["full_name", "phone", "email", "job_title"],
      columns: [["full_name", "Name"], ["job_title", "Job title"], ["phone", "Phone"], ["status", "Status", "badge"], ["profile_id", "Login linked", "bool"]],
      filters: [{ name: "status", label: "Status", options: ["active", "inactive", "on_leave"] }],
      fields: [F("full_name", "Full name", "text", { required: true }), F("phone", "Phone", "tel"), F("whatsapp", "WhatsApp", "tel"),
        F("email", "Email", "email"), F("job_title", "Job title"),
        F("main_category_id", "Main category", "ref", { ref: "categories" }), F("skills", "Skills / specialisation"),
        F("status", "Status", "select", { options: ["active", "inactive", "on_leave"] }),
        F("hire_date", "Hire date", "date"), F("emergency_contact", "Emergency contact"),
        F("profile_id", "Linked login profile", "ref", { ref: "profiles", hint: "Links this staff record to a Supabase Auth user so the technician app shows their jobs." }),
        F("notes", "Notes", "textarea")]
    },
    assignments: {
      title: "Assignments", table: ["assignments"], search: ["status", "notes"],
      columns: [["booking_id", "Booking", "ref:bookings"], ["staff_id", "Technician", "ref:staff"], ["status", "Status", "badge"],
        ["assigned_at", "Assigned", "datetime"], ["notes", "Notes"]],
      filters: [{ name: "status", label: "Status", options: ASSIGNMENT_STATUSES }],
      fields: [F("booking_id", "Booking", "ref", { ref: "bookings", required: true }),
        F("staff_id", "Technician (staff)", "ref", { ref: "staff", required: true }),
        F("status", "Status", "select", { options: ASSIGNMENT_STATUSES }),
        F("notes", "Notes", "textarea")]
    },
    invoices: {
      title: "Invoices", table: ["invoices"], search: ["invoice_number", "status", "notes"],
      columns: [["invoice_number", "Invoice #"], ["customer_id", "Customer", "ref:customers"], ["status", "Status", "badge"],
        ["issue_date", "Issued", "date"], ["due_date", "Due", "date"], ["total_aed", "Total", "money"], ["balance_due_aed", "Balance due", "money"]],
      filters: [{ name: "status", label: "Status", options: ["draft", "issued", "partially_paid", "paid", "overdue", "void", "cancelled"] }],
      fields: [F("customer_id", "Customer", "ref", { ref: "customers", required: true }),
        F("booking_id", "Booking", "ref", { ref: "bookings" }),
        F("status", "Status", "select", { options: ["draft", "issued", "void", "cancelled"], hint: "Paid/partial/overdue are set automatically from payments." }),
        F("issue_date", "Issue date", "date"), F("due_date", "Due date", "date"),
        F("discount_aed", "Discount AED", "money"), F("tax_rate_percent", "Tax rate % (VAT — from Settings)", "number", { hint: "Prefilled from vat_rate_percent setting; 5 only if VAT-registered." }),
        F("notes", "Notes", "textarea")],
      extraActions: [["items", "Items"], ["printInvoice", "Print / PDF"], ["whatsappInvoice", "WhatsApp"], ["invoiceReceipt", "Receipt"]]
    },
    payments: {
      title: "Payments", table: ["payments"], search: ["reference", "method", "status", "notes"],
      columns: [["paid_at", "Date", "datetime"], ["invoice_id", "Invoice", "ref:invoices"],
        ["method", "Method"], ["status", "Status", "badge"], ["reference", "Reference"], ["amount_aed", "Amount", "money"]],
      filters: [{ name: "status", label: "Status", options: ["completed", "refunded", "void"] },
        { name: "method", label: "Method", options: ["cash", "bank_transfer", "card", "cheque", "other"] }],
      fields: [F("invoice_id", "Invoice", "ref", { ref: "invoices", required: true }),
        F("amount_aed", "Amount AED", "money", { required: true }),
        F("method", "Method", "select", { options: ["cash", "bank_transfer", "card", "cheque", "other"] }),
        F("status", "Status", "select", { options: ["completed", "refunded", "void"], hint: "A refunded row subtracts from the invoice balance." }),
        F("paid_at", "Paid at", "datetime"), F("reference", "Reference"),
        F("receipt", "Receipt photo/file", "file", { bucket: "receipts", target: "receipt_path" }),
        F("notes", "Notes", "textarea")],
      extraActions: [["receipt", "Receipt"], ["refund", "Refund"]]
    },
    expenses: {
      title: "Expenses", table: ["expenses"], search: ["description", "category", "vendor"],
      columns: [["spent_on", "Date", "date"], ["description", "Description"], ["category", "Category"], ["vendor", "Vendor"],
        ["method", "Paid by"], ["amount_aed", "Amount", "money"]],
      filters: [{ name: "category", label: "Category", options: ["materials", "tools", "fuel_transport", "transportation", "equipment", "maintenance", "staff_expenses", "salary", "rent", "utilities", "marketing", "government_fees", "other"] }],
      fields: [F("description", "Description", "text", { required: true }),
        F("category", "Category", "select", { options: ["materials", "tools", "fuel_transport", "transportation", "equipment", "maintenance", "staff_expenses", "salary", "rent", "utilities", "marketing", "government_fees", "other"] }),
        F("amount_aed", "Amount AED", "money", { required: true }), F("spent_on", "Date", "date"),
        F("vendor", "Vendor"), F("method", "Payment method", "select", { options: ["cash", "bank_transfer", "card", "cheque", "other"] }),
        F("booking_id", "Related booking", "ref", { ref: "bookings" }), F("staff_id", "Related staff", "ref", { ref: "staff" }),
        F("receipt", "Receipt photo/file", "file", { bucket: "receipts", target: "receipt_path", hint: "Uploaded to the private receipts bucket." })]
    },
    enquiries: {
      title: "Enquiries", table: ["enquiries"],
      search: ["reference", "full_name", "phone", "email", "requested_service", "area", "city", "source", "status"],
      columns: [["reference", "Ref"], ["full_name", "Customer"], ["phone", "Phone"], ["requested_service", "Service"],
        ["source", "Source"], ["status", "Status", "badge"], ["follow_up_date", "Follow up", "date"], ["created_at", "Received", "date"]],
      filters: [{ name: "status", label: "Status", options: ["new", "contacted", "quotation_sent", "converted", "lost"] },
        { name: "source", label: "Source", options: ["website", "whatsapp", "phone", "email", "manual", "other"] }],
      fields: [F("full_name", "Full name", "text", { required: true }), F("phone", "Phone", "tel", { required: true }),
        F("whatsapp", "WhatsApp", "tel"), F("email", "Email", "email"),
        F("service_id", "Service", "ref", { ref: "services" }), F("category_id", "Category", "ref", { ref: "categories" }),
        F("requested_service", "Requested service (if not listed)"),
        F("source", "Source", "select", { options: ["website", "whatsapp", "phone", "email", "manual", "other"] }),
        F("status", "Status", "select", { options: ["new", "contacted", "quotation_sent", "converted", "lost"] }),
        F("property_type", "Property type", "select", { options: ["apartment", "villa", "office", "shop", "warehouse", "other"] }),
        F("city", "City", "select", { options: ["Al Ain", "Abu Dhabi"] }), F("area", "Area"),
        F("address", "Address", "textarea"), F("message", "Enquiry / problem", "textarea"),
        F("follow_up_date", "Follow-up date", "date"), F("quoted_amount_aed", "Quoted amount AED", "money"),
        F("customer_id", "Existing customer", "ref", { ref: "customers" }),
        F("internal_notes", "Internal notes", "textarea")],
      extraActions: [["convertEnquiry", "Convert to booking"]]
    },
    jobs: {
      title: "Jobs / Work Orders", table: ["assignments"], search: ["workflow_status", "status", "notes", "materials_used"],
      columns: [["booking_id", "Booking", "ref:bookings"], ["staff_id", "Technician", "ref:staff"],
        ["workflow_status", "Workflow", "badge"], ["status", "Assignment", "badge"],
        ["materials_cost_aed", "Materials", "money"], ["labour_charge_aed", "Labour", "money"]],
      filters: [{ name: "workflow_status", label: "Workflow", options: ["created", "assigned", "accepted", "arrived", "work_started", "work_completed", "customer_approval", "invoice_generated", "cancelled"] }],
      fields: [F("booking_id", "Booking", "ref", { ref: "bookings", required: true }),
        F("staff_id", "Technician (staff)", "ref", { ref: "staff", required: true }),
        F("workflow_status", "Workflow status", "select", { options: ["created", "assigned", "accepted", "arrived", "work_started", "work_completed", "customer_approval", "invoice_generated", "cancelled"] }),
        F("status", "Assignment status", "select", { options: ASSIGNMENT_STATUSES }),
        F("materials_used", "Materials used", "textarea"), F("materials_cost_aed", "Materials cost AED", "money"),
        F("labour_charge_aed", "Labour charge AED", "money"),
        F("customer_feedback", "Customer feedback", "textarea"),
        F("notes", "Technician / internal notes", "textarea")],
      noDelete: true
    },
    attendance: {
      title: "Staff Attendance", table: ["staff_attendance"], search: ["status", "notes"],
      columns: [["work_date", "Date", "date"], ["staff_id", "Staff", "ref:staff"], ["status", "Status", "badge"],
        ["check_in", "Check in"], ["check_out", "Check out"], ["notes", "Notes"]],
      filters: [{ name: "status", label: "Status", options: ["present", "absent", "late", "half_day", "leave", "off"] }],
      fields: [F("staff_id", "Staff", "ref", { ref: "staff", required: true }), F("work_date", "Date", "date", { required: true }),
        F("status", "Status", "select", { options: ["present", "absent", "late", "half_day", "leave", "off"] }),
        F("check_in", "Check in", "time"), F("check_out", "Check out", "time"), F("notes", "Notes", "textarea")]
    },
    leave: {
      title: "Staff Leave", table: ["staff_leave"], search: ["leave_type", "status", "reason"],
      columns: [["staff_id", "Staff", "ref:staff"], ["starts_on", "From", "date"], ["ends_on", "To", "date"],
        ["leave_type", "Type"], ["status", "Status", "badge"], ["reason", "Reason"]],
      filters: [{ name: "status", label: "Status", options: ["pending", "approved", "rejected", "cancelled"] }],
      fields: [F("staff_id", "Staff", "ref", { ref: "staff", required: true }),
        F("starts_on", "From", "date", { required: true }), F("ends_on", "To", "date", { required: true }),
        F("leave_type", "Type", "select", { options: ["annual", "sick", "unpaid", "emergency", "other"] }),
        F("status", "Status", "select", { options: ["pending", "approved", "rejected", "cancelled"] }),
        F("reason", "Reason", "textarea")]
    },
    salaries: {
      title: "Staff Salaries", table: ["staff_salaries"], search: ["reference", "method", "notes"],
      columns: [["period_month", "Month", "date"], ["staff_id", "Staff", "ref:staff"],
        ["basic_aed", "Basic", "money"], ["allowances_aed", "Allowances", "money"],
        ["deductions_aed", "Deductions", "money"], ["net_aed", "Net", "money"], ["paid_on", "Paid on", "date"]],
      fields: [F("staff_id", "Staff", "ref", { ref: "staff", required: true }),
        F("period_month", "Month (use the 1st)", "date", { required: true }),
        F("basic_aed", "Basic AED", "money", { required: true }), F("allowances_aed", "Allowances AED", "money"),
        F("deductions_aed", "Deductions AED", "money"), F("paid_on", "Paid on", "date"),
        F("method", "Method", "select", { options: ["cash", "bank_transfer", "card", "cheque", "other"] }),
        F("reference", "Reference"), F("notes", "Notes", "textarea")]
    },
    notifications: {
      title: "Notifications", table: ["notifications"], search: ["title", "body", "recipient_address", "channel", "status", "template_key"],
      columns: [["created_at", "Created", "datetime"], ["channel", "Channel"], ["template_key", "Template"], ["recipient_address", "Recipient"],
        ["title", "Title"], ["status", "Status", "badge"]],
      filters: [{ name: "status", label: "Status", options: ["pending", "sent", "failed", "read", "cancelled"] },
        { name: "channel", label: "Channel", options: ["in_app", "whatsapp", "email", "sms"] }],
      fields: [F("channel", "Channel", "select", { options: ["in_app", "whatsapp", "email", "sms"] }),
        F("template_key", "Template key"), F("recipient_address", "Recipient (phone/email)"),
        F("title", "Title", "text", { required: true }), F("body", "Message", "textarea", { required: true }),
        F("status", "Status", "select", { options: ["pending", "sent", "failed", "read", "cancelled"] }),
        F("booking_id", "Related booking", "ref", { ref: "bookings" }),
        F("customer_id", "Related customer", "ref", { ref: "customers" })]
    },
    templates: {
      title: "Notification Templates", table: ["notification_templates"], search: ["key", "name", "channel", "subject"],
      columns: [["key", "Key"], ["name", "Template"], ["channel", "Channel"], ["subject", "Subject"], ["is_active", "Active", "bool"]],
      fields: [F("key", "Key", "text", { required: true, hint: "lowercase_with_underscores" }),
        F("name", "Template name", "text", { required: true }),
        F("channel", "Channel", "select", { options: ["in_app", "whatsapp", "email", "sms"] }),
        F("subject", "Subject (email)"), F("body", "Body — use {{name}}, {{reference}}", "textarea", { required: true }),
        F("is_active", "Active", "checkbox")]
    },
    reviews: {
      title: "Reviews", table: ["reviews"], search: ["display_name", "body", "title", "city"],
      columns: [["display_name", "Customer"], ["rating", "Rating"], ["body", "Review"], ["status", "Status", "badge"],
        ["is_featured", "Featured", "bool"], ["created_at", "Date", "date"]],
      filters: [{ name: "status", label: "Status", options: ["pending", "approved", "rejected"] }],
      fields: [F("display_name", "Display name", "text", { required: true }), F("rating", "Rating (1–5)", "number"),
        F("city", "City"), F("title", "Title"), F("body", "Review text", "textarea", { required: true }),
        F("customer_id", "Customer", "ref", { ref: "customers" }), F("service_id", "Service", "ref", { ref: "services" }),
        F("booking_id", "Booking", "ref", { ref: "bookings" }),
        F("status", "Status", "select", { options: ["pending", "approved", "rejected"], hint: "Only approved reviews show on the website." }),
        F("is_featured", "Featured", "checkbox")]
    },
    portfolio: {
      title: "Portfolio Projects", table: ["portfolio_projects"], search: ["title_en", "city"],
      columns: [["title_en", "Project"], ["category_id", "Category", "ref:categories"], ["city", "City"], ["is_published", "Published", "bool"],
        ["completed_on", "Completed", "date"]],
      fields: [F("title_en", "Project title (English)", "text", { required: true }), F("title_ar", "Project title (Arabic)"),
        F("category_id", "Category", "ref", { ref: "categories" }), F("service_id", "Service", "ref", { ref: "services" }),
        F("city", "City"), F("description_en", "Description (English)", "textarea"), F("description_ar", "Description (Arabic)", "textarea"),
        F("completed_on", "Completed date", "date"), F("sort_order", "Sort order", "number"),
        F("is_published", "Published on website", "checkbox"), F("is_featured", "Featured", "checkbox")],
      extraActions: [["images", "Images"]]
    },
    categories: {
      title: "Service Categories (Website Content)", table: ["service_categories"], search: ["name_en", "slug"],
      columns: [["name_en", "Category"], ["slug", "Slug"], ["description_en", "Description"], ["is_active", "Active", "bool"], ["sort_order", "Order"]],
      fields: [F("name_en", "Name (English)", "text", { required: true }), F("name_ar", "Name (Arabic — after proofread)"),
        F("slug", "Slug", "text", { required: true, hint: "lowercase-with-dashes" }),
        F("description_en", "Description (English)", "textarea"), F("description_ar", "Description (Arabic)", "textarea"),
        F("icon", "Icon (optional)"), F("sort_order", "Sort order", "number"), F("is_active", "Active on website", "checkbox")]
    },
    content: {
      title: "Website Content", table: ["service_categories"], search: ["name_en", "slug"],
      columns: [["name_en", "Category"], ["slug", "Slug"], ["is_active", "Active", "bool"]],
      fields: []
    },
    settings: {
      title: "Settings", table: ["site_settings"], idCol: "key", search: ["key", "description"],
      columns: [["key", "Key"], ["value", "Value"], ["is_public", "Public", "bool"], ["description", "Description"], ["updated_at", "Updated", "datetime"]],
      fields: [F("key", "Key", "text", { required: true, hint: "lowercase_with_underscores, e.g. business_phone" }),
        F("value", "Value (JSON — text in quotes, or a number/true/false)", "json", { required: true }),
        F("is_public", "Public (readable by website visitors)", "checkbox"), F("description", "Description")]
    },
    users: {
      title: "Users & Roles", table: ["profiles"], search: ["full_name", "role", "phone"],
      columns: [["full_name", "Name"], ["role", "Role", "badge"], ["phone", "Phone"], ["is_active", "Active", "bool"], ["created_at", "Joined", "date"]],
      filters: [{ name: "role", label: "Role", options: ["admin", "manager", "accountant", "technician"] }],
      fields: [F("full_name", "Full name"), F("phone", "Phone", "tel"),
        F("role", "Role", "select", { options: ["admin", "manager", "accountant", "technician"] }),
        F("is_active", "Active (inactive users cannot use the apps)", "checkbox")],
      noCreate: true, noDelete: true
    },
    activity: {
      title: "Activity Logs", table: ["activity_logs"], search: ["action", "entity_type", "entity_id"],
      columns: [["created_at", "When", "datetime"], ["action", "Action"], ["entity_type", "Entity"], ["entity_id", "Entity ID"], ["actor_id", "Actor"]],
      readonly: true
    }
  };

  /* ---------- reference data (FK labels / dropdowns) ---------- */
  var REF_TABLES = {
    customers: ["customers"], services: ["services"], staff: ["staff"],
    bookings: ["bookings"], invoices: ["invoices"], profiles: ["profiles"], categories: ["service_categories"]
  };
  function refLabel(kind, row) {
    if (!row) return "—";
    if (kind === "bookings") return (row.reference || row.booking_reference || String(row.id).slice(0, 8)) +
      "" + (row.status ? " (" + row.status + ")" : "");
    if (kind === "invoices") return (row.invoice_number || String(row.id).slice(0, 8)) + " · " + BZ.money(row.total_aed);
    return row.full_name || row.name_en || row.name || row.title_en || row.title || String(row.id).slice(0, 8);
  }
  async function loadRef(kind, force) {
    if (state.refs[kind] && !force) return state.refs[kind];
    var r = await BZ.query(REF_TABLES[kind], function (q) { return q.limit(500); });
    var rows = r.error ? [] : (r.data || []);
    var map = {};
    rows.forEach(function (row) { map[row.id] = row; });
    state.refs[kind] = { rows: rows, map: map, error: r.error };
    return state.refs[kind];
  }
  async function loadAllRefs() {
    await Promise.all(Object.keys(REF_TABLES).map(function (k) { return loadRef(k); }));
  }

  /* ---------- shell ---------- */
  function renderShell() {
    var who = (state.profile && (state.profile.full_name || state.profile.email)) || state.user.email;
    var role = (state.profile && state.profile.role) || "role not set in profiles";
    root.innerHTML =
      '<div class="shell">' +
      '<div class="scrim hidden" id="scrim"></div>' +
      '<aside class="sidebar" id="sidebar">' +
      '<div class="brandmark"><div class="logo">BZ</div><div><div class="name">' + esc(BZ.config.businessName) +
      '</div><div class="sub">Admin</div></div></div>' +
      '<nav class="nav" id="mainNav">' + NAV.map(function (n) {
        return '<button data-mod="' + n[0] + '"><span class="ico">' + n[2] + "</span>" + esc(n[1]) + "</button>";
      }).join("") + "</nav>" +
      '<div class="sidefoot"><div>' + esc(who) + '</div><div class="small" style="color:#9db8d8">' + esc(role) +
      '</div><button class="btn sm" id="setPw" style="margin-top:.5rem">Set / Change Password</button>' +
      '<button class="btn sm" id="signOut" style="margin-top:.5rem">Sign out</button></div></aside>' +
      '<div class="main"><header class="topbar">' +
      '<button class="btn sm burger" id="burger" aria-label="Menu">☰</button>' +
      '<h1 id="pageTitle">Overview</h1><div class="spacer"></div>' +
      '<span class="badge ok hide-sm">● Connected</span>' +
      '<div class="bellwrap"><button class="btn sm" id="bellBtn" aria-label="Notifications">🔔' +
      '<span class="bellcount hidden" id="bellCount">0</span></button>' +
      '<div class="bellpanel hidden" id="bellPanel"></div></div>' +
      '<a class="btn sm hide-sm" href="../technician/" target="_blank" rel="noopener">Technician app</a>' +
      '</header><main class="content" id="content"></main></div></div>' +
      (!state.profile ? '<div class="notice warn" style="margin:1rem">Your login has no <code>profiles</code> row yet, so your role is unknown. ' +
        "Data access still depends entirely on Supabase RLS. Ask an admin to add your profile with role <strong>admin</strong>.</div>" : "");
    document.getElementById("signOut").onclick = BZ.signOut;
    initBell();
    document.getElementById("setPw").onclick = BZ.setPassword;
    var sidebar = document.getElementById("sidebar"), scrim = document.getElementById("scrim");
    document.getElementById("burger").onclick = function () { sidebar.classList.add("open"); scrim.classList.remove("hidden"); };
    scrim.onclick = function () { sidebar.classList.remove("open"); scrim.classList.add("hidden"); };
    document.getElementById("mainNav").addEventListener("click", function (e) {
      var b = e.target.closest("[data-mod]"); if (!b) return;
      sidebar.classList.remove("open"); scrim.classList.add("hidden");
      go(b.dataset.mod);
    });
  }
  function setTitle(t) {
    document.getElementById("pageTitle").textContent = t;
    document.querySelectorAll("#mainNav button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.mod === state.module);
    });
  }
  function contentEl() { return document.getElementById("content"); }

  async function go(mod) {
    state.module = mod;
    var nav = NAV.filter(function (n) { return n[0] === mod; })[0];
    setTitle(nav ? nav[1] : mod);
    contentEl().innerHTML = BZ.loading();
    try {
      if (mod === "overview") return renderOverview();
      if (mod === "bookings") return renderBookings();
      if (mod === "jobs") return renderJobs();
      if (mod === "staff") return renderTabbed(["staff", "attendance", "leave", "salaries"]);
      if (mod === "calendar") return renderCalendar();
      if (mod === "reports") return renderReports();
      if (mod === "notifications") return renderTabbed(["notifications", "templates", "integrations"]);
      if (mod === "reviews") return renderTabbed(["reviews", "portfolio"]);
      if (mod === "content") return renderTabbed(["categories", "settings"]);
      if (mod === "users") return renderUsers();
      return renderGeneric(mod);
    } catch (e) {
      contentEl().innerHTML = BZ.errorBox(BZ.errText(e));
    }
  }

  /* ---------- shared formatting ---------- */
  function cellValue(row, col) {
    var field = col[0], fmt = col[2], v = row[field];
    if (field === "full_name" && v == null) v = row.name;
    if (fmt && fmt.indexOf("ref:") === 0) {
      var kind = fmt.slice(4), ref = state.refs[kind];
      if (!v) return "—";
      return esc(ref && ref.map[v] ? refLabel(kind, ref.map[v]) : String(v).slice(0, 8));
    }
    if (v == null || v === "") return "—";
    if (fmt === "money") return esc(BZ.money(v));
    if (fmt === "date") return esc(BZ.fmtDate(v));
    if (fmt === "datetime") return esc(BZ.fmtDateTime(v));
    if (fmt === "badge") return BZ.badge(v);
    if (fmt === "bool") return v ? '<span class="badge ok">Yes</span>' : '<span class="badge grey">No</span>';
    var s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return esc(s.length > 90 ? s.slice(0, 90) + "…" : s);
  }
  function bookingDate(row) {
    return (row.scheduled_start ? String(row.scheduled_start).slice(0, 10) : null) ||
      row.preferred_date ||
      (row.created_at ? String(row.created_at).slice(0, 10) : null);
  }
  function bookingTime(row) {
    if (row.scheduled_start) return BZ.fmtDateTime(row.scheduled_start);
    var t = [row.preferred_time_from, row.preferred_time_to].filter(Boolean)
      .map(function (x) { return String(x).slice(0, 5); }).join("–");
    return t;
  }
  function bookingPhone(row) {
    var c = state.refs.customers && state.refs.customers.map[row.customer_id];
    return c ? (c.whatsapp || c.phone || "") : "";
  }
  function bookingRef(row) { return row.reference || row.booking_reference || String(row.id || "").slice(0, 8); }
  function bookingCustomer(row) {
    var c = state.refs.customers && state.refs.customers.map[row.customer_id];
    return c ? (c.full_name || "—") : "—";
  }
  function bookingService(row) {
    var s = state.refs.services && state.refs.services.map[row.service_id];
    if (s) return s.name_en;
    var c = state.refs.categories && state.refs.categories.map[row.category_id];
    return c ? c.name_en : "—";
  }

  /* ---------- generic CRUD ---------- */
  async function renderGeneric(key, mount) {
    var def = MODULES[key], el = mount || contentEl();
    await loadAllRefs();
    var r = await BZ.query(def.table, function (q) {
      return q.order("created_at", { ascending: false }).limit(500);
    });
    if (r.error && BZ.isMissingColumn(r.error)) {
      r = await BZ.query(def.table, function (q) { return q.limit(500); });
    }
    if (r.error) { el.innerHTML = BZ.errorBox(BZ.errText(r.error) + " (table: " + def.table.join(" / ") + ")"); return; }
    var rows = r.data || [];
    el.innerHTML =
      '<div class="toolbar"><input type="search" class="grow" id="gSearch" placeholder="Search ' + esc(def.title.toLowerCase()) + '…">' +
      (def.filters || []).map(function (f, i) {
        return '<select id="gFilter' + i + '"><option value="">All ' + esc(f.label.toLowerCase()) + "</option>" +
          f.options.map(function (o) { return '<option value="' + esc(o) + '">' + esc(BZ.titleCase(o)) + "</option>"; }).join("") + "</select>";
      }).join("") +
      '<button class="btn" id="gCsv">Export CSV</button>' +
      (!def.readonly && !def.noCreate ? '<button class="btn primary" id="gNew">+ New</button>' : "") +
      "</div><div id=\"gTable\"></div>" +
      '<p class="small muted" id="gCount"></p>';

    function filtered() {
      var q = (document.getElementById("gSearch").value || "").toLowerCase();
      return rows.filter(function (row) {
        var ok = true;
        (def.filters || []).forEach(function (f, i) {
          var v = document.getElementById("gFilter" + i).value;
          if (v !== "" && String(row[f.name]) !== v) ok = false;
        });
        if (ok && q) {
          ok = def.search.some(function (f) { return String(row[f] == null ? "" : row[f]).toLowerCase().indexOf(q) >= 0; }) ||
            JSON.stringify(row).toLowerCase().indexOf(q) >= 0;
        }
        return ok;
      });
    }
    function draw() {
      var list = filtered();
      document.getElementById("gCount").textContent = list.length + " of " + rows.length + " records (live from Supabase, latest 500).";
      if (!list.length) { document.getElementById("gTable").innerHTML = BZ.emptyState("No records found", rows.length ? "Try a different search/filter." : "Create the first record with + New."); return; }
      document.getElementById("gTable").innerHTML = '<div class="tablewrap"><table><thead><tr>' +
        def.columns.map(function (c) { return "<th>" + esc(c[1]) + "</th>"; }).join("") + "<th>Actions</th></tr></thead><tbody>" +
        list.map(function (row) {
          return "<tr>" + def.columns.map(function (c) { return "<td>" + cellValue(row, c) + "</td>"; }).join("") +
            '<td><div class="rowactions"><button class="btn sm" data-act="view" data-id="' + esc(row[def.idCol || "id"]) + '">View</button>' +
            (!def.readonly ? '<button class="btn sm" data-act="edit" data-id="' + esc(row[def.idCol || "id"]) + '">Edit</button>' : "") +
            (def.extraActions || []).map(function (a) {
              return '<button class="btn sm" data-act="' + a[0] + '" data-id="' + esc(row[def.idCol || "id"]) + '">' + esc(a[1]) + "</button>";
            }).join("") +
            (!def.readonly && !def.noDelete ? '<button class="btn sm danger" data-act="delete" data-id="' + esc(row[def.idCol || "id"]) + '">Delete</button>' : "") +
            "</div></td></tr>";
        }).join("") + "</tbody></table></div>";
    }
    draw();
    document.getElementById("gSearch").oninput = draw;
    (def.filters || []).forEach(function (f, i) { document.getElementById("gFilter" + i).onchange = draw; });
    document.getElementById("gCsv").onclick = function () { BZ.downloadCSV(key + "-" + BZ.todayISO() + ".csv", filtered()); };
    var newBtn = document.getElementById("gNew");
    if (newBtn) newBtn.onclick = function () { openForm(key, null, function () { renderGeneric(key, mount); }); };
    el.querySelector("#gTable").onclick = async function (e) {
      var b = e.target.closest("[data-act]"); if (!b) return;
      var row = rows.filter(function (x) { return String(x[def.idCol || "id"]) === b.dataset.id; })[0];
      if (!row) return;
      if (b.dataset.act === "view") openDetail(key, row);
      else if (b.dataset.act === "edit") openForm(key, row, function () { renderGeneric(key, mount); });
      else if (b.dataset.act === "delete") {
        if (await BZ.confirmDialog("Delete record?", "This permanently deletes this " + def.title.toLowerCase() + " record from Supabase.", "Delete")) {
          var d = await BZ.deleteRow(def.table, row[def.idCol || "id"], def.idCol);
          if (d.error) BZ.toast(BZ.errText(d.error), "err");
          else { BZ.toast("Deleted.", "ok"); BZ.logActivity("delete", key, row.id, null, state.user.id); renderGeneric(key, mount); }
        }
      }
      else if (b.dataset.act === "items") openInvoiceItems(row, function () { renderGeneric(key, mount); });
      else if (b.dataset.act === "printInvoice") printInvoice(row);
      else if (b.dataset.act === "refund") refundPayment(row, function () { renderGeneric(key, mount); });
      else if (b.dataset.act === "images") openPortfolioImages(row);
      else if (b.dataset.act === "convertEnquiry") convertEnquiry(row, function () { renderGeneric(key, mount); });
      else if (b.dataset.act === "whatsappInvoice") whatsappInvoice(row);
      else if (b.dataset.act === "invoiceReceipt") printInvoice(row, true);
      else if (b.dataset.act === "receipt") printPaymentReceipt(row);
    };
  }

  function fieldHTML(f, row) {
    var v = row ? row[f.name] : "";
    if (f.name === "full_name" && (v == null) && row) v = row.name;
    var req = f.required ? " required" : "";
    var hint = f.hint ? ' <span class="hint">' + esc(f.hint) + "</span>" : "";
    var input;
    if (f.type === "json") input = '<textarea name="' + f.name + '" rows="3"' + req + ">" + esc(v == null ? "" : JSON.stringify(v)) + "</textarea>";
    else if (f.type === "textarea") input = '<textarea name="' + f.name + '" rows="3"' + req + ">" + esc(v || "") + "</textarea>";
    else if (f.type === "select") input = '<select name="' + f.name + '"' + req + '><option value="">— Select —</option>' +
      f.options.map(function (o) { return '<option value="' + esc(o) + '"' + (String(v) === o ? " selected" : "") + ">" + esc(BZ.titleCase(o)) + "</option>"; }).join("") + "</select>";
    else if (f.type === "ref") {
      var ref = state.refs[f.ref] || { rows: [] };
      input = '<select name="' + f.name + '"' + req + '><option value="">— Select —</option>' +
        ref.rows.map(function (r) {
          return '<option value="' + esc(r.id) + '"' + (String(v) === String(r.id) ? " selected" : "") + ">" + esc(refLabel(f.ref, r)) + "</option>";
        }).join("") + "</select>" + (ref.rows.length ? "" : ' <span class="hint">No records available (or RLS hides them).</span>');
    }
    else if (f.type === "checkbox") return '<div class="field"><label class="checkrow"><input type="checkbox" name="' + f.name + '"' +
      ((row ? v : true) ? " checked" : "") + "> " + esc(f.label) + "</label></div>";
    else if (f.type === "file") input = '<input type="file" name="' + f.name + '" accept="image/*,.pdf">' +
      (row && row[f.target] ? '<div class="small muted">Current: ' + esc(row[f.target]) + "</div>" : "");
    else {
      var type = { money: "number", datetime: "datetime-local" }[f.type] || f.type;
      var val = v == null ? "" : (f.type === "datetime" ? String(v).slice(0, 16) : f.type === "time" ? String(v).slice(0, 5) : v);
      input = '<input type="' + type + '" name="' + f.name + '" value="' + esc(val) + '"' + req +
        (f.type === "money" || f.type === "number" ? ' step="any" min="0"' : "") + ">";
    }
    return '<div class="field"><label>' + esc(f.label) + hint + "</label>" + input + "</div>";
  }

  async function openForm(key, row, onSaved) {
    var def = MODULES[key];
    await loadAllRefs();
    var ov = BZ.openModal(
      '<div class="modalhead"><h2>' + (row ? "Edit" : "New") + " — " + esc(def.title) +
      '</h2><button class="xbtn" data-x aria-label="Close">×</button></div>' +
      '<form id="gForm"><div class="grid2">' + def.fields.map(function (f) { return fieldHTML(f, row); }).join("") + "</div>" +
      '<div id="gFormErr"></div><div class="modalfoot"><button type="button" class="btn" data-x>Cancel</button>' +
      '<button type="submit" class="btn primary" id="gSave">' + (row ? "Save changes" : "Create") + "</button></div></form>",
      { wide: true });
    ov.querySelectorAll("[data-x]").forEach(function (b) { b.onclick = BZ.closeModal; });
    if (key === "invoices" && !row) {
      BZ.query(["site_settings"], function (q) { return q.eq("key", "vat_rate_percent").limit(1); })
        .then(function (r) {
          var inp = ov.querySelector('input[name="tax_rate_percent"]');
          if (inp && !r.error && r.data && r.data[0]) inp.value = Number(r.data[0].value) || 0;
        });
    }
    ov.querySelector("#gForm").onsubmit = async function (e) {
      e.preventDefault();
      var btn = ov.querySelector("#gSave"); btn.disabled = true; btn.textContent = "Saving…";
      var fd = new FormData(e.target), payload = {};
      try {
        for (var i = 0; i < def.fields.length; i++) {
          var f = def.fields[i];
          if (f.type === "checkbox") { payload[f.name] = fd.get(f.name) === "on"; continue; }
          if (f.type === "file") {
            var file = fd.get(f.name);
            if (file && file.size) {
              var bucket = BZ.config.buckets[f.bucket] || f.bucket;
              var fallbacks = { receipts: ["receipts", "expense-receipts"], portfolio: ["portfolio", "website-media"], jobPhotos: ["job-photos", "booking-photos"] };
              var path = (row && row.id ? row.id : "new") + "/" + Date.now() + "-" + BZ.safeFileName(file.name);
              var up = await BZ.uploadFile(fallbacks[f.bucket] || [bucket], path, file);
              if (up.error) throw new Error("Upload failed: " + BZ.errText(up.error));
              payload[f.target] = up.path;
            }
            continue;
          }
          var val = fd.get(f.name);
          if (val === "" || val == null) { if (row) payload[f.name] = null; continue; }
          if (f.type === "number" || f.type === "money") val = Number(val);
          if (f.type === "json") { try { val = JSON.parse(val); } catch (e) { val = val; } }
          if (f.type === "datetime") val = new Date(val).toISOString();
          payload[f.name] = val;
        }
        var r = row ? await BZ.updateRow(def.table, row[def.idCol || "id"], payload, def.idCol) : await BZ.insertRow(def.table, payload);
        if (r.error) throw r.error;
        BZ.toast(row ? "Saved." : "Created.", "ok");
        BZ.logActivity(row ? "update" : "create", key, r.data && r.data.id, null, state.user.id);
        Object.keys(state.refs).forEach(function (k) { delete state.refs[k]; });
        BZ.closeModal(); if (onSaved) onSaved();
      } catch (err) {
        ov.querySelector("#gFormErr").innerHTML = '<div class="notice err">' + esc(BZ.errText(err)) + "</div>";
        btn.disabled = false; btn.textContent = row ? "Save changes" : "Create";
      }
    };
  }

  function openDetail(key, row) {
    var def = MODULES[key];
    var ov = BZ.openModal(
      '<div class="modalhead"><h2>' + esc(def.title) + ' — details</h2><button class="xbtn" data-x aria-label="Close">×</button></div>' +
      '<dl class="kv">' + Object.keys(row).map(function (k) {
        var v = row[k];
        return "<dt>" + esc(BZ.titleCase(k)) + "</dt><dd>" +
          (v == null ? "—" : esc(typeof v === "object" ? JSON.stringify(v) : String(v))) + "</dd>";
      }).join("") + "</dl>" +
      '<div class="modalfoot"><button class="btn" data-x>Close</button></div>', { wide: true });
    ov.querySelectorAll("[data-x]").forEach(function (b) { b.onclick = BZ.closeModal; });
  }

  /* ---------- tabbed modules ---------- */
  function renderTabbed(keys) {
    var labels = { notifications: "Notifications", templates: "Templates", integrations: "Integration Status", reviews: "Reviews", portfolio: "Portfolio", categories: "Service Categories", settings: "Site Settings (content values)", staff: "Staff", attendance: "Attendance", leave: "Leave", salaries: "Salaries" };
    var el = contentEl();
    el.innerHTML = '<div class="tabs">' + keys.map(function (k, i) {
      return '<button data-tab="' + k + '"' + (i === 0 ? ' class="active"' : "") + ">" + labels[k] + "</button>";
    }).join("") + '</div><div id="tabBody">' + BZ.loading() + "</div>";
    function show(k) {
      el.querySelectorAll("[data-tab]").forEach(function (b) { b.classList.toggle("active", b.dataset.tab === k); });
      var body = document.getElementById("tabBody");
      body.innerHTML = BZ.loading();
      if (k === "integrations") renderIntegrations(body);
      else renderGeneric(k, body);
    }
    el.querySelector(".tabs").onclick = function (e) { var b = e.target.closest("[data-tab]"); if (b) show(b.dataset.tab); };
    show(keys[0]);
  }

  async function renderIntegrations(el) {
    var checks = [];
    checks.push(["Supabase project configured", BZ.connected, BZ.config.supabaseUrl || "not set"]);
    var probe = await BZ.query(["profiles"], function (q) { return q.limit(1); });
    checks.push(["Database reachable + profiles readable (RLS)", !probe.error, probe.error ? BZ.errText(probe.error) : "OK"]);
    var buckets = await BZ.supabase.storage.listBuckets();
    var names = buckets.error ? [] : (buckets.data || []).map(function (b) { return b.name; });
    ["jobPhotos", "receipts", "portfolio"].forEach(function (k) {
      var want = BZ.config.buckets[k];
      checks.push(["Storage bucket: " + want, names.indexOf(want) >= 0,
        buckets.error ? BZ.errText(buckets.error) : (names.length ? "Existing: " + names.join(", ") : "No buckets visible to this user")]);
    });
    checks.push(["Booking photos bucket: " + BZ.config.bookingBucket, names.indexOf(BZ.config.bookingBucket) >= 0, "Customer uploads from the website"]);
    el.innerHTML =
      '<div class="panel"><h2>Integration status</h2><p class="muted small">Checked live just now — nothing here is assumed.</p>' +
      '<div class="tablewrap"><table><thead><tr><th>Integration</th><th>Status</th><th>Detail</th></tr></thead><tbody>' +
      checks.map(function (c) {
        return "<tr><td>" + esc(c[0]) + "</td><td>" + (c[1] ? '<span class="badge ok">OK</span>' : '<span class="badge bad">Not ready</span>') +
          "</td><td>" + esc(c[2]) + "</td></tr>";
      }).join("") + "</tbody></table></div></div>" +
      '<div class="panel"><h3>Sending notifications</h3><p class="muted">Creating a notification row only queues it. Actual WhatsApp/email/SMS sending must run in a Supabase ' +
      "Edge Function (<code>" + esc(BZ.config.edgeFunctions.sendNotification) + "</code>) with the provider keys kept server-side — " +
      "never in this browser app. Until that function is deployed, queued notifications will not be sent automatically.</p>" +
      '<button class="btn" id="testFn">Test Edge Function</button> <span id="fnResult" class="small muted"></span></div>';
    document.getElementById("testFn").onclick = async function () {
      var out = document.getElementById("fnResult"); out.textContent = "Calling…";
      var r = await BZ.supabase.functions.invoke(BZ.config.edgeFunctions.sendNotification, { body: { ping: true } });
      out.textContent = r.error ? ("Not available: " + BZ.errText(r.error)) : ("Responded: " + JSON.stringify(r.data));
    };
  }

  /* ---------- users & roles (invite needs Edge Function) ---------- */
  function renderUsers() {
    var el = contentEl();
    el.innerHTML =
      '<div class="panel"><h2>Invite a user</h2>' +
      '<p class="muted small">Creating login accounts requires the Supabase service_role key, which must never run in the browser. ' +
      'Invites therefore need a deployed Edge Function named <code>' + esc(BZ.config.edgeFunctions.inviteUser) + "</code> that checks the caller is an admin, " +
      "invites the user via Supabase Auth, and creates their profiles row. Editing an existing user's role below works directly (RLS permitting).</p>" +
      '<div class="toolbar"><input type="email" id="invEmail" class="grow" placeholder="new-user@example.com" style="min-width:200px">' +
      '<select id="invRole"><option value="technician">Technician</option><option value="admin">Admin</option>' +
      '<option value="manager">Manager</option><option value="accountant">Accountant</option></select>' +
      '<button class="btn primary" id="invBtn">Send invite via Edge Function</button></div>' +
      '<div id="invResult"></div></div><div id="usersTable">' + BZ.loading() + "</div>";
    document.getElementById("invBtn").onclick = async function () {
      var email = document.getElementById("invEmail").value.trim();
      var out = document.getElementById("invResult");
      if (!email) { BZ.toast("Enter an email.", "warn"); return; }
      out.innerHTML = '<div class="notice info">Calling Edge Function…</div>';
      var r = await BZ.supabase.functions.invoke(BZ.config.edgeFunctions.inviteUser, {
        body: { email: email, role: document.getElementById("invRole").value }
      });
      out.innerHTML = r.error
        ? '<div class="notice err"><strong>Invite not sent.</strong> ' + esc(BZ.errText(r.error)) +
          "<br>The <code>" + esc(BZ.config.edgeFunctions.inviteUser) + "</code> Edge Function is probably not deployed yet. " +
          "Alternative for now: create the user in Supabase Dashboard → Authentication, then set their role in the table below.</div>"
        : '<div class="notice ok">Invite sent to ' + esc(email) + ".</div>";
      if (!r.error) renderUsers();
    };
    renderGeneric("users", document.getElementById("usersTable"));
  }


  /* ---------- notification centre (topbar bell, read/unread) ---------- */
  async function fetchMyNotifications() {
    return BZ.query(["notifications"], function (q) {
      return q.eq("channel", "in_app").eq("recipient_profile_id", state.user.id)
        .order("created_at", { ascending: false }).limit(30);
    });
  }
  async function refreshBell() {
    var countEl = document.getElementById("bellCount");
    if (!countEl) return;
    var r = await fetchMyNotifications();
    var rows = r.error ? [] : (r.data || []);
    var unread = rows.filter(function (n) { return !n.read_at; }).length;
    countEl.textContent = unread > 99 ? "99+" : String(unread);
    countEl.classList.toggle("hidden", unread === 0);
    state.myNotifications = rows; state.myNotificationsError = r.error;
  }
  function initBell() {
    var btn = document.getElementById("bellBtn"), panel = document.getElementById("bellPanel");
    if (!btn || !panel) return;
    btn.onclick = async function (e) {
      e.stopPropagation();
      var opening = panel.classList.contains("hidden");
      panel.classList.toggle("hidden", !opening);
      if (!opening) return;
      panel.innerHTML = BZ.loading();
      await refreshBell();
      var rows = state.myNotifications || [];
      panel.innerHTML =
        '<div class="bellhead"><strong>Notifications</strong>' +
        '<button class="btn sm" id="bellMarkAll">Mark all read</button></div>' +
        (state.myNotificationsError ? BZ.errorBox(BZ.errText(state.myNotificationsError))
          : (!rows.length ? '<p class="small muted" style="padding:.6rem">No notifications yet. New bookings and job updates for you will appear here.</p>'
            : rows.map(function (n) {
                return '<button class="bellitem' + (n.read_at ? "" : " unread") + '" data-notif="' + esc(n.id) + '">' +
                  "<strong>" + esc(n.title) + "</strong><span>" + esc(n.body) + "</span>" +
                  '<span class="small muted">' + esc(BZ.fmtDateTime(n.created_at)) + (n.read_at ? "" : " · unread") + "</span></button>";
              }).join("")));
      var markAll = document.getElementById("bellMarkAll");
      if (markAll) markAll.onclick = async function () {
        var r = await BZ.supabase.rpc("mark_notifications_read", { p_ids: null });
        if (r.error) { BZ.toast(BZ.errText(r.error) + " (apply the latest migration if this persists)", "err"); return; }
        await refreshBell(); panel.classList.add("hidden");
      };
      panel.querySelectorAll("[data-notif]").forEach(function (item) {
        item.onclick = async function () {
          await BZ.supabase.rpc("mark_notifications_read", { p_ids: [item.dataset.notif] });
          panel.classList.add("hidden"); refreshBell(); go("notifications");
        };
      });
    };
    document.addEventListener("click", function (e) {
      if (!panel.classList.contains("hidden") && !e.target.closest(".bellwrap")) panel.classList.add("hidden");
    });
    refreshBell();
  }

  /* ---------- enquiries: convert to customer + booking (RPC) ---------- */
  async function convertEnquiry(row, refresh) {
    if (row.status === "converted" || row.converted_booking_id) {
      BZ.toast("This enquiry is already converted — see Bookings.", "warn"); return;
    }
    var ok = await BZ.confirmDialog("Convert enquiry to booking?",
      "A customer record (reused if the phone already exists) and a pending booking will be created from " +
      (row.reference || "this enquiry") + ". Nothing is auto-confirmed.", "Convert");
    if (!ok) return;
    var r = await BZ.supabase.rpc("convert_enquiry", { p_enquiry_id: row.id });
    if (r.error) {
      BZ.toast(BZ.errText(r.error) + " — if the enquiries table is missing, apply migration 20261221214900 first.", "err");
      return;
    }
    var out = Array.isArray(r.data) ? r.data[0] : r.data;
    BZ.toast("Converted" + (out && out.booking_reference ? " → booking " + out.booking_reference : "") + " (pending).", "ok");
    Object.keys(state.refs).forEach(function (k) { delete state.refs[k]; });
    refreshBell();
    if (refresh) refresh();
  }

  /* ---------- invoice WhatsApp share + receipts ---------- */
  function waNumber(phone) {
    var d = String(phone || "").replace(/[^0-9]/g, "");
    if (d.indexOf("00") === 0) d = d.slice(2);
    return d;
  }
  async function whatsappInvoice(invoice) {
    await loadAllRefs();
    var cust = state.refs.customers && state.refs.customers.map[invoice.customer_id];
    var num = waNumber(cust && (cust.whatsapp || cust.phone));
    if (!num) { BZ.toast("Customer has no WhatsApp/phone number saved.", "warn"); return; }
    var lines = [
      "Hello " + (cust ? cust.full_name : "") + ", this is " + BZ.config.businessName + ".",
      "Invoice " + (invoice.invoice_number || String(invoice.id).slice(0, 8)) +
        " — Total " + BZ.money(invoice.total_aed) +
        ", paid " + BZ.money(invoice.amount_paid_aed) +
        ", balance due " + BZ.money(invoice.balance_due_aed) + ".",
      invoice.due_date ? "Due date: " + BZ.fmtDate(invoice.due_date) + "." : "",
      "Please let us know if you would like the PDF invoice here."
    ].filter(Boolean).join("\n");
    window.open("https://wa.me/" + num + "?text=" + encodeURIComponent(lines), "_blank", "noopener");
  }
  async function printPaymentReceipt(payment) {
    await loadAllRefs();
    var inv = state.refs.invoices && state.refs.invoices.map[payment.invoice_id];
    var cust = inv && state.refs.customers && state.refs.customers.map[inv.customer_id];
    BZ.printHTML(
      '<div class="goldline"><h1>' + esc(BZ.config.businessName) + " — Payment Receipt</h1>" +
      "<div>Receipt for invoice <strong>" + esc(inv ? (inv.invoice_number || String(inv.id).slice(0, 8)) : "—") +
      "</strong><br>Date: " + esc(BZ.fmtDateTime(payment.paid_at || payment.created_at)) + "</div></div>" +
      "<p><strong>Received from:</strong> " + esc(cust ? cust.full_name : "—") +
      (cust && cust.phone ? "<br>" + esc(cust.phone) : "") + "</p>" +
      "<table><tbody>" +
      "<tr><td>Amount " + (payment.status === "refunded" ? "refunded" : "received") + "</td><td><strong>" + esc(BZ.money(payment.amount_aed)) + "</strong></td></tr>" +
      "<tr><td>Method</td><td>" + esc(BZ.titleCase(payment.method || "")) + "</td></tr>" +
      "<tr><td>Status</td><td>" + esc(BZ.titleCase(payment.status || "")) + "</td></tr>" +
      (payment.reference ? "<tr><td>Reference</td><td>" + esc(payment.reference) + "</td></tr>" : "") +
      (inv ? "<tr><td>Invoice total</td><td>" + esc(BZ.money(inv.total_aed)) + "</td></tr>" +
             "<tr><td>Balance due</td><td><strong>" + esc(BZ.money(inv.balance_due_aed)) + "</strong></td></tr>" : "") +
      "</tbody></table>" +
      '<p style="margin-top:24px;color:#555">Thank you for choosing ' + esc(BZ.config.businessName) + ".</p>");
  }

  /* ---------- jobs / work orders (assignments + booking context) ---------- */
  var JOB_WORKFLOW = ["created", "assigned", "accepted", "arrived", "work_started",
    "work_completed", "customer_approval", "invoice_generated", "cancelled"];
  async function renderJobs() {
    var el = contentEl();
    await loadAllRefs();
    var r = await BZ.query(["assignments"], function (q) {
      return q.order("assigned_at", { ascending: false }).limit(500);
    });
    if (r.error) {
      el.innerHTML = BZ.errorBox(BZ.errText(r.error) +
        " — job workflow fields need migration 20261221214900 applied.");
      return;
    }
    var rows = r.data || [];
    el.innerHTML =
      '<div class="toolbar"><input type="search" class="grow" id="jSearch" placeholder="Search booking, customer, technician, materials…">' +
      '<select id="jWorkflow"><option value="">All workflow stages</option>' +
      JOB_WORKFLOW.map(function (w) { return '<option value="' + w + '">' + BZ.titleCase(w) + "</option>"; }).join("") + "</select>" +
      '<button class="btn" id="jCsv">Export CSV</button>' +
      '<p class="small muted" style="margin:0">A job is created by assigning a technician to a confirmed booking (Bookings → Open → Assign).</p></div>' +
      '<div id="jTable"></div><p class="small muted" id="jCount"></p>';
    function bookingOf(job) { return state.refs.bookings && state.refs.bookings.map[job.booking_id]; }
    function filtered() {
      var q = document.getElementById("jSearch").value.toLowerCase();
      var wf = document.getElementById("jWorkflow").value;
      return rows.filter(function (job) {
        if (wf && (job.workflow_status || "assigned") !== wf) return false;
        if (!q) return true;
        var b = bookingOf(job);
        var hay = JSON.stringify(job).toLowerCase() + " " +
          (b ? (bookingRef(b) + " " + bookingCustomer(b) + " " + bookingService(b)).toLowerCase() : "");
        return hay.indexOf(q) >= 0;
      });
    }
    function draw() {
      var list = filtered();
      document.getElementById("jCount").textContent = list.length + " of " + rows.length + " jobs (latest 500, live).";
      document.getElementById("jTable").innerHTML = !list.length
        ? BZ.emptyState("No jobs yet", "Assign a technician to a booking and the work order appears here.")
        : '<div class="tablewrap"><table><thead><tr><th>Booking</th><th>Customer / Service</th><th>Technician</th>' +
          "<th>Scheduled</th><th>Workflow</th><th>Materials</th><th>Labour</th><th>Actions</th></tr></thead><tbody>" +
          list.map(function (job) {
            var b = bookingOf(job);
            var tech = state.refs.staff && state.refs.staff.map[job.staff_id];
            return "<tr><td><strong>" + esc(b ? bookingRef(b) : String(job.booking_id || "").slice(0, 8)) + "</strong></td>" +
              "<td>" + esc(b ? bookingCustomer(b) : "—") + '<div class="small muted">' + esc(b ? bookingService(b) : "") + "</div></td>" +
              "<td>" + esc(tech ? refLabel("staff", tech) : "—") + "</td>" +
              "<td>" + esc(b ? BZ.fmtDate(bookingDate(b)) : "—") + '<div class="small muted">' + esc(b ? bookingTime(b) : "") + "</div></td>" +
              "<td>" + BZ.badge(job.workflow_status || "assigned") + '<div class="small muted">' + esc(BZ.titleCase(job.status || "")) + "</div></td>" +
              "<td>" + esc(job.materials_cost_aed == null ? "—" : BZ.money(job.materials_cost_aed)) +
              (job.materials_used ? '<div class="small muted">' + esc(String(job.materials_used).slice(0, 60)) + "</div>" : "") + "</td>" +
              "<td>" + esc(job.labour_charge_aed == null ? "—" : BZ.money(job.labour_charge_aed)) + "</td>" +
              '<td><div class="rowactions"><button class="btn sm primary" data-job-edit="' + esc(job.id) + '">Update job</button>' +
              (b ? '<button class="btn sm" data-job-booking="' + esc(b.id) + '">Booking</button>' : "") +
              "</div></td></tr>";
          }).join("") + "</tbody></table></div>";
    }
    draw();
    document.getElementById("jSearch").oninput = draw;
    document.getElementById("jWorkflow").onchange = draw;
    document.getElementById("jCsv").onclick = function () { BZ.downloadCSV("jobs-" + BZ.todayISO() + ".csv", filtered()); };
    document.getElementById("jTable").onclick = function (e) {
      var edit = e.target.closest("[data-job-edit]"), open = e.target.closest("[data-job-booking]");
      if (edit) {
        var job = rows.filter(function (x) { return String(x.id) === edit.dataset.jobEdit; })[0];
        if (job) openForm("jobs", job, renderJobs);
      } else if (open) {
        var b = state.refs.bookings && state.refs.bookings.map[open.dataset.jobBooking];
        if (b) openBookingDetail(b, renderJobs);
      }
    };
  }

  /* ---------- overview (real queries + charts only) ---------- */
  async function renderOverview() {
    var el = contentEl();
    await loadAllRefs();
    var today = BZ.todayISO();
    function addDays(iso, n) {
      var d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    }
    function rangeFor(kind) {
      if (kind === "today") return [today, today];
      if (kind === "week") {
        var dow = (new Date(today + "T12:00:00").getDay() + 6) % 7;
        return [addDays(today, -dow), addDays(today, 6 - dow)];
      }
      if (kind === "year") return [today.slice(0, 4) + "-01-01", today.slice(0, 4) + "-12-31"];
      if (kind === "custom") return [state.ov.from || today, state.ov.to || today];
      return [today.slice(0, 8) + "01", today]; // month to date
    }
    var range = rangeFor(state.ov.range), from = range[0], to = range[1];
    var results = await Promise.all([
      BZ.query(["bookings"], function (q) { return q.order("created_at", { ascending: false }).limit(1000); }),
      BZ.query(["payments"], function (q) { return q.limit(2000); }),
      BZ.query(["expenses"], function (q) { return q.limit(2000); }),
      BZ.countRows(["customers"]),
      BZ.query(["invoices"], function (q) { return q.limit(1000); }),
      BZ.countRows(["staff"], function (q) { return q.eq("status", "active"); }),
      BZ.query(["enquiries"], function (q) { return q.order("created_at", { ascending: false }).limit(200); }),
      BZ.query(["assignments"], function (q) { return q.limit(1000); })
    ]);
    var bookings = results[0], payments = results[1], expenses = results[2],
      customers = results[3], invoices = results[4], activeStaff = results[5],
      enquiries = results[6], assignments = results[7];
    var errors = results.slice(0, 6).filter(function (r) { return r.error; })
      .map(function (r) { return BZ.errText(r.error); });
    var bRows = bookings.data || [], pRows = payments.data || [], eRows = expenses.data || [],
      iRows = invoices.data || [], enqRows = enquiries.data || [], aRows = assignments.data || [];
    function inRange(v) { var d = String(v || "").slice(0, 10); return d >= from && d <= to; }
    function sum(rows, pred) { return rows.filter(pred).reduce(function (a, r) { return a + Number(r.amount_aed || 0); }, 0); }
    function revenue(rows) {
      return sum(rows, function (p) { return p.status === "completed"; }) -
             sum(rows, function (p) { return p.status === "refunded"; });
    }
    var pRange = pRows.filter(function (p) { return inRange(p.paid_at || p.created_at); });
    var eRange = eRows.filter(function (e) { return inRange(e.spent_on || e.created_at); });
    var bRange = bRows.filter(function (b) { return inRange(b.created_at); });
    var revRange = revenue(pRange), revTotal = revenue(pRows);
    var expRange = sum(eRange, function () { return true; });
    var monthStart = today.slice(0, 8) + "01";
    var revMonth = revenue(pRows.filter(function (p) {
      return String(p.paid_at || p.created_at || "").slice(0, 10) >= monthStart;
    }));
    var byStatus = function (st) { return bRows.filter(function (b) { return b.status === st; }).length; };
    var todayBookings = bRows.filter(function (b) { return bookingDate(b) === today && b.status !== "cancelled"; });
    var activeJobs = aRows.filter(function (a) {
      return ["assigned", "accepted", "en_route", "in_progress"].indexOf(a.status) >= 0;
    }).length;
    var unpaid = iRows.filter(function (i) {
      return ["issued", "partially_paid", "overdue"].indexOf(i.status) >= 0;
    });
    var outstanding = unpaid.reduce(function (a, i) { return a + Number(i.balance_due_aed || 0); }, 0);
    var upcoming = bRows.filter(function (b) {
      var d = bookingDate(b);
      return d && d >= today && ["pending", "confirmed", "assigned"].indexOf(b.status) >= 0;
    }).sort(function (a, b) { return bookingDate(a) < bookingDate(b) ? -1 : 1; }).slice(0, 6);
    var recentPayments = pRows.slice().sort(function (a, b) {
      return String(b.paid_at || b.created_at) < String(a.paid_at || a.created_at) ? -1 : 1;
    }).slice(0, 6);

    function stat(label, value, sub, gold) {
      return '<div class="stat' + (gold ? " goldtop" : "") + '"><div class="label">' + esc(label) +
        '</div><div class="value">' + esc(value) + '</div><div class="sub">' + esc(sub) + "</div></div>";
    }
    var rangeLabel = state.ov.range === "custom" || state.ov.range === "week" || state.ov.range === "year"
      ? BZ.fmtDate(from) + " – " + BZ.fmtDate(to)
      : state.ov.range === "today" ? BZ.fmtDate(today) : "Month to date";
    el.innerHTML =
      '<div class="toolbar"><strong>Period:</strong>' +
      [["today", "Today"], ["week", "This week"], ["month", "This month"], ["year", "This year"], ["custom", "Custom"]]
        .map(function (o) {
          return '<button class="btn sm' + (state.ov.range === o[0] ? " primary" : "") +
            '" data-ov-range="' + o[0] + '">' + o[1] + "</button>";
        }).join("") +
      (state.ov.range === "custom"
        ? '<input type="date" id="ovFrom" value="' + esc(from) + '"><input type="date" id="ovTo" value="' + esc(to) + '">' +
          '<button class="btn sm primary" id="ovApply">Apply</button>' : "") +
      '<span class="small muted">' + esc(rangeLabel) + "</span></div>" +
      '<div class="toolbar quickactions">' +
      [["enquiries", "+ Enquiry"], ["bookings", "+ Booking"], ["customers", "+ Customer"],
       ["jobs", "Jobs"], ["invoices", "+ Invoice"], ["expenses", "+ Expense"]]
        .map(function (o) { return '<button class="btn sm" data-ov-go="' + o[0] + '">' + o[1] + "</button>"; }).join("") +
      "</div>" +
      (errors.length ? '<div class="notice warn"><strong>Some live queries failed</strong> (shown as — below):<br>' +
        errors.map(esc).join("<br>") + "</div>" : "") +
      (enquiries.error ? '<div class="notice warn">Enquiries are not available yet — apply migration ' +
        "<code>20261221214900_enquiries_jobs_staff_records.sql</code> in Supabase, then refresh. (" +
        esc(BZ.errText(enquiries.error)) + ")</div>" : "") +
      '<div class="cards">' +
      stat("Total customers", customers.error ? "—" : customers.count, "All time", true) +
      stat("Total enquiries", enquiries.error ? "—" : enqRows.length,
        enquiries.error ? "Migration pending" :
          enqRows.filter(function (e) { return e.status === "new"; }).length + " new · latest 200 loaded") +
      stat("Today's bookings", bookings.error ? "—" : todayBookings.length, BZ.fmtDate(today)) +
      stat("Pending bookings", bookings.error ? "—" : byStatus("pending"), "Need confirmation", true) +
      stat("Confirmed bookings", bookings.error ? "—" : byStatus("confirmed"), "All time (latest 1,000)") +
      stat("Active jobs", assignments.error ? "—" : activeJobs, "Assigned / on the way / in progress") +
      stat("Completed jobs", bookings.error ? "—" : byStatus("completed"), "All time (latest 1,000)") +
      stat("Cancelled bookings", bookings.error ? "—" : byStatus("cancelled"), "All time (latest 1,000)") +
      stat("Revenue (period)", payments.error ? "—" : BZ.money(revRange), rangeLabel) +
      stat("Monthly revenue", payments.error ? "—" : BZ.money(revMonth), "This calendar month") +
      stat("Total revenue", payments.error ? "—" : BZ.money(revTotal), "Payments minus refunds") +
      stat("Expenses (period)", expenses.error ? "—" : BZ.money(expRange), eRange.length + " records") +
      stat("Net profit (period)", (payments.error || expenses.error) ? "—" : BZ.money(revRange - expRange),
        "Collected revenue − expenses") +
      stat("Unpaid invoices", invoices.error ? "—" : unpaid.length,
        invoices.error ? "" : "Outstanding " + BZ.money(outstanding), true) +
      stat("Active staff", activeStaff.error ? "—" : activeStaff.count, "Technicians & team") +
      stat("Bookings (period)", bookings.error ? "—" : bRange.length, rangeLabel) +
      "</div>" +
      '<div class="grid2"><div class="panel"><h3>Bookings — last 14 days</h3><canvas class="chart" id="chBookings"></canvas></div>' +
      '<div class="panel"><h3>Revenue vs expenses — last 6 months</h3><canvas class="chart" id="chMoney"></canvas>' +
      '<div class="legend"><span><i style="background:#45c8f5"></i>Revenue</span><span><i style="background:#f4b942"></i>Expenses</span></div></div></div>' +
      '<div class="grid2"><div class="panel"><h3>Recent bookings</h3><div id="ovRecent"></div></div>' +
      '<div class="panel"><h3>Bookings by status</h3><canvas class="chart" id="chStatus"></canvas></div></div>' +
      '<div class="grid2"><div class="panel"><h3>Recent enquiries</h3><div id="ovEnquiries"></div></div>' +
      '<div class="panel"><h3>Upcoming appointments</h3><div id="ovUpcoming"></div></div></div>' +
      '<div class="panel"><h3>Recent payments</h3><div id="ovPayments"></div></div>' +
      '<div class="panel" style="margin-top:1rem"><h3>Quick Help</h3><div class="helpgrid">' +
      '<details><summary>Where do new bookings appear?</summary><p>New website bookings appear under Pending bookings. Open Bookings for full details.</p></details>' +
      '<details><summary>How do I assign a technician?</summary><p>Open the booking in Bookings and choose a technician under Assign. They will see the job in the Technician app.</p></details>' +
      '<details><summary>How do I create an invoice?</summary><p>In Invoices, tap New, add the customer, work and amount. Print or save as PDF from there.</p></details>' +
      '<details><summary>Where do I record money?</summary><p>Record received payments in Payments and costs in Expenses. Revenue and Net update automatically.</p></details>' +
      "</div></div>";

    el.querySelectorAll("[data-ov-range]").forEach(function (b) {
      b.onclick = function () { state.ov.range = b.dataset.ovRange; renderOverview(); };
    });
    el.querySelectorAll("[data-ov-go]").forEach(function (b) {
      b.onclick = function () { go(b.dataset.ovGo); };
    });
    var apply = document.getElementById("ovApply");
    if (apply) apply.onclick = function () {
      state.ov.from = document.getElementById("ovFrom").value;
      state.ov.to = document.getElementById("ovTo").value;
      renderOverview();
    };

    var labels = [], values = [];
    for (var i = 13; i >= 0; i--) {
      var iso = addDays(today, -i);
      labels.push(iso.slice(8) + "/" + iso.slice(5, 7));
      values.push(bRows.filter(function (b) { return String(b.created_at || "").slice(0, 10) === iso; }).length);
    }
    BZ.drawBarChart(document.getElementById("chBookings"), labels, values, "#45c8f5");
    var mLabels = [], rev = [], exp = [];
    for (var m = 5; m >= 0; m--) {
      var md = new Date(); md.setMonth(md.getMonth() - m);
      var key = md.toISOString().slice(0, 7);
      mLabels.push(md.toLocaleDateString(BZ.config.locale, { month: "short" }));
      rev.push(revenue(pRows.filter(function (p) {
        return String(p.paid_at || p.created_at || "").slice(0, 7) === key;
      })));
      exp.push(sum(eRows.filter(function (e) {
        return String(e.spent_on || e.created_at || "").slice(0, 7) === key;
      }), function () { return true; }));
    }
    BZ.drawLineChart(document.getElementById("chMoney"), mLabels, [
      { label: "Revenue", color: "#45c8f5", values: rev },
      { label: "Expenses", color: "#f4b942", values: exp }
    ]);
    BZ.drawBarChart(document.getElementById("chStatus"),
      BOOKING_STATUSES.map(function (s) { return BZ.titleCase(s).slice(0, 9); }),
      BOOKING_STATUSES.map(byStatus), "#168bff");

    document.getElementById("ovRecent").innerHTML = bookings.error ? BZ.errorBox(BZ.errText(bookings.error))
      : (!bRows.length ? BZ.emptyState("No bookings yet", "Website booking requests will appear here.")
        : '<div class="tablewrap"><table><thead><tr><th>Ref</th><th>Customer</th><th>Service</th><th>Date</th><th>Status</th></tr></thead><tbody>' +
          bRows.slice(0, 8).map(function (b) {
            return "<tr><td>" + esc(bookingRef(b)) + "</td><td>" + esc(bookingCustomer(b)) + "</td><td>" +
              esc(bookingService(b)) + "</td><td>" + esc(BZ.fmtDate(bookingDate(b))) + "</td><td>" + BZ.badge(b.status) + "</td></tr>";
          }).join("") + "</tbody></table></div>" +
          '<p style="margin-top:.8rem"><button class="btn sm primary" id="ovAllBookings">Open Bookings</button></p>');
    var ob = document.getElementById("ovAllBookings");
    if (ob) ob.onclick = function () { go("bookings"); };

    document.getElementById("ovEnquiries").innerHTML = enquiries.error
      ? BZ.emptyState("Enquiries not set up yet", "Apply the latest migration in Supabase to enable this.")
      : (!enqRows.length ? BZ.emptyState("No enquiries yet", "Add WhatsApp, phone and manual enquiries from the Enquiries module.")
        : '<div class="tablewrap"><table><thead><tr><th>Ref</th><th>Customer</th><th>Source</th><th>Status</th><th>Follow up</th></tr></thead><tbody>' +
          enqRows.slice(0, 6).map(function (e) {
            return "<tr><td>" + esc(e.reference || String(e.id).slice(0, 8)) + "</td><td>" + esc(e.full_name) +
              "</td><td>" + esc(BZ.titleCase(e.source || "")) + "</td><td>" + BZ.badge(e.status) +
              "</td><td>" + esc(BZ.fmtDate(e.follow_up_date)) + "</td></tr>";
          }).join("") + '</tbody></table></div><p style="margin-top:.8rem">' +
          '<button class="btn sm primary" id="ovAllEnquiries">Open Enquiries</button></p>');
    var oe = document.getElementById("ovAllEnquiries");
    if (oe) oe.onclick = function () { go("enquiries"); };

    document.getElementById("ovUpcoming").innerHTML = !upcoming.length
      ? BZ.emptyState("No upcoming appointments", "Confirmed and pending bookings with a future date will appear here.")
      : '<div class="tablewrap"><table><thead><tr><th>Date</th><th>Customer</th><th>Service</th><th>Status</th></tr></thead><tbody>' +
        upcoming.map(function (b) {
          return "<tr><td>" + esc(BZ.fmtDate(bookingDate(b))) + '<div class="small muted">' + esc(bookingTime(b)) +
            "</div></td><td>" + esc(bookingCustomer(b)) + "</td><td>" + esc(bookingService(b)) +
            "</td><td>" + BZ.badge(b.status) + "</td></tr>";
        }).join("") + "</tbody></table></div>";

    document.getElementById("ovPayments").innerHTML = payments.error ? BZ.errorBox(BZ.errText(payments.error))
      : (!recentPayments.length ? BZ.emptyState("No payments yet", "Recorded payments will appear here.")
        : '<div class="tablewrap"><table><thead><tr><th>Date</th><th>Invoice</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead><tbody>' +
          recentPayments.map(function (p) {
            var inv = state.refs.invoices && state.refs.invoices.map[p.invoice_id];
            return "<tr><td>" + esc(BZ.fmtDate(p.paid_at || p.created_at)) + "</td><td>" +
              esc(inv ? (inv.invoice_number || String(inv.id).slice(0, 8)) : "—") + "</td><td>" +
              esc(BZ.titleCase(p.method || "")) + "</td><td>" + BZ.badge(p.status) + "</td><td>" +
              esc(BZ.money(p.amount_aed)) + "</td></tr>";
          }).join("") + "</tbody></table></div>");
    refreshBell();
  }

  /* ---------- bookings (full workflow) ---------- */
  async function fetchBookings() {
    await loadAllRefs();
    var r = await BZ.query(["bookings"], function (q) {
      return q.order("created_at", { ascending: false }).limit(500);
    });
    if (r.error && BZ.isMissingColumn(r.error)) r = await BZ.query(["bookings"], function (q) { return q.limit(500); });
    return r;
  }
  async function renderBookings() {
    var el = contentEl();
    var r = await fetchBookings();
    if (r.error) { el.innerHTML = BZ.errorBox(BZ.errText(r.error)); return; }
    var rows = r.data || [];
    el.innerHTML =
      '<div class="toolbar"><input type="search" class="grow" id="bSearch" placeholder="Search ref, customer, phone, service, area…">' +
      '<select id="bStatus"><option value="">All statuses</option>' + BOOKING_STATUSES.map(function (s) {
        return '<option value="' + s + '">' + BZ.titleCase(s) + "</option>"; }).join("") + "</select>" +
      '<input type="date" id="bDate" title="Preferred date">' +
      '<button class="btn" id="bCsv">Export CSV</button><button class="btn primary" id="bNew">+ New booking</button></div>' +
      '<div id="bTable"></div><p class="small muted" id="bCount"></p>';
    function filtered() {
      var q = document.getElementById("bSearch").value.toLowerCase();
      var st = document.getElementById("bStatus").value, dt = document.getElementById("bDate").value;
      return rows.filter(function (b) {
        if (st && b.status !== st) return false;
        if (dt && bookingDate(b) !== dt) return false;
        if (q && JSON.stringify(b).toLowerCase().indexOf(q) < 0 &&
            bookingCustomer(b).toLowerCase().indexOf(q) < 0 && bookingService(b).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
    }
    function draw() {
      var list = filtered();
      document.getElementById("bCount").textContent = list.length + " of " + rows.length + " bookings (latest 500, live).";
      document.getElementById("bTable").innerHTML = !list.length
        ? BZ.emptyState("No bookings match", "New website requests appear here as “new/pending” — confirm them before they count as scheduled.")
        : '<div class="tablewrap"><table><thead><tr><th>Ref</th><th>Customer</th><th>Service</th><th>Preferred</th><th>Area</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
          list.map(function (b) {
            return "<tr><td><strong>" + esc(bookingRef(b)) + "</strong><div class=\"small muted\">" + esc(BZ.fmtDate(b.created_at)) + "</div></td>" +
              "<td>" + esc(bookingCustomer(b)) + '<div class="small muted">' + esc(bookingPhone(b)) + "</div></td>" +
              "<td>" + esc(bookingService(b)) + "</td>" +
              "<td>" + esc(BZ.fmtDate(bookingDate(b))) + '<div class="small muted">' + esc(bookingTime(b)) + "</div></td>" +
              "<td>" + esc(b.area || b.city || "—") + "</td><td>" + BZ.badge(b.status) + "</td>" +
              '<td><div class="rowactions"><button class="btn sm primary" data-open="' + esc(b.id) + '">Open</button>' +
              '<button class="btn sm" data-edit="' + esc(b.id) + '">Edit</button>' +
              '<button class="btn sm danger" data-del="' + esc(b.id) + '">Delete</button></div></td></tr>';
          }).join("") + "</tbody></table></div>";
    }
    draw();
    ["bSearch", "bStatus", "bDate"].forEach(function (id) {
      document.getElementById(id).addEventListener("input", draw);
      document.getElementById(id).addEventListener("change", draw);
    });
    document.getElementById("bCsv").onclick = function () { BZ.downloadCSV("bookings-" + BZ.todayISO() + ".csv", filtered()); };
    document.getElementById("bNew").onclick = function () { openBookingForm(null, renderBookings); };
    document.getElementById("bTable").onclick = async function (e) {
      var open = e.target.closest("[data-open]"), edit = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
      var id = open ? open.dataset.open : edit ? edit.dataset.edit : del ? del.dataset.del : null;
      if (!id) return;
      var row = rows.filter(function (x) { return String(x.id) === id; })[0];
      if (open) openBookingDetail(row, renderBookings);
      else if (edit) openBookingForm(row, renderBookings);
      else if (await BZ.confirmDialog("Delete booking?", "Booking " + bookingRef(row) + " will be permanently deleted.", "Delete")) {
        var d = await BZ.deleteRow(["bookings"], row.id);
        if (d.error) BZ.toast(BZ.errText(d.error), "err");
        else { BZ.toast("Booking deleted.", "ok"); BZ.logActivity("delete", "bookings", row.id, null, state.user.id); renderBookings(); }
      }
    };
  }

  function openBookingForm(row, onSaved) {
    var fields = [
      F("customer_id", "Customer (create in Customers first if new)", "ref", { ref: "customers", required: true }),
      F("service_id", "Service", "ref", { ref: "services" }),
      F("category_id", "Category", "ref", { ref: "categories" }),
      F("status", "Status", "select", { options: BOOKING_STATUSES }),
      F("source", "Source", "select", { options: ["website", "whatsapp", "phone", "email", "admin", "other"] }),
      F("priority", "Priority", "select", { options: ["low", "normal", "high", "urgent"] }),
      F("description", "Problem / job description", "textarea", { required: true }),
      F("city", "City", "select", { options: ["Al Ain", "Abu Dhabi"], required: true }),
      F("area", "Area"), F("address", "Address", "textarea"),
      F("preferred_date", "Preferred date", "date"),
      F("preferred_time_from", "Preferred time from", "time"), F("preferred_time_to", "Preferred time to", "time"),
      F("scheduled_start", "Scheduled start (confirmed)", "datetime"), F("scheduled_end", "Scheduled end", "datetime"),
      F("quoted_amount_aed", "Quoted amount AED", "money"),
      F("internal_notes", "Internal notes", "textarea"),
      F("cancellation_reason", "Cancellation reason")
    ];
    var def = { title: "Booking", table: ["bookings"], fields: fields };
    MODULES.__booking = def;
    // Reuse the generic form engine, then drop empty optional columns it may
    // not know about by letting Supabase report real column errors.
    openForm("__booking", row, onSaved);
  }

  async function updateBookingStatus(booking, status) {
    var r = await BZ.updateRow(["bookings"], booking.id, { status: status });
    if (r.error) { BZ.toast(BZ.errText(r.error), "err"); return false; }
    BZ.toast("Booking " + bookingRef(booking) + " → " + BZ.titleCase(status), "ok");
    return true;
  }

  async function openBookingDetail(b, refresh) {
    var ov = BZ.openModal('<div class="modalhead"><h2>Booking ' + esc(bookingRef(b)) + " " + BZ.badge(b.status) +
      '</h2><button class="xbtn" data-x aria-label="Close">×</button></div><div id="bdBody">' + BZ.loading() + "</div>", { wide: true });
    ov.querySelector("[data-x]").onclick = BZ.closeModal;
    var parts = await Promise.all([
      BZ.query(["booking_status_history"], function (q) { return q.eq("booking_id", b.id).order("created_at", { ascending: false }).limit(50); }),
      BZ.query(["assignments"], function (q) { return q.eq("booking_id", b.id).limit(20); }),
      BZ.query(["booking_photos"], function (q) { return q.eq("booking_id", b.id).limit(50); }),
      BZ.query(["job_photos"], function (q) { return q.eq("booking_id", b.id).limit(50); }),
      BZ.query(["invoices"], function (q) { return q.eq("booking_id", b.id).limit(20); })
    ]);
    var history = parts[0], assigns = parts[1], invoices = parts[4];
    var photos = { error: parts[2].error && parts[3].error ? parts[2].error : null,
      data: (parts[2].data || []).map(function (x) { return Object.assign({ _bucket: BZ.config.bookingBucket }, x); })
        .concat((parts[3].data || []).map(function (x) { return Object.assign({ _bucket: BZ.config.buckets.jobPhotos }, x); })) };
    var staffOptions = (state.refs.staff ? state.refs.staff.rows : []).map(function (s) {
      return '<option value="' + esc(s.id) + '">' + esc(refLabel("staff", s)) + "</option>";
    }).join("");
    var body = document.getElementById("bdBody");
    if (!body) return;
    body.innerHTML =
      '<dl class="kv">' +
      "<dt>Customer</dt><dd>" + esc(bookingCustomer(b)) + " · " + esc(bookingPhone(b) || "—") + "</dd>" +
      "<dt>Service</dt><dd>" + esc(bookingService(b)) + "</dd>" +
      "<dt>Preferred</dt><dd>" + esc(BZ.fmtDate(bookingDate(b))) + " " + esc(bookingTime(b)) + "</dd>" +
      "<dt>Address</dt><dd>" + esc([b.address, b.area, b.city].filter(Boolean).join(", ") || "—") + "</dd>" +
      "<dt>Description</dt><dd>" + esc(b.description || "—") + "</dd>" +
      "<dt>Source</dt><dd>" + esc(b.source || "—") + " · received " + esc(BZ.fmtDateTime(b.created_at)) + "</dd></dl>" +

      "<h3 style=\"margin-top:1.1rem\">Change status</h3><div class=\"statusrow\">" +
      BOOKING_STATUSES.map(function (s) {
        return '<button class="btn sm' + (b.status === s ? " primary" : "") + '" data-status="' + s + '">' + BZ.titleCase(s) + "</button>";
      }).join("") + "</div>" +

      '<div class="grid2"><div><h3>Assign technician</h3>' +
      (assigns.error ? BZ.errorBox(BZ.errText(assigns.error))
        : (assigns.data && assigns.data.length
          ? assigns.data.map(function (a) {
              var st = state.refs.staff && state.refs.staff.map[a.staff_id];
              return '<div class="small">' + esc(st ? refLabel("staff", st) : String(a.staff_id || "").slice(0, 8)) +
                " — " + BZ.badge(a.status) + "</div>";
            }).join("")
          : '<p class="small muted">No technician assigned yet.</p>')) +
      '<div class="toolbar" style="margin-top:.5rem"><select id="bdStaff" class="grow"><option value="">Select technician…</option>' + staffOptions + "</select>" +
      '<button class="btn sm primary" id="bdAssign">Assign</button></div></div>' +

      "<div><h3>Reschedule</h3><div class=\"toolbar\">" +
      '<input type="date" id="bdDate" value="' + esc(b.preferred_date || "") + '">' +
      '<input type="time" id="bdTimeFrom" value="' + esc(String(b.preferred_time_from || "").slice(0, 5)) + '">' +
      '<input type="time" id="bdTimeTo" value="' + esc(String(b.preferred_time_to || "").slice(0, 5)) + '">' +
      '<button class="btn sm primary" id="bdResched">Save preferred</button></div>' +
      '<div class="toolbar"><input type="datetime-local" id="bdStart" value="' + esc(String(b.scheduled_start || "").slice(0, 16)) + '">' +
      '<input type="datetime-local" id="bdEnd" value="' + esc(String(b.scheduled_end || "").slice(0, 16)) + '">' +
      '<button class="btn sm" id="bdSched">Save confirmed schedule</button></div>' +
      '<p class="small muted">Confirmed schedule is what overlap checks and the calendar use first.</p></div></div>' +

      "<h3 style=\"margin-top:1rem\">Internal notes</h3>" +
      (b.internal_notes ? '<p class="small" style="white-space:pre-wrap">' + esc(b.internal_notes) + "</p>"
        : '<p class="small muted">No internal notes yet.</p>') +
      '<div class="toolbar"><input type="text" id="bdNote" class="grow" placeholder="Add an internal note…">' +
      '<button class="btn sm primary" id="bdAddNote">Add note</button></div>' +

      "<h3 style=\"margin-top:1rem\">Photos</h3><div id=\"bdPhotos\">" +
      (photos.error ? BZ.errorBox(BZ.errText(photos.error))
        : (photos.data && photos.data.length ? BZ.loading() : '<p class="small muted">No photos attached.</p>')) + "</div>" +

      "<h3 style=\"margin-top:1rem\">Invoices</h3>" +
      (invoices.error ? BZ.errorBox(BZ.errText(invoices.error))
        : (invoices.data && invoices.data.length
          ? invoices.data.map(function (i) {
              return '<div class="small">' + esc(i.invoice_number || String(i.id).slice(0, 8)) + " · " + BZ.money(i.total_aed) +
                " · balance " + BZ.money(i.balance_due_aed) + " " + BZ.badge(i.status) + "</div>";
            }).join("")
          : '<p class="small muted">No invoice for this booking yet — create one in Invoices.</p>')) +

      "<h3 style=\"margin-top:1rem\">History</h3>" +
      (history.error ? BZ.errorBox(BZ.errText(history.error))
        : (history.data && history.data.length
          ? '<ul class="timeline">' + history.data.map(function (h) {
              return "<li>" + esc(BZ.titleCase(h.old_status || "—")) + " → <strong>" + esc(BZ.titleCase(h.new_status || "")) +
                "</strong>" + (h.note ? " — " + esc(h.note) : "") +
                '<div class="small muted">' + esc(BZ.fmtDateTime(h.created_at)) + "</div></li>";
            }).join("") + "</ul>"
          : '<p class="small muted">No status history recorded.</p>')) +
      '<div class="modalfoot"><button class="btn" data-x2>Close</button></div>';
    body.querySelector("[data-x2]").onclick = BZ.closeModal;

    if (!photos.error && photos.data && photos.data.length) {
      var html = '<div class="photogrid">';
      for (var i = 0; i < photos.data.length; i++) {
        var p = photos.data[i];
        var url = await BZ.signedUrl(p._bucket || BZ.config.buckets.jobPhotos, p.storage_path);
        html += "<figure>" + (url ? '<img src="' + esc(url) + '" alt="Booking photo">' : '<div class="empty">No preview</div>') +
          "<figcaption>" + esc(BZ.titleCase(p.photo_type || "photo")) + " · " + esc(BZ.fmtDate(p.created_at)) + "</figcaption></figure>";
      }
      var ph = document.getElementById("bdPhotos");
      if (ph) ph.innerHTML = html + "</div>";
    }

    body.querySelectorAll("[data-status]").forEach(function (btn) {
      btn.onclick = async function () {
        if (await updateBookingStatus(b, btn.dataset.status)) { b.status = btn.dataset.status; BZ.closeModal(); refresh(); }
      };
    });
    document.getElementById("bdAssign").onclick = async function () {
      var staffId = document.getElementById("bdStaff").value;
      if (!staffId) { BZ.toast("Select a technician.", "warn"); return; }
      var r = await BZ.supabase.rpc("assign_booking", { p_booking_id: b.id, p_staff_id: staffId, p_note: null });
      if (r.error) { BZ.toast(BZ.errText(r.error), "err"); return; }
      BZ.toast("Technician assigned.", "ok"); BZ.closeModal(); refresh();
    };
    document.getElementById("bdResched").onclick = async function () {
      var r = await BZ.updateRow(["bookings"], b.id, {
        preferred_date: document.getElementById("bdDate").value || null,
        preferred_time_from: document.getElementById("bdTimeFrom").value || null,
        preferred_time_to: document.getElementById("bdTimeTo").value || null });
      if (r.error) BZ.toast(BZ.errText(r.error), "err");
      else { BZ.toast("Preferred time updated.", "ok"); BZ.closeModal(); refresh(); }
    };
    document.getElementById("bdSched").onclick = async function () {
      var sv = document.getElementById("bdStart").value, ev = document.getElementById("bdEnd").value;
      var r = await BZ.updateRow(["bookings"], b.id, {
        scheduled_start: sv ? new Date(sv).toISOString() : null,
        scheduled_end: ev ? new Date(ev).toISOString() : null });
      if (r.error) BZ.toast(BZ.errText(r.error), "err");
      else { BZ.toast("Schedule saved (overlap-checked by the database).", "ok"); BZ.closeModal(); refresh(); }
    };
    document.getElementById("bdAddNote").onclick = async function () {
      var text = document.getElementById("bdNote").value.trim();
      if (!text) return;
      var stamp = "[" + BZ.fmtDateTime(new Date().toISOString()) + "] " + text;
      var merged = b.internal_notes ? b.internal_notes + "\n" + stamp : stamp;
      var r = await BZ.updateRow(["bookings"], b.id, { internal_notes: merged });
      if (r.error) BZ.toast(BZ.errText(r.error), "err");
      else { b.internal_notes = merged; BZ.toast("Note added.", "ok"); openBookingDetail(b, refresh); }
    };
  }

  /* ---------- calendar (month / week / day) ---------- */
  async function renderCalendar() {
    var el = contentEl();
    if (!state.cal) state.cal = { view: "month", cursor: new Date() };
    var r = await fetchBookings();
    if (r.error) { el.innerHTML = BZ.errorBox(BZ.errText(r.error)); return; }
    var rows = (r.data || []).filter(function (b) { return bookingDate(b); });
    var cal = state.cal, cursor = cal.cursor;
    function iso(d) { return d.toLocaleDateString("en-CA", { timeZone: BZ.config.timezone }); }
    function eventsOn(dateIso) { return rows.filter(function (b) { return bookingDate(b) === dateIso; }); }
    function eventBtn(b) {
      var cls = b.status === "completed" ? " done" : b.status === "cancelled" ? " cancelled" : "";
      return '<button class="calevent' + cls + '" data-open="' + esc(b.id) + '">' +
        esc((bookingTime(b) ? bookingTime(b) + " · " : "") + bookingCustomer(b) + " — " + bookingService(b)) + "</button>";
    }
    var title = cal.view === "day" ? BZ.fmtDate(iso(cursor))
      : cursor.toLocaleDateString(BZ.config.locale, { month: "long", year: "numeric" });
    var html = '<div class="calhead"><button class="btn sm" id="calPrev">‹ Prev</button>' +
      '<button class="btn sm" id="calToday">Today</button><button class="btn sm" id="calNext">Next ›</button>' +
      "<h2 style=\"flex:1;margin:0\">" + esc(title) + '</h2><div class="tabs" style="margin:0">' +
      ["month", "week", "day"].map(function (v) {
        return '<button data-view="' + v + '"' + (cal.view === v ? ' class="active"' : "") + ">" + BZ.titleCase(v) + "</button>";
      }).join("") + "</div></div>";

    if (cal.view === "month") {
      var first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      var start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
      html += '<div class="calgrid">' + ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(function (d) {
        return '<div class="caldow">' + d + "</div>"; }).join("");
      for (var i = 0; i < 42; i++) {
        var d = new Date(start); d.setDate(start.getDate() + i);
        var di = iso(d);
        html += '<div class="calday' + (d.getMonth() !== cursor.getMonth() ? " other" : "") +
          (di === BZ.todayISO() ? " today" : "") + '"><div class="dnum">' + d.getDate() + "</div>" +
          eventsOn(di).slice(0, 4).map(eventBtn).join("") +
          (eventsOn(di).length > 4 ? '<div class="small muted">+' + (eventsOn(di).length - 4) + " more</div>" : "") + "</div>";
      }
      html += "</div>";
    } else if (cal.view === "week") {
      var monday = new Date(cursor); monday.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
      html += '<div class="weekgrid">';
      for (var w = 0; w < 7; w++) {
        var wd = new Date(monday); wd.setDate(monday.getDate() + w);
        var wi = iso(wd);
        html += '<div class="calday' + (wi === BZ.todayISO() ? " today" : "") + '" style="min-height:180px">' +
          '<div class="dnum">' + wd.toLocaleDateString(BZ.config.locale, { weekday: "short" }) + " " + wd.getDate() + "</div>" +
          (eventsOn(wi).length ? eventsOn(wi).map(eventBtn).join("") : '<div class="small muted">No jobs</div>') + "</div>";
      }
      html += "</div>";
    } else {
      var list = eventsOn(iso(cursor));
      html += '<div class="panel daylist">' + (list.length ? list.map(eventBtn).join("")
        : BZ.emptyState("No jobs on this day")) + "</div>";
    }
    html += '<p class="small muted" style="margin-top:.7rem">Confirmed schedule first, otherwise preferred date. Click a job to open it.</p>';
    el.innerHTML = html;
    function move(dir) {
      if (cal.view === "month") cursor.setMonth(cursor.getMonth() + dir);
      else if (cal.view === "week") cursor.setDate(cursor.getDate() + 7 * dir);
      else cursor.setDate(cursor.getDate() + dir);
      renderCalendar();
    }
    document.getElementById("calPrev").onclick = function () { move(-1); };
    document.getElementById("calNext").onclick = function () { move(1); };
    document.getElementById("calToday").onclick = function () { cal.cursor = new Date(); renderCalendar(); };
    el.querySelectorAll("[data-view]").forEach(function (b) {
      b.onclick = function () { cal.view = b.dataset.view; renderCalendar(); };
    });
    el.querySelectorAll("[data-open]").forEach(function (b) {
      b.onclick = function () {
        var row = rows.filter(function (x) { return String(x.id) === b.dataset.open; })[0];
        if (row) openBookingDetail(row, renderCalendar);
      };
    });
  }

  /* ---------- invoices: items + print/PDF (totals are trigger-maintained) ---------- */
  async function openInvoiceItems(invoice, refresh) {
    var ov = BZ.openModal('<div class="modalhead"><h2>Invoice ' + esc(invoice.invoice_number || String(invoice.id).slice(0, 8)) +
      ' — items</h2><button class="xbtn" data-x aria-label="Close">×</button></div><div id="iiBody">' + BZ.loading() + "</div>", { wide: true });
    ov.querySelector("[data-x]").onclick = BZ.closeModal;
    async function draw() {
      var fresh = await BZ.query(["invoices"], function (q) { return q.eq("id", invoice.id).limit(1); });
      if (!fresh.error && fresh.data && fresh.data[0]) invoice = fresh.data[0];
      var r = await BZ.query(["invoice_items"], function (q) { return q.eq("invoice_id", invoice.id).order("sort_order").limit(100); });
      var body = document.getElementById("iiBody"); if (!body) return;
      if (r.error) { body.innerHTML = BZ.errorBox(BZ.errText(r.error)); return; }
      var items = r.data || [];
      body.innerHTML =
        (items.length
          ? '<div class="tablewrap"><table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Line total</th><th></th></tr></thead><tbody>' +
            items.map(function (i) {
              return "<tr><td>" + esc(i.description) + "</td><td>" + esc(i.quantity) + "</td><td>" +
                esc(BZ.money(i.unit_price_aed)) + "</td><td>" + esc(BZ.money(i.line_total_aed)) +
                '</td><td><button class="btn sm danger" data-del-item="' + esc(i.id) + '">Delete</button></td></tr>';
            }).join("") + "</tbody></table></div>"
          : BZ.emptyState("No line items yet")) +
        "<p><strong>Subtotal " + esc(BZ.money(invoice.subtotal_aed)) + "</strong> · Discount " + esc(BZ.money(invoice.discount_aed)) +
        " · Tax " + esc(BZ.money(invoice.tax_amount_aed)) + " (" + esc(invoice.tax_rate_percent || 0) + "%)" +
        " · <strong>Total " + esc(BZ.money(invoice.total_aed)) + "</strong> · Paid " + esc(BZ.money(invoice.amount_paid_aed)) +
        " · <strong>Balance " + esc(BZ.money(invoice.balance_due_aed)) + "</strong> " + BZ.badge(invoice.status) + "</p>" +
        '<p class="small muted">Totals, tax and paid status are recalculated by the database whenever items or payments change.</p>' +
        '<h3>Add item</h3><div class="toolbar"><input type="text" id="iiDesc" class="grow" placeholder="Description e.g. AC deep cleaning">' +
        '<input type="number" id="iiQty" value="1" min="0" step="any" style="max-width:90px" title="Quantity">' +
        '<input type="number" id="iiPrice" placeholder="Unit price AED" min="0" step="any" style="max-width:150px">' +
        '<button class="btn primary" id="iiAdd">Add</button></div>' +
        '<div class="modalfoot"><button class="btn goldbtn" id="iiPrint">Print / PDF</button><button class="btn" data-x2>Close</button></div>';
      body.querySelector("[data-x2]").onclick = BZ.closeModal;
      body.querySelectorAll("[data-del-item]").forEach(function (b) {
        b.onclick = async function () {
          var d = await BZ.deleteRow(["invoice_items"], b.dataset.delItem);
          if (d.error) BZ.toast(BZ.errText(d.error), "err"); else { draw(); if (refresh) refresh(); }
        };
      });
      document.getElementById("iiAdd").onclick = async function () {
        var desc = document.getElementById("iiDesc").value.trim();
        if (!desc) { BZ.toast("Enter a description.", "warn"); return; }
        var ins = await BZ.insertRow(["invoice_items"], {
          invoice_id: invoice.id, description: desc,
          quantity: Number(document.getElementById("iiQty").value || 1),
          unit_price_aed: Number(document.getElementById("iiPrice").value || 0)
        });
        if (ins.error) BZ.toast(BZ.errText(ins.error), "err"); else { draw(); if (refresh) refresh(); }
      };
      document.getElementById("iiPrint").onclick = function () { printInvoice(invoice); };
    }
    draw();
  }

  async function printInvoice(invoice, asReceipt) {
    await loadAllRefs();
    var fresh = await BZ.query(["invoices"], function (q) { return q.eq("id", invoice.id).limit(1); });
    if (!fresh.error && fresh.data && fresh.data[0]) invoice = fresh.data[0];
    var itemsR = await BZ.query(["invoice_items"], function (q) { return q.eq("invoice_id", invoice.id).order("sort_order").limit(100); });
    var items = itemsR.data || [];
    var cust = state.refs.customers && state.refs.customers.map[invoice.customer_id];
    BZ.printHTML(
      '<div class="goldline"><h1>' + esc(BZ.config.businessName) + (asReceipt ? " — Receipt" : " — Invoice") + "</h1>" +
      "<div>Invoice #: <strong>" + esc(invoice.invoice_number || String(invoice.id).slice(0, 8)) + "</strong> · Status: " + esc(BZ.titleCase(invoice.status || "")) +
      "<br>Issued: " + esc(BZ.fmtDate(invoice.issue_date)) + " · Due: " + esc(BZ.fmtDate(invoice.due_date)) + "</div></div>" +
      "<p><strong>Billed to:</strong> " + esc(cust ? cust.full_name : "—") +
      (cust && cust.phone ? "<br>" + esc(cust.phone) : "") +
      (cust && cust.address ? "<br>" + esc([cust.address, cust.area, cust.city].filter(Boolean).join(", ")) : "") + "</p>" +
      (itemsR.error ? "<p>Line items could not be loaded: " + esc(BZ.errText(itemsR.error)) + "</p>"
        : '<table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>' +
          (items.length ? items.map(function (i) {
            return "<tr><td>" + esc(i.description) + "</td><td>" + esc(i.quantity) + "</td><td>" +
              esc(BZ.money(i.unit_price_aed)) + "</td><td>" + esc(BZ.money(i.line_total_aed)) + "</td></tr>";
          }).join("") : '<tr><td colspan="4">No line items</td></tr>') + "</tbody></table>") +
      '<table style="margin-top:14px;max-width:360px;margin-left:auto"><tbody>' +
      "<tr><td>Subtotal</td><td>" + esc(BZ.money(invoice.subtotal_aed)) + "</td></tr>" +
      "<tr><td>Discount</td><td>−" + esc(BZ.money(invoice.discount_aed)) + "</td></tr>" +
      "<tr><td>Tax (" + esc(invoice.tax_rate_percent || 0) + "%)</td><td>" + esc(BZ.money(invoice.tax_amount_aed)) + "</td></tr>" +
      "<tr><td><strong>Total</strong></td><td><strong>" + esc(BZ.money(invoice.total_aed)) + "</strong></td></tr>" +
      "<tr><td>Paid</td><td>" + esc(BZ.money(invoice.amount_paid_aed)) + "</td></tr>" +
      "<tr><td><strong>Balance due</strong></td><td><strong>" + esc(BZ.money(invoice.balance_due_aed)) + "</strong></td></tr></tbody></table>" +
      (invoice.notes ? "<p>" + esc(invoice.notes) + "</p>" : "") +
      '<p style="margin-top:24px;color:#555">Thank you for choosing ' + esc(BZ.config.businessName) + ".</p>");
  }

  /* ---------- portfolio images ---------- */
  async function openPortfolioImages(project) {
    var ov = BZ.openModal('<div class="modalhead"><h2>' + esc(project.title_en) +
      ' — images</h2><button class="xbtn" data-x aria-label="Close">×</button></div><div id="piBody">' + BZ.loading() + "</div>", { wide: true });
    ov.querySelector("[data-x]").onclick = BZ.closeModal;
    async function draw() {
      var r = await BZ.query(["portfolio_images"], function (q) { return q.eq("project_id", project.id).order("sort_order").limit(50); });
      var body = document.getElementById("piBody"); if (!body) return;
      if (r.error) { body.innerHTML = BZ.errorBox(BZ.errText(r.error)); return; }
      var imgs = r.data || [];
      body.innerHTML =
        (imgs.length ? '<div class="photogrid">' + imgs.map(function (i) {
          var url = BZ.supabase.storage.from(BZ.config.buckets.portfolio).getPublicUrl(i.storage_path).data.publicUrl;
          return '<figure><img src="' + esc(url) + '" alt="' + esc(i.alt_en || project.title_en) + '"><figcaption>' +
            (i.is_cover ? "Cover · " : "") + esc(i.alt_en || "") +
            ' <button class="btn sm danger" data-del-img="' + esc(i.id) + '">Delete</button></figcaption></figure>';
        }).join("") + "</div>" : BZ.emptyState("No images yet", "Only upload real job photos the customer agreed to publish.")) +
        '<div class="toolbar" style="margin-top:1rem"><input type="file" id="piFile" accept="image/*" class="grow">' +
        '<input type="text" id="piAlt" placeholder="Alt text" style="max-width:220px">' +
        '<label class="checkrow"><input type="checkbox" id="piCover"> Cover</label>' +
        '<button class="btn primary" id="piUpload">Upload</button></div>' +
        '<div class="modalfoot"><button class="btn" data-x2>Close</button></div>';
      body.querySelector("[data-x2]").onclick = BZ.closeModal;
      body.querySelectorAll("[data-del-img]").forEach(function (b) {
        b.onclick = async function () {
          var d = await BZ.deleteRow(["portfolio_images"], b.dataset.delImg);
          if (d.error) BZ.toast(BZ.errText(d.error), "err"); else draw();
        };
      });
      document.getElementById("piUpload").onclick = async function () {
        var file = document.getElementById("piFile").files[0];
        if (!file) { BZ.toast("Choose an image.", "warn"); return; }
        var path = project.id + "/" + Date.now() + "-" + BZ.safeFileName(file.name);
        var up = await BZ.uploadFile([BZ.config.buckets.portfolio], path, file);
        if (up.error) { BZ.toast(BZ.errText(up.error), "err"); return; }
        var ins = await BZ.insertRow(["portfolio_images"], {
          project_id: project.id, storage_path: up.path,
          alt_en: document.getElementById("piAlt").value || null,
          is_cover: document.getElementById("piCover").checked
        });
        if (ins.error) BZ.toast(BZ.errText(ins.error), "err"); else { BZ.toast("Image uploaded.", "ok"); draw(); }
      };
    }
    draw();
  }

  /* ---------- payments: refund ---------- */
  async function refundPayment(payment, refresh) {
    if (payment.status === "refunded") { BZ.toast("This record is already a refund.", "warn"); return; }
    var ok = await BZ.confirmDialog("Record a refund?",
      "A refunded payment of " + BZ.money(payment.amount_aed) + " will be recorded against the same invoice, " +
      "which reduces its amount paid. Returning the money via bank/card must still be done with your provider.", "Record refund");
    if (!ok) return;
    var r = await BZ.insertRow(["payments"], {
      invoice_id: payment.invoice_id, amount_aed: payment.amount_aed,
      method: payment.method || "cash", status: "refunded",
      paid_at: new Date().toISOString(),
      reference: "Refund of " + (payment.reference || String(payment.id).slice(0, 8)),
      notes: "Refund recorded from admin"
    });
    if (r.error) { BZ.toast(BZ.errText(r.error), "err"); return; }
    BZ.toast("Refund recorded.", "ok");
    if (refresh) refresh();
  }

  /* ---------- reports ---------- */
  async function renderReports() {
    var el = contentEl();
    var today = BZ.todayISO();
    if (!state.report) state.report = { from: today.slice(0, 8) + "01", to: today };
    el.innerHTML =
      '<div class="panel"><h2>Reports</h2><div class="toolbar">' +
      '<label style="margin:0">From <input type="date" id="rFrom" value="' + state.report.from + '"></label>' +
      '<label style="margin:0">To <input type="date" id="rTo" value="' + state.report.to + '"></label>' +
      '<button class="btn primary" id="rRun">Run report</button>' +
      '<button class="btn" id="rPrint">Print / PDF</button></div><div id="rBody">' + BZ.loading() + "</div></div>";
    var datasets = {};
    async function run() {
      state.report.from = document.getElementById("rFrom").value;
      state.report.to = document.getElementById("rTo").value;
      var from = state.report.from, to = state.report.to;
      var body = document.getElementById("rBody"); body.innerHTML = BZ.loading();
      var res = await Promise.all([
        BZ.query(["bookings"], function (q) { return q.limit(2000); }),
        BZ.query(["payments"], function (q) { return q.limit(2000); }),
        BZ.query(["expenses"], function (q) { return q.limit(2000); }),
        BZ.query(["invoices"], function (q) { return q.limit(2000); }),
        BZ.query(["customers"], function (q) { return q.limit(2000); }),
        BZ.query(["enquiries"], function (q) { return q.limit(2000); }),
        BZ.query(["assignments"], function (q) { return q.limit(2000); })
      ]);
      await loadAllRefs();
      function inRange(v) { var d = String(v || "").slice(0, 10); return d >= from && d <= to; }
      datasets = {
        bookings: (res[0].data || []).filter(function (b) { return inRange(b.created_at); }),
        payments: (res[1].data || []).filter(function (p) { return inRange(p.paid_at || p.created_at); }),
        expenses: (res[2].data || []).filter(function (e) { return inRange(e.spent_on || e.created_at); }),
        invoices: (res[3].data || []).filter(function (i) { return inRange(i.issue_date || i.created_at); }),
        customers: (res[4].data || []).filter(function (c) { return inRange(c.created_at); }),
        enquiries: (res[5].data || []).filter(function (e) { return inRange(e.created_at); }),
        assignments: (res[6].data || []).filter(function (a) { return inRange(a.assigned_at || a.created_at); })
      };
      var errors = res.slice(0, 5).filter(function (r) { return r.error; }).map(function (r) { return BZ.errText(r.error); });
      var enqError = res[5].error;
      var enqConverted = datasets.enquiries.filter(function (e) { return e.status === "converted"; }).length;
      var conversion = datasets.enquiries.length
        ? Math.round(enqConverted / datasets.enquiries.length * 100) : 0;
      var outstandingRows = (res[3].data || []).filter(function (i) {
        return ["issued", "partially_paid", "overdue"].indexOf(i.status) >= 0;
      });
      var outstandingTotal = outstandingRows.reduce(function (a, i) {
        return a + Number(i.balance_due_aed || 0);
      }, 0);
      var byService = {};
      datasets.invoices.forEach(function (inv) {
        var b = state.refs.bookings && state.refs.bookings.map[inv.booking_id];
        var name = b ? bookingService(b) : "No booking linked";
        byService[name] = (byService[name] || 0) + Number(inv.total_aed || 0);
      });
      var byStaff = {};
      datasets.assignments.forEach(function (a) {
        var st = state.refs.staff && state.refs.staff.map[a.staff_id];
        var name = st ? refLabel("staff", st) : "Unknown";
        byStaff[name] = byStaff[name] || { assigned: 0, completed: 0 };
        byStaff[name].assigned++;
        if (a.status === "completed" || a.workflow_status === "work_completed") byStaff[name].completed++;
      });
      var revenue = datasets.payments.filter(function (p) { return p.status === "completed"; })
        .reduce(function (a, p) { return a + Number(p.amount_aed || 0); }, 0)
        - datasets.payments.filter(function (p) { return p.status === "refunded"; })
          .reduce(function (a, p) { return a + Number(p.amount_aed || 0); }, 0);
      var expenseTotal = datasets.expenses.reduce(function (a, e) { return a + Number(e.amount_aed || 0); }, 0);
      var completed = datasets.bookings.filter(function (b) { return b.status === "completed"; }).length;
      var cancelled = datasets.bookings.filter(function (b) { return b.status === "cancelled"; }).length;
      var byStatus = {};
      datasets.bookings.forEach(function (b) { byStatus[b.status || "unknown"] = (byStatus[b.status || "unknown"] || 0) + 1; });
      var byCategory = {};
      datasets.expenses.forEach(function (e) { byCategory[e.category || "other"] = (byCategory[e.category || "other"] || 0) + Number(e.amount_aed || 0); });

      body.innerHTML =
        (errors.length ? '<div class="notice warn">Some queries failed: ' + errors.map(esc).join("; ") + "</div>" : "") +
        '<div class="cards">' +
        '<div class="stat goldtop"><div class="label">Revenue</div><div class="value">' + esc(BZ.money(revenue)) + '</div><div class="sub">Payments minus refunds</div></div>' +
        '<div class="stat"><div class="label">Expenses</div><div class="value">' + esc(BZ.money(expenseTotal)) + '</div><div class="sub">' + datasets.expenses.length + " records</div></div>" +
        '<div class="stat"><div class="label">Net</div><div class="value">' + esc(BZ.money(revenue - expenseTotal)) + '</div><div class="sub">Revenue − expenses</div></div>' +
        '<div class="stat"><div class="label">Bookings</div><div class="value">' + datasets.bookings.length + '</div><div class="sub">' +
        completed + " completed · " + cancelled + " cancelled</div></div>" +
        '<div class="stat"><div class="label">Invoices issued</div><div class="value">' + datasets.invoices.length + '</div><div class="sub">Total ' +
        esc(BZ.money(datasets.invoices.reduce(function (a, i) { return a + Number(i.total_aed || 0); }, 0))) + "</div></div>" +
        '<div class="stat"><div class="label">New customers</div><div class="value">' + datasets.customers.length + '</div><div class="sub">In this period</div></div>' +
        '<div class="stat"><div class="label">Enquiries</div><div class="value">' +
        (enqError ? "—" : datasets.enquiries.length) + '</div><div class="sub">' +
        (enqError ? "Migration pending" : enqConverted + " converted · " + conversion + "% conversion") + "</div></div>" +
        '<div class="stat goldtop"><div class="label">Outstanding invoices</div><div class="value">' +
        esc(BZ.money(outstandingTotal)) + '</div><div class="sub">' + outstandingRows.length +
        " unpaid (all time) · invoiced ≠ collected</div></div>" +
        "</div>" +
        '<div class="grid2"><div class="panel"><h3>Bookings by status</h3>' +
        (Object.keys(byStatus).length ? '<div class="tablewrap"><table><tbody>' + Object.keys(byStatus).map(function (s) {
          return "<tr><td>" + BZ.badge(s) + "</td><td>" + byStatus[s] + "</td></tr>"; }).join("") + "</tbody></table></div>"
          : BZ.emptyState("No bookings in period")) + "</div>" +
        '<div class="panel"><h3>Expenses by category</h3>' +
        (Object.keys(byCategory).length ? '<div class="tablewrap"><table><tbody>' + Object.keys(byCategory).map(function (c) {
          return "<tr><td>" + esc(BZ.titleCase(c)) + "</td><td>" + esc(BZ.money(byCategory[c])) + "</td></tr>"; }).join("") + "</tbody></table></div>"
          : BZ.emptyState("No expenses in period")) + "</div></div>" +
        '<div class="grid2"><div class="panel"><h3>Service-wise invoiced amount</h3>' +
        (Object.keys(byService).length ? '<div class="tablewrap"><table><tbody>' + Object.keys(byService).map(function (k) {
          return "<tr><td>" + esc(k) + "</td><td>" + esc(BZ.money(byService[k])) + "</td></tr>"; }).join("") + "</tbody></table></div>"
          : BZ.emptyState("No invoices in period")) + "</div>" +
        '<div class="panel"><h3>Staff performance</h3>' +
        (Object.keys(byStaff).length ? '<div class="tablewrap"><table><thead><tr><th>Technician</th><th>Assigned</th><th>Completed</th></tr></thead><tbody>' +
          Object.keys(byStaff).map(function (k) {
            return "<tr><td>" + esc(k) + "</td><td>" + byStaff[k].assigned + "</td><td>" + byStaff[k].completed + "</td></tr>";
          }).join("") + "</tbody></table></div>"
          : BZ.emptyState("No assignments in period")) + "</div></div>" +
        "<h3>Export</h3><div class=\"toolbar\">" +
        Object.keys(datasets).map(function (k) {
          return '<button class="btn" data-csv="' + k + '">CSV · ' + BZ.titleCase(k) + " (" + datasets[k].length + ")</button>" +
            '<button class="btn" data-xls="' + k + '">Excel · ' + BZ.titleCase(k) + "</button>";
        }).join("") + "</div>" +
        '<p class="small muted">Excel files download as .xls spreadsheets. Revenue above is collected payments; ' +
        "invoiced and outstanding amounts are shown separately.</p>";
      body.querySelectorAll("[data-csv]").forEach(function (b) {
        b.onclick = function () {
          BZ.downloadCSV(b.dataset.csv + "-" + from + "-to-" + to + ".csv", datasets[b.dataset.csv]);
        };
      });
      body.querySelectorAll("[data-xls]").forEach(function (b) {
        b.onclick = function () {
          BZ.downloadExcel(b.dataset.xls + "-" + from + "-to-" + to + ".xls",
            BZ.titleCase(b.dataset.xls) + " " + from + " to " + to, datasets[b.dataset.xls]);
        };
      });
      state.report.summary = { from: from, to: to, revenue: revenue, expenses: expenseTotal, byStatus: byStatus, byCategory: byCategory, counts: {
        bookings: datasets.bookings.length, completed: completed, cancelled: cancelled,
        invoices: datasets.invoices.length, customers: datasets.customers.length } };
    }
    document.getElementById("rRun").onclick = run;
    document.getElementById("rPrint").onclick = function () {
      var s = state.report.summary;
      if (!s) { BZ.toast("Run the report first.", "warn"); return; }
      BZ.printHTML('<div class="goldline"><h1>' + esc(BZ.config.businessName) + " — Report</h1>" +
        "<div>" + esc(BZ.fmtDate(s.from)) + " to " + esc(BZ.fmtDate(s.to)) + "</div></div>" +
        "<table><tbody>" +
        "<tr><td>Revenue</td><td>" + esc(BZ.money(s.revenue)) + "</td></tr>" +
        "<tr><td>Expenses</td><td>" + esc(BZ.money(s.expenses)) + "</td></tr>" +
        "<tr><td><strong>Net</strong></td><td><strong>" + esc(BZ.money(s.revenue - s.expenses)) + "</strong></td></tr>" +
        "<tr><td>Bookings</td><td>" + s.counts.bookings + " (" + s.counts.completed + " completed, " + s.counts.cancelled + " cancelled)</td></tr>" +
        "<tr><td>Invoices issued</td><td>" + s.counts.invoices + "</td></tr>" +
        "<tr><td>New customers</td><td>" + s.counts.customers + "</td></tr></tbody></table>" +
        "<h3>Bookings by status</h3><table><tbody>" + Object.keys(s.byStatus).map(function (k) {
          return "<tr><td>" + esc(BZ.titleCase(k)) + "</td><td>" + s.byStatus[k] + "</td></tr>"; }).join("") + "</tbody></table>" +
        "<h3>Expenses by category</h3><table><tbody>" + Object.keys(s.byCategory).map(function (k) {
          return "<tr><td>" + esc(BZ.titleCase(k)) + "</td><td>" + esc(BZ.money(s.byCategory[k])) + "</td></tr>"; }).join("") + "</tbody></table>");
    };
    run();
  }

  /* ---------- boot ---------- */
  BZ.boot(root, "Admin", ["admin", "manager", "accountant"], function (user, profile) {
    state.user = user; state.profile = profile;
    renderShell();
    go("overview");
  });
})();

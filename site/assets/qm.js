/* المنطق المشترك لنظام «قيمي» (رعاية المتعلمين). الهوية من core.css وchrome.js (هوية النواة الرقمية).
   كل عملية كتابة تتم عبر دوال qm_* في قاعدة النواة وتتحقق من الدور على الخادم؛ الواجهة هنا للعرض فقط. */
const sb = supabase.createClient(APP_CONFIG.supabaseUrl, APP_CONFIG.supabaseKey);
async function doLogout(to) {
  try { await Promise.race([sb.auth.signOut({ scope: "local" }), new Promise((r) => setTimeout(r, 2500))]); } catch (_) {}
  try { Object.keys(localStorage).filter((k) => /^sb-.*-auth-token/.test(k)).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); } catch (_) {}
  location.replace(to || "index.html");
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const TZ = "Asia/Riyadh";
const todayISO = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const fmtDay = (iso) => (iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—");
const fmtHijri = (iso) => (iso ? new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("ar-SA-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");
const fmtT = (d) => (d ? new Date(d).toLocaleString("ar-SA-u-ca-gregory-nu-latn", { dateStyle: "medium", timeStyle: "short", timeZone: TZ }) : "—");
const fmtShort = (d) => (d ? new Date(d).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "short", timeZone: TZ }) : "");
const ago = (d) => { const m = Math.max(0, Math.round((Date.now() - new Date(d)) / 60000)); return m < 1 ? "الآن" : m < 60 ? `قبل ${m} دقيقة` : m < 1440 ? `قبل ${Math.round(m / 60)} ساعة` : `قبل ${Math.round(m / 1440)} يوماً`; };

const ERR = {
  not_staff: "حسابك غير مرتبط بسجل منسوب فعّال في النواة الرقمية.",
  forbidden: "لا تملك صلاحية تنفيذ هذه العملية.",
  not_found: "السجل غير موجود.",
  not_allowed: "هذا الإجراء غير متاح في الحالة الحالية للواقعة.",
  note_required: "هذا الحقل مطلوب.",
  type_invalid: "الاختيار غير متاح. حدّث الصفحة وأعد المحاولة.",
  points_invalid: "عدد النقاط غير صحيح أو يتجاوز الحد الأقصى المسموح.",
  student_not_enrolled: "هذا المتعلم غير مقيّد في العام الدراسي الحالي.",
  student_not_assigned: "هذا المتعلم ليس في فصولك المُسندة إليك في «إسناد التدريس» بالنواة الرقمية.",
  duplicate: "سُجّلت عملية مطابقة قبل قليل. إن كانت مقصودة فانتظر قليلاً.",
  student_required: "أضف متعلماً واحداً على الأقل.",
  date_future: "لا يمكن تسجيل واقعة بتاريخ مستقبلي.",
  already_void: "سبق إلغاء هذا التعزيز.",
  too_many: "العدد كبير. امنح 60 متعلماً كحد أقصى في المرة الواحدة.",
  month_dup: "نال المتعلم هذا الوسام هذا الشهر. يمكن منحه له مجدداً الشهر القادم.",
  health_dup: "هذه الحالة مسجّلة فعّالة لهذا المتعلم. عدّلها بدل إضافتها من جديد.",
  attachments_limit: "الحد الأقصى 5 مرفقات للحالة الواحدة.",
  report_date_required: "اكتب تاريخ التقرير لكل سطر فيه مرفق.",
  report_date_future: "تاريخ التقرير لا يكون في المستقبل.",
  cs_individual_one: "الجلسة الفردية لطالب واحد فقط.",
  cs_group_min: "الجلسة الجماعية تتطلب طالبين على الأقل.",
  follow_past: "موعد المتابعة لا يكون في الماضي.",
  text_too_long: "النص أطول من الحد المسموح.",
  subject_mismatch: "هذا الوسام خاص بمعلمي مادته. اختر من أوسمة تخصصك أو الأوسمة العامة.",
};
const mapErr = (e) => { const m = e?.message || String(e); return ERR[m] || (/permission denied|row-level security/i.test(m) ? ERR.forbidden : m); };
async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(mapErr(error));
  return data;
}

// شريط تنبيه أصفر يظهر أعلى الصفحة: سبب عدم المنح لكل متعلم
const skipWhy = (w, k) => ({ student_not_assigned: "ليس في فصولك المُسندة", month_dup: "نال هذا الوسام هذا الشهر، ويمكن منحه له مجدداً الشهر القادم", duplicate: k === "badge" ? "يحمل هذا الوسام من قبل" : "مُنح السبب نفسه قبل قليل", student_not_enrolled: "غير مقيّد في العام الدراسي الحالي" }[w] || ERR[w] || w);
function notice(title, rows, tone) {
  let box = document.querySelector(".qm-notices");
  if (!box) { box = document.createElement("div"); box.className = "qm-notices"; document.body.appendChild(box); }
  box.querySelectorAll(".qm-notice").forEach((x) => { if (Date.now() - +x.dataset.t > 1500) x.remove(); });
  const d = document.createElement("div"); d.className = "qm-notice" + (tone === "ok" ? " ok" : ""); d.setAttribute("role", tone === "ok" ? "status" : "alert"); d.dataset.t = Date.now();
  const L = (rows || []).slice(0, 8), more = (rows || []).length - L.length;
  d.innerHTML = `<div class="qn-in">${ico(tone === "ok" ? "check" : "bell")}<div class="qn-t"><b>${esc(title)}</b>${L.length ? `<ul>${L.map(([n, w]) => `<li>${n ? `<b>${esc(n)}</b>: ` : ""}${esc(w)}</li>`).join("")}${more > 0 ? `<li>و${more} آخرون</li>` : ""}</ul>` : ""}</div><button type="button" aria-label="إغلاق التنبيه">${ico("x")}</button></div>`;
  const close = () => { d.classList.add("out"); setTimeout(() => d.remove(), 300); };
  d.querySelector("button").onclick = close; box.appendChild(d);
  let tm = setTimeout(close, 9000); d.onmouseenter = () => clearTimeout(tm); d.onmouseleave = () => (tm = setTimeout(close, 4000));
}
function toast(msg, bad) { const d = document.createElement("div"); d.className = "toast" + (bad ? " bad" : ""); d.textContent = msg; document.body.appendChild(d); setTimeout(() => d.remove(), 3800); }
const MX_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
// زر إغلاق (×) في أعلى كل نافذة منبثقة، مع بقاء أزرار الإغلاق السفلية؛ يُعاد إدراجه إذا أُعيد رسم محتوى النافذة
function modalX(md, close) { const sync = () => { const cur = md.querySelector(":scope>.mx"), f = [...md.children].find((c) => !c.classList.contains("mx")), has = f && (f.hasAttribute("data-x") || f.querySelector("[data-x]")); if (has) { if (cur) cur.remove(); return; } if (cur) return; const b = document.createElement("button"); b.type = "button"; b.className = "mx"; b.setAttribute("aria-label", "إغلاق"); b.innerHTML = MX_SVG; b.onclick = close; md.prepend(b); }; sync(); new MutationObserver(sync).observe(md, { childList: true }); }
function modal(html, wide) {
  const ov = document.createElement("div"); ov.className = "ov"; ov.innerHTML = `<div class="md" role="dialog" aria-modal="true" ${wide === "full" ? 'style="max-width:min(1200px,96vw)"' : wide ? 'style="max-width:860px"' : ""}>${html}</div>`;
  const close = () => ov.remove(); ov.addEventListener("mousedown", (e) => { if (e.target === ov) close(); });
  document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
  modalX(ov.firstChild, close);
  document.body.appendChild(ov); return { el: ov.firstChild, close };
}
const empty = (icon, t, s) => `<div class="card empty"><div class="big">${ico(icon)}</div><b>${esc(t)}</b>${s ? `<p class="sub">${esc(s)}</p>` : ""}</div>`;
const tbadge = (name, tone) => `<span class="badge ${tone === "mute" ? "" : tone || ""}">${esc(name)}</span>`;
Object.assign(ICONS, {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/><path d="M5 21h14"/>',
  medal: '<circle cx="12" cy="15" r="5.5"/><path d="M8.5 10.5L5 3h5l2 4 2-4h5l-3.500 7.500"/><path d="M12 13l.9 1.800 2 .3-1.450 1.400.35 2L12 17.550l-1.800.950.35-2L9.100 15.100l2-.3z"/>',
  flag: '<path d="M5 21V4M5 4h12l-2.500 4 2.500 4H5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.500"/><circle cx="9" cy="10" r="1.800"/><path d="M4 18l5.500-5 4 3.500 2.500-2 4 3.500"/>',
});
// ===== عناصر مشتركة للوحة الشرف: الأسماء والأوسمة =====
const initials = (n) => (n || "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join(" ");
const shortName = (n) => { const p = (n || "").trim().split(/\s+/).filter((w) => w !== "بن"); return p.length > 2 ? p[0] + " " + p[p.length - 1] : p.join(" "); };
const klass = (x) => esc(x.grade || "") + (x.section ? "، " + esc(x.section) : "");
const badgeUrl = (path) => (path ? APP_CONFIG.supabaseUrl + "/storage/v1/object/public/qm-badges/" + path.split("/").map(encodeURIComponent).join("/") : "");
const KIND = { educational: "تعليمي", administrative: "إداري", general: "عام" };
const DOMAIN = { academic: "جانب أكاديمي", behavior: "جانب سلوكي", participation: "المشاركة", leadership: "القيادة والمبادرة", general: "عام" };
const medal = (b, cls) => `<span class="mdl ${cls || ""}" data-k="${esc(b.kind || "general")}">${b.image ? `<img src="${esc(badgeUrl(b.image))}" alt="" loading="lazy">` : ico(b.icon in ICONS ? b.icon : "trophy")}</span>`;
// ===== تصنيف الأوسمة في نافذة المنح: أوسمة تخصص المعلم أولاً، ثم بقية المواد، ثم الأوسمة العامة بمجالاتها =====
const SUBJECTS = { "رياضيات": "الرياضيات", "لغة عربية": "لغتي الخالدة", "لغة إنجليزية": "اللغة الإنجليزية", "علوم": "العلوم", "تربية إسلامية": "الدراسات الإسلامية", "دراسات إسلامية": "الدراسات الإسلامية", "دراسات اجتماعية": "الدراسات الاجتماعية", "اجتماعيات": "الدراسات الاجتماعية", "حاسب آلي": "المهارات الرقمية", "حاسب": "المهارات الرقمية" };
const BADGE_AREAS = [
  ["discipline", "أوسمة الانضباط والسلوك", ["الانضباط", "السلوك"], "check"],
  ["lead", "أوسمة القيادة والمشاركة", ["القيادة", "المبادرة", "التطوع", "التعاون", "التواصل"], "users"],
  ["skills", "أوسمة المهارات والتفكير", ["الإبداع", "البحث", "التفكير", "التحليل", "المهارات العددية", "القراءة", "التعلم الإلكتروني", "التحول الرقمي"], "gem"],
];
function badgeGroups(B, specialty, all) {
  const sp = (specialty || "").trim(), mySub = SUBJECTS[sp] || Object.entries(SUBJECTS).find(([k]) => sp && sp.includes(k))?.[1] || "";
  const byName = (a, b) => a.name_ar.localeCompare(b.name_ar, "ar"), out = [];
  const edu = B.filter((b) => b.kind === "educational"), mine = edu.filter((b) => mySub && b.category === mySub).sort(byName);
  if (mine.length) out.push({ title: "أوسمة تخصصك: " + mySub, items: mine, open: true, mine: true, icon: "star" });
  // أوسمة المواد الأخرى لا تظهر إلا لمدير النظام
  const other = all ? edu.filter((b) => !mine.includes(b)) : [], subs = {};
  other.forEach((b) => (subs[b.category || "مواد أخرى"] ||= []).push(b));
  if (other.length) out.push({ title: mine.length ? "أوسمة المواد الأخرى" : "الأوسمة التعليمية", items: other, icon: "cap", subs: Object.keys(subs).sort((a, b) => a.localeCompare(b, "ar")).map((k) => [k, subs[k].sort(byName)]) });
  const gen = B.filter((b) => b.kind !== "educational" && b.kind !== "administrative"), used = new Set();
  BADGE_AREAS.forEach(([, t, cats, icon]) => { const L = gen.filter((b) => cats.includes(b.category)).sort(byName); L.forEach((b) => used.add(b)); if (L.length) out.push({ title: t, items: L, icon }); });
  const rest = gen.filter((b) => !used.has(b)).sort(byName); if (rest.length) out.push({ title: "أوسمة عامة", items: rest, icon: "trophy" });
  const adm = B.filter((b) => b.kind === "administrative").sort(byName); if (adm.length) out.push({ title: "أوسمة إدارية", items: adm, icon: "building" });
  return out;
}
const pts = (n) => `<span class="pts ${n < 0 ? "neg" : ""}"><bdi>${n > 0 ? "+" : ""}${n}</bdi></span>`;

// ===== اختيار المتعلم: بحث سريع في طلاب النواة (لا نسخ لبياناتهم) =====
// المنح للمسندين فقط: فصول المستخدم من «إسناد التدريس»، إلا من يمنح لكل الفصول
const canSection = (id) => { const c = window.__qm; return !c || c.allSections || c.mySections.has(id); };
const noSectionsMsg = () => empty("users", "لا فصول مُسندة إليك", "يُسند مدير النواة أو من يملك تعديل سجل المدرسة فصولك وموادك من «إسناد التدريس» في النواة الرقمية، فتظهر هنا.");
function studentPicker(root, onPick, opts = {}) {
  root.classList.add("pick");
  root.innerHTML = `<input type="search" placeholder="${esc(opts.placeholder || "ابحث باسم المتعلم أو رقمه")}" autocomplete="off" aria-label="بحث عن متعلم"><div class="res" hidden></div>`;
  const inp = $("input", root), res = $(".res", root); let t = 0, seq = 0;
  const run = async () => {
    const q = inp.value.trim(), my = ++seq;
    if (q.length < 2) { res.hidden = true; return; }
    try {
      let rows = await rpc("qm_students_search", { p_q: q, p_limit: opts.filter ? 60 : 12 });
      if (opts.filter) rows = rows.filter(opts.filter).slice(0, 12);
      if (my !== seq) return;
      res.innerHTML = rows.length ? rows.map((s, i) => `<button type="button" data-i="${i}"><span>${esc(s.name)}</span><small>${esc(s.grade || "")} ${s.section ? "· " + esc(s.section) : ""}</small></button>`).join("") : '<p class="sub" style="margin:12px">لا نتائج.</p>';
      res.hidden = false;
      $$("button", res).forEach((b) => (b.onclick = () => { res.hidden = true; inp.value = ""; onPick(rows[+b.dataset.i]); }));
    } catch (e) { res.innerHTML = `<p class="err" style="margin:12px">${esc(mapErr(e))}</p>`; res.hidden = false; }
  };
  inp.addEventListener("input", () => { clearTimeout(t); t = setTimeout(run, 250); });
  document.addEventListener("click", (e) => { if (!root.contains(e.target)) res.hidden = true; });
}
const chosenHTML = (s) => `<div class="chosen"><div><b>${esc(s.name)}</b><small>${esc(s.grade || "")}${s.section ? " · " + esc(s.section) : ""}${s.no ? " · " + esc(s.no) : ""}</small></div><button type="button" class="btn sm sec" data-clear>تغيير</button></div>`;

// ===== المرفقات: تخزين خاص، المسار يبدأ بمعرّف المستخدم =====
async function uploadFile(file, uid) {
  if (!file) return null;
  if (file.size > 5 * 1024 * 1024) throw new Error("حجم الملف يتجاوز 5 ميجابايت.");
  if (!/^(image\/(png|jpe?g|webp)|application\/pdf)$/.test(file.type)) throw new Error("الأنواع المسموحة: صورة أو PDF.");
  const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${(file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "")}`;
  const { error } = await sb.storage.from("qm-attachments").upload(path, file, { contentType: file.type });
  if (error) throw new Error("تعذر رفع المرفق.");
  return path;
}
async function openAttachment(path) {
  const { data, error } = await sb.storage.from("qm-attachments").createSignedUrl(path, 120);
  if (error || !data) { toast("لا تملك صلاحية فتح المرفق.", true); return; }
  window.open(data.signedUrl, "_blank", "noopener");
}

// ===== بطاقة المتعلم =====
async function openStudentCard(id) {
  const md = modal('<p class="sub">جارٍ التحميل…</p>', true);
  try {
    const c = await rpc("qm_student_card", { p_student: id }), L = await rpc("qm_ledger_list", { p_student: id, p_limit: 30 });
    md.el.innerHTML = `<div class="row2"><div><h3 style="margin:0">${esc(c.name)}</h3><p class="sub">${esc(c.grade || "")}${c.section ? " · " + esc(c.section) : ""}${c.no ? " · رقم " + esc(c.no) : ""}</p></div><button class="btn sm sec" data-x>إغلاق</button></div>
    <div class="grid"><div class="kpi k0"><div class="ic">${ico("star")}</div><div><b>${c.balance}</b><span>رصيد النقاط</span></div></div>
      <div class="kpi k1"><div class="ic">${ico("check")}</div><div><b>${c.reinforcements}</b><span>تعزيزاً</span></div></div>
      <div class="kpi k3"><div class="ic">${ico("trophy")}</div><div><b>${c.badges.length}</b><span>وساماً</span></div></div></div>
    <h4 class="sec">الأوسمة</h4><div>${c.badges.length ? c.badges.map((b) => `<span class="bdg-i">${ico(b.icon in ICONS ? b.icon : "trophy")}${esc(b.name)}</span>`).join("") : '<p class="sub">لا أوسمة بعد.</p>'}</div>
    <h4 class="sec">آخر التعزيزات</h4>${c.recent_reinforcements.length ? c.recent_reinforcements.map((r) => `<div class="item"><div class="row2"><b>${esc(r.type)}</b><span>${r.points ? pts(r.points) : ""} <small>${esc(fmtShort(r.created_at))}</small></span></div>${r.description ? `<p class="sub">${esc(r.description)}</p>` : ""}</div>`).join("") : '<p class="sub">لا تعزيزات.</p>'}
    ${c.positive.length ? `<h4 class="sec">مواقف إيجابية</h4>${c.positive.map((p) => `<div class="item"><b>${esc(p.category)}</b> <small>${esc(fmtShort(p.created_at))}</small><p class="sub">${esc(p.description)}</p></div>`).join("")}` : ""}
    <h4 class="sec">حركة النقاط</h4>${L.rows.length ? `<table class="tbl"><tbody>${L.rows.map((r) => `<tr><td>${pts(r.points)}</td><td>${esc(r.reason || "")}${r.kind === "reversal" ? " (إلغاء)" : r.kind === "correction" ? " (تصحيح)" : ""}</td><td><small>${esc(r.by)} · ${esc(fmtShort(r.created_at))}</small></td></tr>`).join("")}</tbody></table>` : '<p class="sub">لا حركات.</p>'}
    ${c.sensitive ? `<h4 class="sec">الوقائع السلوكية</h4>${c.incidents.length ? c.incidents.map((i) => `<div class="item"><b>واقعة ${i.no}</b> · ${esc(i.category)} ${tbadge(i.status_name, i.tone)} <small>${esc(fmtDay(i.occurred_on))}</small></div>`).join("") : '<p class="sub">لا وقائع.</p>'}` : ""}
    ${(window.__qm?.isAdmin || window.__qm?.isAgent || window.__qm?.isCounselor) ? `<div class="acts mt"><a class="btn sm sec" href="learner.html?id=${id}">${ico("user")}ملف المتعلم</a>${window.__qm.canReinforce ? `<button class="btn sm" data-badge>${ico("trophy")}منح وسام</button>` : ""}</div>` : ""}
    <p class="sub">بطاقة داخلية لمنسوبي المدرسة المخولين، وليست ملفاً إدارياً شاملاً.</p>`;
    $("[data-x]", md.el).onclick = md.close;
    const bb = $("[data-badge]", md.el); if (bb) bb.onclick = () => awardBadge(id, () => { md.close(); openStudentCard(id); });
  } catch (e) { md.el.innerHTML = `<p class="err">${esc(mapErr(e))}</p><button class="btn sec" data-x>إغلاق</button>`; $("[data-x]", md.el).onclick = md.close; }
}

// ===== تفاصيل واقعة وإجراءاتها (مشتركة بين المعلم والوكيل والموجه) =====
const EV = { reported: "رصد الواقعة", status_change: "تحديث الحالة", review_note: "ملاحظة مراجعة", info_requested: "طلب استكمال", info_provided: "استكمال المعلومات", action: "إجراء موثق", referred: "إحالة للموجه الطلابي", counselor_note: "ملاحظة إرشادية (سرية)", closed: "إغلاق", dismissed: "حفظ دون إجراء" };
function incidentActions(d) {
  const a = [], st = d.status;
  if (d.can.agent) {
    if (st === "observed") a.push(["start_review", "بدء المراجعة", false, "check"]);
    if (["observed", "with_agent", "agent_processing"].includes(st)) a.push(["request_info", "طلب استكمال من المعلم", true, "help"]);
    if (["with_agent", "agent_processing", "needs_info"].includes(st)) a.push(["review_note", "ملاحظة مراجعة", true, "list"]);
    if (["with_agent", "agent_processing"].includes(st)) { a.push(["document_action", "توثيق إجراء", true, "check"], ["refer_counselor", "إحالة للموجه الطلابي", true, "users"], ["close", "إغلاق الواقعة", true, "check"]); }
    if (["observed", "with_agent", "agent_processing"].includes(st)) a.push(["dismiss", "حفظ دون إجراء", true, "x"]);
  }
  if (d.can.counselor) {
    if (st === "referred_counselor") a.push(["start_counseling", "بدء المتابعة الإرشادية", false, "check"]);
    if (["referred_counselor", "counseling_follow"].includes(st)) { a.push(["counselor_note", "ملاحظة إرشادية سرية", true, "list"], ["close", "إغلاق بعد المتابعة", true, "check"]); }
  }
  if (d.mine && st === "needs_info") a.push(["provide_info", "استكمال المعلومات المطلوبة", true, "check"]);
  const seen = new Set(); return a.filter((x) => (seen.has(x[0] + x[1]) ? false : seen.add(x[0] + x[1])));
}
async function openIncident(id, onDone) {
  const md = modal('<p class="sub">جارٍ التحميل…</p>', "full");
  const paint = async () => {
    try {
      const d = await rpc("qm_incident_get", { p_id: id }), acts = incidentActions(d);
      const kv = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : "";
      md.el.innerHTML = `<div class="row2"><div><h3 style="margin:0">واقعة رقم ${d.no} ${tbadge(d.status_name, d.tone)}</h3><p class="sub">رُصدت ${esc(fmtT(d.created_at))} · آخر تحديث ${esc(ago(d.updated_at))}</p></div><button class="btn sm sec" data-x>إغلاق</button></div>
      <div class="ir-v">
        <section class="ir-sec"><header>${ico("user")}<div><h3>المتعلم</h3></div><button class="btn sm sec" data-card="${d.student_id}">بطاقة المتعلم</button></header>
          <dl class="ir-kv">${kv("الاسم", `<b>${esc(d.student)}</b>`)}${kv("الصف", esc(d.grade || ""))}${kv("الفصل", esc(d.section || ""))}${kv("سجّلها", esc(d.reporter))}</dl></section>
        <section class="ir-sec"><header>${ico("clock")}<div><h3>التوقيت والمكان</h3></div></header>
          <dl class="ir-kv">${kv("التاريخ", esc(fmtDay(d.occurred_on)))}${kv("الوقت", d.occurred_time ? esc(String(d.occurred_time).slice(0, 5)) : "")}${kv("موقع الحدوث", esc(d.location || ""))}</dl></section>
        <section class="ir-sec ir-w"><header>${ico("list")}<div><h3>تفاصيل الواقعة</h3></div></header>
          <dl class="ir-kv">${kv("تصنيف السلوك", esc(d.category))}${kv("الأطراف ذات العلاقة", esc(d.parties || ""))}</dl>
          <div class="ir-t"><small>الوصف</small><p>${esc(d.description)}</p></div>
          ${d.teacher_notes ? `<div class="ir-t"><small>ملاحظات المعلم</small><p>${esc(d.teacher_notes)}</p></div>` : ""}
          ${d.attachments.length ? `<div class="acts">${d.attachments.map((p, i) => `<button class="btn sm sec" data-att="${esc(p)}">مرفق ${i + 1}</button>`).join("")}</div>` : ""}
          <p class="sub" style="margin:10px 0 0">هذه الواقعة مرصودة وليست مخالفة معتمدة، ولا تُخصم بها نقاط.</p></section>
      </div>
      <h4 class="sec">السجل الزمني</h4><ul class="tl">${d.events.map((e) => `<li class="${e.visibility === "counselor" ? "priv" : ""}"><div class="w"><b>${esc(EV[e.kind] || e.kind)}${e.visibility === "counselor" ? " (سري)" : e.visibility === "internal" ? " (داخلي)" : ""}</b><span>${esc(e.by)} · ${esc(fmtT(e.created_at))}</span></div>${e.note ? `<p>${esc(e.note)}</p>` : ""}</li>`).join("")}</ul>
      ${acts.length ? `<h4 class="sec">الإجراءات المتاحة</h4><div class="acts">${acts.map(([k, l, , ic]) => `<button class="btn sm ${k === "dismiss" ? "sec" : ""}" data-act="${k}">${ico(ic)}${esc(l)}</button>`).join("")}</div>` : ""}`;
      $("[data-x]", md.el).onclick = () => { md.close(); onDone && onDone(); };
      $("[data-card]", md.el).onclick = (e) => openStudentCard(e.currentTarget.dataset.card);
      $$("[data-att]", md.el).forEach((b) => (b.onclick = () => openAttachment(b.dataset.att)));
      $$("[data-act]", md.el).forEach((b) => (b.onclick = async () => {
        const [k, l, needNote] = acts.find((x) => x[0] === b.dataset.act); let note = "";
        if (needNote) { note = await askNote(l, "الملاحظة أو السبب", true); if (note === null) return; }
        b.disabled = true;
        try { await rpc("qm_incident_act", { p_id: id, p_action: k, p_note: note || null }); toast("تم تنفيذ الإجراء"); await paint(); onDone && onDone(true); }
        catch (e) { toast(mapErr(e), true); b.disabled = false; }
      }));
    } catch (e) { md.el.innerHTML = `<p class="err">${esc(mapErr(e))}</p><button class="btn sec" data-x>إغلاق</button>`; $("[data-x]", md.el).onclick = md.close; }
  };
  await paint();
}
function askNote(title, label, required) {
  return new Promise((res) => {
    const md = modal(`<h3>${esc(title)}</h3><label>${esc(label)}</label><textarea id="nt" maxlength="1000"></textarea><p class="err" id="ne"></p><div class="acts mt"><button class="btn" id="ok">تأكيد</button><button class="btn sec" id="no">رجوع</button></div>`);
    $("#no", md.el).onclick = () => { md.close(); res(null); };
    $("#ok", md.el).onclick = () => { const v = $("#nt", md.el).value.trim(); if (required && !v) { $("#ne", md.el).textContent = "هذا الحقل مطلوب."; return; } md.close(); res(v); };
    $("#nt", md.el).focus();
  });
}
function incidentCard(i) {
  return `<div class="item inc t-${i.tone}" data-inc="${i.id}" tabindex="0" role="button"><div class="row2"><div><b>واقعة ${i.no} · ${esc(i.student)}</b> ${tbadge(i.status_name, i.tone)}${i.needs_my_action ? ' <span class="badge warn">مطلوب منك إجراء</span>' : ""}<br><small>${esc(i.grade || "")}${i.section ? " · " + esc(i.section) : ""} · ${esc(i.category)} · ${esc(fmtDay(i.occurred_on))}</small></div><small>${esc(ago(i.updated_at))}</small></div>${i.mine ? "" : `<small>سجّلها: ${esc(i.reporter)}</small>`}</div>`;
}
function bindIncidents(root, reload) {
  const go = (el) => openIncident(el.dataset.inc, (changed) => changed !== false && reload && reload());
  root.addEventListener("click", (e) => { const el = e.target.closest("[data-inc]"); if (el) go(el); });
  root.addEventListener("keydown", (e) => { if (e.key === "Enter") { const el = e.target.closest("[data-inc]"); if (el) go(el); } });
}

// ===== الهيكل: ترويسة لوحة التحكم بنمط أنظمة النواة، والقائمة بحسب الدور =====
// r: all | agent | counselor | admin
// أسماء مختصرة في الشريط الداكن ليظهر كل التبويبات، والاسم الكامل في الشريط الأبيض
const NAV_SHORT = { "positive.html": "الإيجابي", "negative.html": "السلبي", "students.html": "المتعلمون", "agent.html": "الوقائع", "counselor.html": "الحالات", "sessions.html": "الإرشاد", "health.html": "الصحية", "teach.html": "مهامي", "admin.html": "الإدارة" };
const NAV = [
  ["dashboard.html", "مكتبي الإلكتروني", "grid", "مهامك ومتابعاتك وما يدور في المنصة الآن", "all"],
  ["positive.html", "السلوك الإيجابي", "medal", "منح النقاط والأوسمة وسجل التعزيز والأرصدة والإنجازات", "pos"],
  ["negative.html", "السلوك السلبي", "flag", "تسجيل الوقائع السلوكية ومتابعة ما رفعتَه", "neg"],
  ["students.html", "دليل المتعلمين", "users", "كل المتعلمين بالفرز حسب المرحلة والصف والفصل، والدخول المباشر إلى ملف المتعلم", "all"],
  ["agent.html", "الوقائع والمتابعة", "inbox", "الوقائع المحالة من المعلمين وحالات الدعم التربوي", "agent"],
  ["counselor.html", "الحالات والمتابعة", "help", "الحالات المحالة إلى الموجه الطلابي وحالات الدعم التربوي", "counselor"],
  ["sessions.html", "الجلسات الإرشادية", "users", "جلسات الإرشاد الفردية والجماعية، مع سجل المشاهدة", "cs"],
  ["health.html", "الحالات الصحية", "heart", "رصد الحالات الصحية للمتعلمين وبوابة الاطلاع عليها للعناية والمتابعة", "all"],
  ["teach.html", "مهامي معلّماً", "star", "منح النقاط وتسجيل السلوك ووقائعي وسجل التعزيز في صفحة واحدة", "teach"],
  ["reports.html", "التقارير", "list", "تقارير مجمّعة للفترة بلا أسماء، مع تصدير", "report"],   // للمنسق: تبويب في «الرئيسية»
  ["admin.html", "إدارة البوابة", "gear", "إعدادات البوابة بخطوات مرقّمة: الصلاحيات والتعزيز والأوسمة والمستويات والتصنيفات والإعدادات والإعلانات", "admin"],
];
// الصفحات المجمّعة: صفحة واحدة في القائمة تندرج تحتها صفحات فرعية (?tab=)
const HUBS = {
  "positive.html": [
    ["reinforce", "منح النقاط والأوسمة", "plus", "اختر الصف والفصل ثم امنح فردياً أو جماعياً، وتحتها سجل التعزيز"],
    ["achievements", "الإنجاز والمواهب", "star", "إنجازات المتعلمين ومواهبهم ومعرض التميز"],
  ],
  "negative.html": [
    ["behavior", "تسجيل السلوك", "plus", "واقعة سلوكية تُرفع إلى وكيل شؤون الطلاب", "behavior"],
    ["incidents", "وقائعي", "inbox", "الوقائع التي رفعتَها وحالتها"],
  ],
  // إدارة البوابة: إعدادات تُضبط مرة في بداية العام بخطوات مرقّمة، وتبقى متاحة للتعديل
  "admin.html": [
    ["perms", "1. الصلاحيات", "key", "صلاحيات المنسوبين في البوابة: التعزيز والسلوك والتقارير والأدوار"],
    ["types", "2. أنواع التعزيز", "list", "أنواع التعزيز ونقاطها المقترحة وطريقة استحقاقها"],
    ["badges", "3. الأوسمة", "medal", "الأوسمة وصورها ونقاطها وسبب استحقاقها"],
    ["levels", "4. المستويات", "chart", "مستويات الطلاب وحدودها من الرصيد التراكمي"],
    ["cats", "5. التصنيفات والحالات", "flag", "تصنيفات المواقف الإيجابية والوقائع السلبية، وأسماء حالات الواقعة وألوانها وترتيبها"],
    ["set", "6. الإعدادات العامة", "gear", "حد النقاط ومهلة منع التكرار"],
    ["ann", "7. الإعلانات", "bell", "إعلانات البوابة: المركزية لكل الأنظمة والخاصة بقيمي"],
  ],
};
// الرئيسية: نظرة عامة للجميع، والتقارير وسجل العمليات للمنسق
HUBS["dashboard.html"] = [["overview", "نظرة عامة", "grid", "مهامك ومتابعاتك وما يدور في المنصة الآن"], ["reports", "التقارير", "list", "تقارير مجمّعة للفترة بلا أسماء، مع تصدير", "coord"], ["audit", "سجل العمليات", "clock", "آخر العمليات المسجلة في النظام", "coord"]];
// الوكيل والموجه: الوقائع/الحالات والمتابعة والدعم في قسم واحد
HUBS["agent.html"] = [["box", "الوقائع الواردة", "inbox", "الوقائع المحالة من المعلمين"], ["support", "المتابعة والدعم", "help", "حالات الدعم التربوي وخطط المتابعة", "support"]];
HUBS["counselor.html"] = [["cases", "الحالات الإجرائية", "help", "الحالات المحالة إلى الموجه الطلابي", "counselor"], ["support", "المتابعة والدعم", "help", "حالات الدعم التربوي وخطط المتابعة", "support"]];
// الحالات الصحية: البوابة لكل منسوب، والرصد للموجه الطلابي (ومدير النواة)
HUBS["health.html"] = [["hportal", "بوابة الحالات الصحية", "heart", "اطلاع على الحالات الصحية بالبحث باسم المتعلم أو بالمرض، للعناية والمتابعة"], ["hrecord", "رصد الحالات الصحية", "plus", "حدّد المرحلة والفصل ثم سجّل الحالة الصحية لكل متعلم وأرفق التقرير", "health"]];
// الجلسات الإرشادية: صفحاتها الفرعية في الشريط الموحد
HUBS["sessions.html"] = [["cslist", "الجلسات", "users", "جلسات الإرشاد الفردية والجماعية"], ["csfollow", "متابعة الحالات", "refresh", "سلسلة جلسات كل طالب ومواعيد المتابعة"], ["cscases", "دراسات الحالة", "list", "دراسات الحالة السرية وخطط التدخل"], ["csviews", "سجل المشاهدة", "clock", "من شاهد أي جلسة ومتى"]];
// مهام الوكيل معلّماً: السلوك الإيجابي والسلبي في صفحة واحدة، حتى لا تختلط بتبويبات الوكيل
HUBS["teach.html"] = [...HUBS["positive.html"].map((t) => t[0] === "reinforce" ? ["reinforce", "منح النقاط والأوسمة", "plus", t[3], t[4]] : t),
  ...HUBS["negative.html"].map((t) => t[0] === "behavior" ? ["behavior", "تسجيل سلوك سلبي", "flag", t[3], t[4]] : t)];
// ترتيب الشريط للوكيل: عمله أولاً، ثم مهامه معلّماً
const AGENT_ORDER = ["dashboard.html", "agent.html", "support.html", "award.html", "students.html", "counselor.html", "sessions.html", "health.html", "teach.html", "reports.html", "perms.html", "admin.html"];
const HUB_FN = { "admin.html": "adminTab", "dashboard.html": "adminTab" };
function openHub(page) {
  const tabs = HUBS[page], qs = new URLSearchParams(location.search); let tab = qs.get("tab") || (page === "admin.html" ? qs.get("t") : null);
  // الأرصدة في «دليل المتعلمين»، والمتصدرون في الرئيسية: لا تبويب مستقل للأرصدة
  if ((page === "positive.html" || page === "teach.html") && tab === "balances") { location.replace("students.html"); return; }
  // تصحيح النقاط صار داخل ملف المتعلم
  if ((page === "positive.html" || page === "teach.html") && (tab === "note" || tab === "reinforcements")) { const u = new URLSearchParams(location.search); u.set("tab", "reinforce"); location.replace(page + "?" + u); return; }
  if ((page === "positive.html" || page === "teach.html") && tab === "points") { location.replace("learner.html"); return; }
  if (page === "admin.html" && tab === "roles") { location.replace("admin.html?tab=perms"); return; }   // الأدوار في «الصلاحيات»
  // الروابط القديمة لإدارة البوابة: تصحيح النقاط في السلوك الإيجابي، وسجل العمليات في الرئيسية، وحالات الواقعة مع التصنيفات
  if (page === "admin.html" && ({ points: 1, audit: 1, stat: 1 })[tab]) { location.replace(({ points: "learner.html", audit: "dashboard.html?tab=audit", stat: "admin.html?tab=cats" })[tab]); return; }
  if (!tabs.some((t) => t[0] === tab)) tab = tabs[0][0];
  const hub = (window.__hub = { page, tab, tabs }); hub.run = () => (PAGES[hub.tab] || PAGES[HUB_FN[page]])(); hub.run();
}
async function boot(page, render, o = {}) {
  const hub = window.__hub;
  if (hub && hub.go) return hub.go(render);
  if (hub) page = hub.page;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { location.replace("login.html?next=" + encodeURIComponent(location.pathname.split("/").pop() + location.search)); return; }
  const shell = document.getElementById("shell");
  const fail = (msg) => {
    shell.innerHTML = `<main class="wrap"><div class="card" style="max-width:520px;margin:48px auto"><h3 style="margin-top:0">تعذر فتح لوحة التحكم</h3><p class="err">${esc(msg)}</p><div class="acts mt"><button class="btn" id="rt">إعادة المحاولة</button><button class="btn sec" id="lo">تسجيل الخروج</button></div></div></main>`;
    $("#rt").onclick = () => location.reload(); $("#lo").onclick = () => doLogout();
  };
  let who;
  try { who = await rpc("qm_whoami"); } catch (e) { console.error(e); fail(/does not exist|schema cache|Could not find/i.test(String(e.message)) ? "لم يُنفَّذ سكربت قاعدة بيانات قيمي بعد (supabase/migrations/0201)." : "تعذر الاتصال بالخادم أو التحقق من حسابك."); return; }
  if (!who) { await doLogout("login.html?e=nostaff"); return; }
  const ctx = { who, uid: session.user.id, isAdmin: who.is_admin, isCoreAdmin: !!who.is_core_admin, isAgent: who.is_agent, isCounselor: who.is_counselor, canCs: !!who.can_cs,
    allSections: who.all_sections !== false, mySections: new Set(who.my_sections || []),
    canReinforce: who.can_reinforce !== false, canBehavior: who.can_behavior !== false, canReports: !!(who.is_admin || who.is_agent || who.is_counselor),   // التقارير ليست للمعلم
    role: who.is_agent ? "وكيل شؤون الطلاب" : who.is_counselor ? "الموجه الطلابي" : who.is_admin ? "مدير النواة الرقمية" : "المعلم" };
  // تبديل الدور: منسق قيمي (مدير البوابة أو مدير النواة) يختار بين لوحة المنسق ولوحة المعلم.
  // لوحة المعلم: منح النقاط وتسجيل السلوك فقط. لوحة المنسق: المتابعة والاعتماد والتقارير والإدارة دون المنح والتسجيل الشخصي.
  ctx.canSwitch = !!who.is_admin; ctx.view = window.RoleSwitch ? RoleSwitch.view("qiyami", ctx.uid, ctx.canSwitch) : "coord";
  const asCoord = ctx.canSwitch && ctx.view === "coord";
  if (ctx.canSwitch && ctx.view === "teacher") Object.assign(ctx, { isAdmin: false, isCoreAdmin: false, isAgent: false, isCounselor: false, canCs: false, canReports: false, role: "المعلم" });
  if (asCoord) Object.assign(ctx, { canReinforce: false, canBehavior: false });
  window.__qm = ctx;
  const ok = (r) => r === "coord" ? asCoord : !(asCoord && ["neg", "teach", "reinforce", "behavior"].includes(r)) && ok0(r);
  const ok0 = (r) => r === "all" || (r === "support" && (ctx.isAgent || ctx.isCounselor)) || (r === "report" && ctx.canReports) || (r === "reinforce" && ctx.canReinforce) || (r === "behavior" && ctx.canBehavior) || (r === "pos" && !ctx.isAgent) || (r === "neg" && ctx.canBehavior && !ctx.isAgent) || (r === "teach" && ctx.isAgent) || (r === "agent" && ctx.isAgent) || (r === "counselor" && ctx.isCounselor) || (r === "cs" && (ctx.canCs || ctx.isCounselor || ctx.isAdmin || ctx.isAgent)) || (r === "csn" && (ctx.isCounselor || (ctx.isAdmin && !ctx.isAgent))) || (r === "health" && (ctx.isCounselor || ctx.isAdmin)) || (r === "admin" && ctx.isAdmin);
  // الوكيل: صفحتا السلوك الإيجابي والسلبي مدموجتان في «مهامي معلّماً»، فتُحوَّل روابطهما إليها مع الصفحة الفرعية نفسها
  if (ctx.isAgent && hub && (hub.page === "positive.html" || hub.page === "negative.html")) { const u = new URLSearchParams(location.search); u.set("tab", hub.tab); location.replace("teach.html?" + u); return; }
  // لوحة المنسق: التقارير في «الرئيسية»، والصلاحيات خطوة في «إدارة البوابة»؛ والمتابعة والدعم داخل قسم الوكيل أو الموجه
  if (!hub && asCoord && page === "reports.html") { location.replace("dashboard.html?tab=reports"); return; }
  if (!hub && asCoord && page === "perms.html") { location.replace("admin.html?tab=perms"); return; }
  if (!hub && page === "support.html" && (ctx.isAgent || ctx.isCounselor)) { location.replace((ctx.isAgent ? "agent.html" : "counselor.html") + "?tab=support" + (new URLSearchParams(location.search).get("i") ? "&i=" + new URLSearchParams(location.search).get("i") : "")); return; }
  if (o.role && !ok(o.role)) { location.replace("dashboard.html"); return; }
  // الصفحات الفرعية بحسب الصلاحية: ما لا يملكه المستخدم لا يظهر، ومن فتحه برابط يُنقل إلى أول صفحة متاحة
  // من لا يمنح يرى «منح النقاط والأوسمة» باسم «سجل التعزيز»
  if (hub && !ctx.canReinforce) hub.tabs = hub.tabs.map((t) => t[0] === "reinforce" ? ["reinforce", "سجل التعزيز", "calendar", "سجل التعزيزات ودفتر النقاط", t[4]] : t);
  if (hub) { hub.tabs = hub.tabs.filter((t) => !t[4] || ok(t[4]));
    if (!hub.tabs.some((t) => t[0] === hub.tab)) { location.replace(hub.tabs.length ? hub.page + "?tab=" + hub.tabs[0][0] : "dashboard.html"); return; } }
  { const ne = NAV.find((n) => n[0] === page); if (ne && !ok(ne[4]) && (ctx.canSwitch || hub)) { location.replace("dashboard.html"); return; } }   // صفحة لا تخص الدور المختار
  // أول قسم: «الرئيسية» للمنسق و«مكتبي» لغيره؛ والتقارير للمنسق داخل الرئيسية
  const items = NAV.filter((n) => ok(n[4]) && !(asCoord && n[0] === "reports.html")).map((n) => n[0] === "dashboard.html" ? [n[0], asCoord ? "الرئيسية" : "مكتبي", asCoord ? "home" : "grid", n[3], n[4]] : n);
  if (ctx.isAgent) items.sort((a, b) => AGENT_ORDER.indexOf(a[0]) - AGENT_ORDER.indexOf(b[0]));
  const cur = items.find((n) => n[0] === page) || NAV.find((n) => n[0] === page) || [page, o.title || "لوحة التحكم", o.icon || "grid", o.desc || ""];
  shell.innerHTML =
    `<header class="dash"><div class="wrap top">${brandHTML("dashboard.html")}<div class="idl"><a class="sitelink" href="index.html">الموقع الإلكتروني</a><span class="vdiv"></span>${coreBlock()}${headMoe}</div></div>
     <div class="strip" aria-hidden="true"></div>
     <div class="dnav"><div class="wrap dn"><button type="button" class="dmb" id="dmb" aria-expanded="false" aria-controls="dnavIn">${ico("menu")}<span class="dmb-t">القائمة</span><svg class="dmb-ch" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="dnav-in" id="dnavIn">${items.map(([h, n, e, t]) => `<a href="${h}" title="${esc(t)}" class="${h === (o.nav || page) ? "on" : ""}" ${h === (o.nav || page) ? 'aria-current="page"' : ""}>${ico(e)}${NAV_SHORT[h] || n}</a>`).join("")}</div>
     <div class="dwho">${ubBarHTML(who.name, "dashboard.html")}</div></div></div></header>
     <div class="pagebar"><div class="wrap pb"><div class="pb-t"><small>${esc(ctx.role)}</small><h1>${ico(cur[2])}${esc(cur[1])}</h1></div><p class="pb-d">${esc(cur[3])}</p>
     <div class="pb-u"><span id="pbTime"></span><button class="btn sec sm" id="pbRefresh" type="button">${ico("refresh")}تحديث</button></div></div></div>
     <main class="wrap" id="main"></main>${footerHTML}`;
  bindNav();
  // إدارة الإعلانات في «إدارة البوابة ← الإعلانات» وحدها (تُركَّب وتُزال عند التنقل بين التبويبات)
  const annSync = () => { const on = !!(window.PK && page === "admin.html" && hub && hub.tab === "ann"); if (on && !document.querySelector(".pk-admwrap")) PK.mountAdminSection({ sb, system: "qiyami", central: false, after: "#main" }); if (!on) document.querySelectorAll(".pk-admwrap").forEach((e) => e.remove()); };
  annSync();
  // قائمة الجوال: زر «القائمة» يفتح لائحة عمودية بكل التبويبات (على الشاشات العريضة يبقى الشريط الأفقي كما هو)
  (() => { const d = document.querySelector(".dnav"), b = document.getElementById("dmb"); if (!d || !b) return;
    const set = (o) => { d.classList.toggle("open", o); b.setAttribute("aria-expanded", o); };
    b.onclick = (e) => { e.stopPropagation(); set(!d.classList.contains("open")); };
    d.querySelector(".dnav-in").addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
    document.addEventListener("click", (e) => { if (!d.contains(e.target)) set(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && d.classList.contains("open")) { set(false); b.focus(); } });
    matchMedia("(min-width:761px)").addEventListener("change", (m) => { if (m.matches) set(false); });
  })();
  if (window.PK) { PK.fitNav(document.querySelector(".dnav-in"));
    PK.mountAnnouncements({ sb, system: "qiyami", page: page === "dashboard.html" ? "home" : "all", before: ".pagebar" });
    if (page === "dashboard.html") PK.welcome("#main", { mode: "before", sb, name: who.name, role: ctx.role }); }
  const wcSync = () => document.querySelectorAll(".pk-wcw").forEach((e) => (e.style.display = !hub || hub.tab === "overview" ? "" : "none"));   // بطاقة الترحيب في «نظرة عامة» فقط
  setTimeout(wcSync, 600); setTimeout(wcSync, 1500);
  // القائمة الموحدة: شريط أفقي واحد في كل الأحوال (كبقية أنظمة النواة)، يُمرَّر جانبياً إذا لم تتسع الصفحات، والصفحة الحالية تظهر في مجال الرؤية
  { const a = $(".dnav-in a.on"); if (a) a.scrollIntoView({ block: "nearest", inline: "center" }); }
  $("#pbTime").textContent = "حُدِّثت " + new Date().toLocaleTimeString("ar-SA-u-ca-gregory-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  $("#pbRefresh").onclick = () => location.reload();
  $("#out").onclick = (e) => { e.preventDefault(); doLogout(); };
  // الإشعارات من جدول qm_notifications (توجَّه للمعنيين فقط)، والمقروء يُحفظ في القاعدة
  if (window.RoleSwitch) RoleSwitch.mount({ sys: "qiyami", uid: ctx.uid, can: ctx.canSwitch, view: ctx.view, home: { coord: "dashboard.html", teacher: "dashboard.html" }, teacherDesc: "منح النقاط والأوسمة وتسجيل السلوك", coordDesc: "المتابعة والاعتماد والتقارير والإدارة" });
  ubMount({ key: "qm", uid: who.staff_id || who.id, allUrl: "inbox.html", markAll: () => rpc("qm_notifications_read"), load: async () => {
    const L = await rpc("qm_notifications_list", { p_limit: 20 });
    return (L || []).map((x) => ({ id: x.id, t: x.created_at, read: !!x.is_read, title: x.title, body: x.body, href: x.link || "#", icon: "star", tone: "info" }));
  } });
  const main = $("#main");
  const draw = async (fn) => { try { await fn(main, ctx); } catch (e) { console.error(e); main.innerHTML = `<p class="err">تعذر تحميل الصفحة: ${esc(mapErr(e))}</p>`; } };
  if (hub) {
    if (hub.tabs.length > 1) $(".pagebar").insertAdjacentHTML("beforeend", `<div class="wrap"><div class="subnav" role="navigation" aria-label="الصفحات الفرعية">${hub.tabs.map(([k, n, i]) => `<a href="${hub.page}?tab=${k}" data-tab="${k}">${ico(i)}${n}</a>`).join("")}</div></div>`);
    main.classList.add("hubmain");
    const links = $$(".subnav a");
    const mark = () => { const t = hub.tabs.find((x) => x[0] === hub.tab);
      links.forEach((a) => { const on = a.dataset.tab === hub.tab; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); if (on) { const sn = a.parentElement; sn.scrollLeft += a.getBoundingClientRect().left - sn.getBoundingClientRect().left - (sn.clientWidth - a.offsetWidth) / 2; } });
      $$("[data-dmtab]").forEach((a) => { const on = a.dataset.dmtab === hub.tab; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
      $(".pb-d").textContent = t[3]; document.title = t[1] + " – " + cur[1] + " – قيمي"; };
    hub.go = async (fn) => { hub.busy = true; main.innerHTML = ""; mark(); annSync(); wcSync(); await draw(fn); if (hub.page === "dashboard.html" && hub.tab === "overview" && (ctx.isCounselor || ctx.canCs) && window.csDesk) await csDesk(main); hub.busy = false; };
    links.forEach((a) => (a.onclick = (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); if (hub.busy || a.dataset.tab === hub.tab) return;
      hub.tab = a.dataset.tab; history.pushState(null, "", hub.page + "?tab=" + hub.tab); hub.run(); }));
    addEventListener("popstate", () => location.reload());
    await hub.go(render);
  } else {
    // صفحات الجلسة ودراسة الحالة وتقاريرهما: يبقى شريط الصفحات الفرعية أعلاها
    if (page === "sessions.html") { const on = /^case/.test(location.pathname.split("/").pop()) ? "cscases" : "cslist";
      $(".pagebar").insertAdjacentHTML("beforeend", `<div class="wrap no-print"><div class="subnav" role="navigation" aria-label="الصفحات الفرعية">${HUBS[page].map(([k, n, i]) => `<a href="${page}?tab=${k}" class="${k === on ? "on" : ""}">${ico(i)}${n}</a>`).join("")}</div></div>`); }
    await draw(render);
  }
  // فتح واقعة مباشرة من رابط إشعار (?i=)
  const q = new URLSearchParams(location.search).get("i"); if (q && !/^(positive|support)\.html$/.test(page)) openIncident(q);
}

async function awardBadge(studentId, done) {
  const { data: B } = await sb.from("qm_badges").select("id,name_ar,points").eq("is_active", true).order("sort_order");
  const md = modal(`<h3>منح وسام</h3><label>الوسام</label><select id="bd">${(B || []).map((b) => `<option value="${b.id}">${esc(b.name_ar)}${b.points ? " (+" + b.points + ")" : ""}</option>`).join("")}</select><label>سبب المنح (اختياري)</label><textarea id="bn" maxlength="300"></textarea><p class="err" id="be"></p><div class="acts mt"><button class="btn" id="ok">منح</button><button class="btn sec" id="no">رجوع</button></div>`);
  $("#no", md.el).onclick = md.close;
  $("#ok", md.el).onclick = async () => { try { await rpc("qm_award_badge", { p_student: studentId, p_badge: $("#bd", md.el).value, p_note: $("#bn", md.el).value }); md.close(); toast("تم منح الوسام"); done && done(); } catch (e) { $("#be", md.el).textContent = mapErr(e); } };
}
async function adjustPoints(studentId, done) {
  const md = modal(`<h3>تصحيح رصيد النقاط</h3><p class="sub">يُسجَّل كحركة تصحيح موثقة في الدفتر، ولا يُعدَّل أي سجل سابق. استخدم رقماً سالباً للخصم.</p><label>عدد النقاط (موجب أو سالب)</label><input id="pp" type="number" step="1"><label>سبب التصحيح (مطلوب)</label><textarea id="pr" maxlength="300"></textarea><p class="err" id="pe"></p><div class="acts mt"><button class="btn" id="ok">تسجيل التصحيح</button><button class="btn sec" id="no">رجوع</button></div>`);
  $("#no", md.el).onclick = md.close;
  $("#ok", md.el).onclick = async () => { try { await rpc("qm_adjust_points", { p_student: studentId, p_points: +$("#pp", md.el).value, p_reason: $("#pr", md.el).value }); md.close(); toast("سُجّل التصحيح"); done && done(); } catch (e) { $("#pe", md.el).textContent = mapErr(e); } };
}

// مستويات الطلاب: تُحسب من الرصيد التراكمي وحدود المستويات المحفوظة في القاعدة
const loadLevels = async () => { try { return (await rpc("qm_pub_levels")) || []; } catch (e) { return []; } };
const levelOf = (L, bal) => { const a = (L || []).slice().sort((x, y) => x.min - y.min); let cur = null, next = null; for (const l of a) { if (bal >= l.min) cur = l; else { next = l; break; } } return { cur, next }; };

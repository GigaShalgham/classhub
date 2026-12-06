// درس من — admin panel logic
import { faDigits, formatJalali, formatJalaliDateTime, countdown, WEEK_DAY_NAMES, KIND_LABELS, JALALI_MONTHS, toJalali, toJalaliParts, fromJalali, iranDayIndex, rollingWindow, weekParity, tehranLocalDate, todayJalali, tehranDayIndex, tehranHHMM, tehranDateISO } from './utils.js'
import { createJalaliField } from './jdate.js';
import { periodsPerDay, periodTimes, setBells, getBells, classDays, bellsOfDay } from './schedule.js';

// آینه‌ی گیت‌هاب صفحه‌ی ادمین را هم دارد؛ فراخوانی‌های API همیشه به سایت
// زنده می‌روند. __API_BASE__ / __IS_MIRROR__ فقط در نسخه‌ی آینه
// (publish_mirror.py) تزریق می‌شوند.
const API_BASE = window.__API_BASE__ || '';
const IS_MIRROR = Boolean(window.__IS_MIRROR__);
const LIVE_ORIGINS = [
  'https://school.gigaspaceturnip.workers.dev',
  'https://www.the-big-school.de5.net',
];

// توکن نشست: در نسخه‌ی زنده کوکی httpOnly کار می‌کند؛ در آینه کوکی
// کراس‌سایتی ارسال نمی‌شود (SameSite=Lax)، پس توکن لاگین را نگه می‌داریم
// و با هدر Authorization می‌فرستیم. سرور هر دو را می‌پذیرد.
const TOKEN_KEY = 'classhub_admin_token';
function storedToken() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
function storeToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } }

// رنگِ درس در سراسرِ پنل: کلاسِ sub-* (همان کلاس‌های صفحه‌ی دانش‌آموز) متغیرهای
// --t (رنگِ ملایم) و --c (رنگِ پررنگ) را برای اجزای داخلِ آن عنصر فراهم می‌کند.
const SUBJECT_COLORS = ['lavender', 'blue', 'mint', 'pink', 'cream', 'green'];
function subjectClass(colorKey) {
  return SUBJECT_COLORS.includes(colorKey) ? `sub-${colorKey}` : '';
}
function subjectOf(id) {
  return state.subjects.find((s) => String(s.id) === String(id)) ?? null;
}

// آیکونِ خطیِ هر نوعِ مهلت (از sprite)، به‌جای ایموجی
const KIND_ICONS_SVG = { exam: 'edit', quiz: 'zap', submission: 'download', project: 'layers', research: 'search', presentation: 'mic' };
// اولویتِ «معمولی» برچسب نمی‌گیرد؛ فقط «مهم» و «کم‌اهمیت» مشخص می‌شوند
const PRIORITY_TAG = { high: ['tag--danger', 'مهم'], low: ['tag', 'کم‌اهمیت'] };

// پرچمِ «نشست منقضی شده»: با چند پاسخِ ۴۰۱ پشتِ‌سرِهم، صفحه فقط یک‌بار بارگذاری می‌شود
let sessionExpiredAt = 0;
// شماره‌ی سریالیِ هر بار بازشدنِ ادیتورِ تکلیف: پاسخِ درخواستِ قدیمی‌تر را نادیده می‌گیرد
let hwEditorSeq = 0;
// فیلدهای فرمِ «ظاهرِ سایت» و آخرین مقداری که از سرور در آن‌ها نوشته شده،
// تا بازخوانیِ دوره‌ای وسطِ تایپِ مدیر، ورودی را بازنویسی نکند
const SETTINGS_FIELDS = { setClassName: 'class_name', setWelcome: 'welcome_message', setNote: 'admin_note' };
const settingsFilled = {};

const $ = (sel) => document.querySelector(sel);

// تاریخِ امروز تهران به شکل YYYY-MM-DD
function tehranTodayISO() {
  return new Date(Date.now() + 3.5 * 3600_000).toISOString().slice(0, 10);
}

// شنبه‌ی هفته‌ای که تاریخِ داده‌شده در آن است (YYYY-MM-DD)
function saturdayOf(dateISO) {
  const d = new Date(dateISO + 'T00:00:00Z');
  const dow = d.getUTCDay(); // 0=Sunday…6=Saturday
  const back = (dow + 1) % 7; // شنبه‌محور: 0=شنبه
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

// شنبه‌ی جاری/مبنا + n هفته
function shiftSaturday(weeks) {
  // مبنا وقتی هفته‌ای انتخاب نشده، شنبه‌ی «هفته‌ی درسیِ فعال» است — نه خودِ امروز
  // (با امروزِ غیرشنبه، تاریخِ همه‌ی روزها ۶ روز جابه‌جا می‌شد)
  const base = viewSaturday();
  const d = new Date(base + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + weeks * 7);
  return d.toISOString().slice(0, 10);
}

/**
 * شنبه‌ی هفته‌ی تقویمیِ حاویِ امروزِ تهران — مرجعِ برچسب‌های پنل.
 * برچسب‌ها همیشه تقویم‌محورند («هفته‌ی جاری» = هفته‌ای که امروز در آن است)
 * تا با صفحه‌ی دانش‌آموز و تقویم یکی بماند.
 */
function calendarSaturday() {
  return saturdayOf(tehranTodayISO());
}

/**
 * شنبه‌ی «هفته‌ی درسیِ فعال»: تا وقتی زنگی از امروز باقی مانده، همان هفته‌ی
 * تقویمی؛ وگرنه هفته‌ی اولین روزِ درسیِ بعد. نمایِ پیش‌فرضِ پنل همین است —
 * پنجشنبه/جمعه و بعدِ آخرین زنگ، تکلیفِ جدید طبیعتاً برای هفته‌ی پیشِ رو ثبت
 * می‌شود و گرید/لیست هم از همان هفته تاریخ می‌گیرند؛ فقط برچسب‌ها تقویم‌محور
 * می‌مانند (focusWeekLabel) تا «هفته‌ی جاری» بی‌معنا نشود.
 */
function activeSchoolSaturday() {
  const todayIdx = tehranDayIndex();
  const lastEnd = bellsOfDay(todayIdx).reduce((mx, b) => (b.end_time > mx ? b.end_time : mx), '');
  if (lastEnd && tehranHHMM(Date.now()) < lastEnd) return calendarSaturday();
  for (let k = 1; k <= 6; k++) {
    const idx = (todayIdx + k) % 7;
    if (periodsPerDay(idx) > 0) return saturdayOf(tehranDateISO(Date.now() + k * 86_400_000));
  }
  return calendarSaturday();
}

// هفته‌ی در حال مرور: انتخابِ صریحِ مدیر، وگرنه «هفته‌ی درسیِ فعال»
function viewSaturday() {
  return state.focusSaturday ?? activeSchoolSaturday();
}

// شمسیِ یک تاریخِ «YYYY-MM-DD» (میلادیِ تهران) — با اجزای UTC، مستقل از منطقه‌ی زمانی مرورگر
function jalaliOfISO(dateISO) {
  const dt = new Date(dateISO + 'T00:00:00Z');
  return toJalaliParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

// «YYYY-MM-DD» + n روز
function shiftDateISO(dateISO, days) {
  const d = new Date(dateISO + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// «۷ آذر تا ۱۳ آذر» — بازه‌ی هفته‌ای که گرید برایش باز است
function focusWeekRangeLabel() {
  const a = jalaliOfISO(dateOfDayInFocus(0));
  const b = jalaliOfISO(dateOfDayInFocus(6));
  return `${faDigits(a.jd)} ${JALALI_MONTHS[a.jm - 1]} تا ${faDigits(b.jd)} ${JALALI_MONTHS[b.jm - 1]}`;
}

// تاریخِ روز d (0=شنبه) در هفته‌ی در حال مرور
function dateOfDayInFocus(d) {
  const base = new Date(viewSaturday() + 'T00:00:00Z');
  base.setUTCDate(base.getUTCDate() + d);
  return base.toISOString().slice(0, 10);
}

// برچسب شمسی هفته‌ی در حال مرور — نسبت به هفته‌ی تقویمیِ جاری (calendarSaturday)
function focusWeekLabel() {
  const sat = viewSaturday();
  const cur = calendarSaturday();
  if (sat === cur) return 'هفته‌ی جاری';
  if (sat < cur) {
    const wk = Math.round((new Date(cur) - new Date(sat)) / (7 * 86_400_000));
    return `${faDigits(wk)} هفته قبل`;
  }
  const wk = Math.round((new Date(sat) - new Date(cur)) / (7 * 86_400_000));
  return `${faDigits(wk)} هفته بعد`;
}

const state = {
  subjects: [],
  scheduleDays: [],
  bells: [],
  // هفته‌ای که گرید برنامه برایش باز است (تاریخِ شنبه‌ی آن، YYYY-MM-DD)؛
  // null = «هفته‌ی درسیِ فعال» (تا آخرین زنگِ امروز همین هفته، بعدش هفته‌ی پیشِ رو)
  focusSaturday: null,
  tasks: { active: [], expired: [] },
  announcements: [],
  settings: {},
  me: null,
  hwLessonId: null,   // lesson whose homework is being edited
  tg: { configured: false }, // انبار فایل تلگرام
  pendingUploads: [], // newly picked File objects for homework
  handouts: [],       // جزوات
  pendingHandoutFiles: [], // فایل‌های جدید جزوه
};

// ---------- api ----------
// مهلت + تلاش مجدد برای شبکه ضعیف: بدون این، fetch روی خطِ پکت‌انداز ممکن است
// تا ابد معطل بماند و پنل «نصفه» بماند. نوشتن‌ها (POST/PUT/DELETE) فقط یک‌بار
// امتحان می‌شوند تا عملیات دوبار ثبت نشود.
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function fetchWithTimeout(path, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(path, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function api(path, options = {}) {
  const opts = { headers: {}, ...options };
  if (opts.body && !(opts.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  // در آینه: درخواست به سایت زنده + توکن (کوکی کراس‌سایتی ارسال نمی‌شود)
  const url = path.startsWith('http') ? path : (window.__API_BASE__ ?? API_BASE) + path;
  const token = storedToken();
  if (token && !opts.headers['Authorization']) opts.headers['Authorization'] = `Bearer ${token}`;
  const isRead = !opts.method || opts.method === 'GET';
  const timeouts = isRead ? [10_000, 20_000, 35_000] : [30_000];
  let lastErr;
  for (let attempt = 0; attempt < timeouts.length; attempt++) {
    try {
      const res = await fetchWithTimeout(url, opts, timeouts[attempt]);
      let data = {};
      try { data = await res.json(); } catch { /* empty body */ }
      if (!res.ok) {
        const err = new Error(data.error || `خطای ${res.status}`);
        err.status = res.status;
        // نشستِ مدیر تمام شده است (نه خطای ورود): بعد از پرتاب، یک‌بار اعلام و بازگشت به ورود
        if (res.status === 401) sessionExpired();
        throw err;
      }
      return data;
    } catch (err) {
      lastErr = err;
      if (err.status) throw err; // خطای واقعی سرور: دوباره زدن بی‌فایده است
      const retryable = err.name === 'AbortError' || err.name === 'TypeError';
      if (!retryable || attempt === timeouts.length - 1) throw err;
      await sleep(1_200 * (attempt + 1));
    }
  }
  throw lastErr;
}

// ---------- dom helpers ----------
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(child);
  }
  return node;
}

// آیکونِ خطیِ مشترک (sprite) — همان الگوی صفحه‌ی دانش‌آموز
const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls ? `i ${cls}` : 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// ---------- پوسته: پیام‌ها، تأیید، نشست، هیرو و تب‌ها ----------
// پیامِ کوتاهِ پایینِ صفحه: آیکونِ خطیِ هم‌خانواده با نوعِ پیام + متن
function toast(msg, type = 'info', ms = 0) {
  const kind = ['success', 'error', 'info'].includes(type) ? type : 'info';
  const t = el('div', { class: `toast toast--${kind}` },
    icon(kind === 'success' ? 'check-circle' : kind === 'error' ? 'alert' : 'info'),
    el('span', { class: 'toast__text', text: msg }));
  $('#toastRegion').append(t);
  // پیامِ خطا بیشتر می‌ماند تا خوانده شود
  const life = ms || (kind === 'error' ? 5200 : 3400);
  setTimeout(() => {
    t.style.transition = 'opacity .4s, transform .4s';
    t.style.opacity = '0';
    t.style.transform = 'translateY(10px)';
    setTimeout(() => t.remove(), 400);
  }, life);
}

// دیالوگِ تأیید: فوکوس روی «بی‌خیال» می‌نشیند تا Enter یا Space اتفاقی عملِ خطرناک را تأیید نکند
function confirmDialog(text, title = 'تأییدِ عملیات') {
  return new Promise((resolve) => {
    const overlay = $('#confirmOverlay');
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add('overlay--open'));
    $('#confirmNo').focus();
    const done = (val) => {
      overlay.classList.remove('overlay--open');
      setTimeout(() => { overlay.hidden = true; }, 250);
      $('#confirmYes').onclick = null;
      $('#confirmNo').onclick = null;
      resolve(val);
    };
    $('#confirmYes').onclick = () => done(true);
    $('#confirmNo').onclick = () => done(false);
  });
}

// ---------- overlays ----------
function openOverlay(overlay) {
  overlay.hidden = false;
  requestAnimationFrame(() => overlay.classList.add('overlay--open'));
  document.body.style.overflow = 'hidden';
}
function closeOverlay(overlay) {
  overlay.classList.remove('overlay--open');
  document.body.style.overflow = '';
  setTimeout(() => { overlay.hidden = true; }, 340);
}

// ---------- login ----------
async function checkAuth() {
  try {
    const data = await api('/api/admin/auth/me');
    state.me = data.admin;
    return true;
  } catch {
    return false;
  }
}

// در آینه، انتخاب سرور زنده (اگر یک دامنه فیلتر/قطع بود، بقیه امتحان شوند)
function selectedOrigin() { return localStorage.getItem('classhub_live_origin') || ''; }
function applyOrigin(origin) {
  try {
    origin ? localStorage.setItem('classhub_live_origin', origin) : localStorage.removeItem('classhub_live_origin');
  } catch { /* private mode */ }
  window.__API_BASE__ = origin;
}
function initMirrorOriginPicker() {
  if (!IS_MIRROR) return;
  const sub = $('#loginSub');
  if (!sub) return;
  const wrap = document.createElement('div');
  wrap.className = 'field';
  wrap.style.marginTop = '0.75rem';
  const label = document.createElement('label');
  label.className = 'field__label';
  label.htmlFor = 'mirrorOrigin';
  label.textContent = 'سرور متصل (سایت زنده‌ی درس من)';
  const select = document.createElement('select');
  select.className = 'select';
  select.id = 'mirrorOrigin';
  for (const o of LIVE_ORIGINS) {
    const opt = document.createElement('option');
    opt.value = o;
    opt.textContent = o.replace('https://', '');
    if (o === (selectedOrigin() || LIVE_ORIGINS[0])) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => applyOrigin(select.value));
  wrap.append(label, select);
  sub.after(wrap);
  applyOrigin(selectedOrigin() || LIVE_ORIGINS[0]);
}

async function handleLoginInner() {
  const data = await api('/api/admin/auth/login', {
    method: 'POST',
    body: { username: $('#loginUser').value.trim(), password: $('#loginPass').value },
  });
  storeToken(data.token); // برای آینه: توکن نگه می‌داریم (کوکی کراس‌سایتی نیست)
  state.me = data.admin;
  $('#loginHint').textContent = '';
  toast(`خوش آمدید، ${data.admin?.username || 'مدیر'}.`, 'success');
  showAdmin();
}

async function handleLogout() {
  try { await api('/api/admin/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  storeToken(null);
  state.me = null;
  location.reload();
}

function showAdmin() {
  $('#loginView').classList.add('hidden');
  $('#adminView').classList.remove('hidden');
  const name = state.me?.username || 'مدیر';
  const sub = $('#adminHeroSub');
  if (sub) {
    sub.textContent = `خوش آمدید، ${name}. امروز ${formatJalali(tehranLocalDate(), { withWeekday: true })} است؛ هر تغییری بلافاصله برای کلِ کلاس نمایش داده می‌شود.`;
  }
  $('#adminHeroStats')?.classList.add('hero-stats--enter');
  // آخرین تبِ بازشده (پیش‌فرض: برنامه) — بعد از بارگذاریِ مجدد، مدیر همان‌جا می‌ماند
  let last = 'lessons';
  try { last = sessionStorage.getItem('classhub_admin_tab') || 'lessons'; } catch { /* private mode */ }
  switchTab(document.querySelector(`.admin-tab[data-tab="${last}"]`) ? last : 'lessons');
  refreshAll();
}

// ---------- بارگذاری فایل با نوار پیشرفت (XHR برای رویداد progress) ----------
let activeUploadXhr = null;

function setUploadProgress(loaded, total, processing = false) {
  const pct = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
  const fill = $('#uploadBarFill');
  fill.style.width = (processing ? 100 : pct) + '%';
  fill.classList.toggle('upload-bar__fill--processing', processing);
  $('#uploadPct').textContent = processing ? 'در حال پردازش…' : `${faDigits(pct)}٪`;
  $('#uploadBytes').textContent = (total && !processing) ? `${formatSizeFa(loaded)} از ${formatSizeFa(total)}` : '';
}

function showUploadOverlay() {
  const ov = $('#uploadOverlay');
  ov.hidden = false;
  requestAnimationFrame(() => ov.classList.add('overlay--open'));
}

function hideUploadOverlay() {
  const ov = $('#uploadOverlay');
  ov.classList.remove('overlay--open');
  setTimeout(() => { ov.hidden = true; }, 250);
}

/** یک فایل را با رویداد پیشرفت بفرست — همان قرارداد api() اما با progress */
function uploadWithProgress(fd, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    activeUploadXhr = xhr;
    xhr.open('POST', `${window.__API_BASE__ ?? API_BASE}/api/admin/attachments`);
    const token = storedToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = 180_000; // فایل بزرگ روی شبکه ضعیف
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* بدنه‌ی خالی */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else {
        if (xhr.status === 401) sessionExpired();
        reject(new Error(data.error || `خطای ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error('اتصال به سرور برقرار نشد.'));
    xhr.ontimeout = () => reject(new Error('شبکه کند است — زمان بارگذاری تمام شد.'));
    xhr.onabort = () => { const e = new Error('لغو شد'); e.aborted = true; reject(e); };
    xhr.send(fd);
  });
}

/** چند فایل را پشت‌سرهم با نوار پیشرفت و امکان لغو بالا بفرست؛ تعداد موفق را برمی‌گرداند */
async function uploadFilesWithProgress(files, parentType, parentId) {
  if (!files.length) return 0;
  $('#uploadTitle').textContent = 'در حال بارگذاری فایل…';
  showUploadOverlay();
  let uploaded = 0;
  let aborted = false;
  for (const [i, file] of files.entries()) {
    $('#uploadFileName').textContent = file.name;
    $('#uploadCount').textContent = files.length > 1 ? `فایل ${faDigits(i + 1)} از ${faDigits(files.length)}` : '';
    setUploadProgress(0, file.size);
    try {
      const fd = new FormData();
      fd.append('parentType', parentType);
      fd.append('parentId', String(parentId));
      fd.append('file', file);
      await uploadWithProgress(fd, (loaded, total) => {
        setUploadProgress(loaded, total, loaded >= total); // انتها = فاز پردازش سرور
      });
      uploaded += 1;
    } catch (err) {
      if (err.aborted) { aborted = true; break; }
      toast(`آپلود «${file.name}» ناموفق: ${err.message}`, 'error');
    }
  }
  hideUploadOverlay();
  activeUploadXhr = null;
  if (aborted) toast(`بارگذاری لغو شد — ${faDigits(uploaded)} از ${faDigits(files.length)} فایل آپلود شد.`, 'error');
  return uploaded;
}

// ---------- تب زنگ‌ها (ساختار زنگ‌های هفته) ----------
// پیش‌نویسِ محلی: تا «ذخیره» چیزی روی سرور نمی‌رود
let bellsDraft = null;
let bellsDirty = false;

function renderBells() {
  const wrap = $('#bellsDays');
  if (!wrap) return;
  // پیش‌نویس از زنگ‌های نرمال‌شده‌ی schedule.js (نه پاسخ خام API با کلیدهای camelCase)
  if (!bellsDraft) bellsDraft = JSON.parse(JSON.stringify(getBells()));
  const today = tehranDayIndex();
  wrap.textContent = '';
  let total = 0;
  let daysWithBells = 0;
  for (let d = 0; d < 7; d++) {
    const rows = bellsDraft.filter((b) => b.day === d).sort((a, b) => a.start_time.localeCompare(b.start_time));
    total += rows.length;
    if (rows.length) daysWithBells += 1;
    const card = el('div', { class: `bell-day${rows.length ? '' : ' bell-day--off'}${d === today ? ' bell-day--today' : ''}`, 'data-day': String(d) },
      el('div', { class: 'bell-day__head' },
        el('span', { class: 'bell-day__name' },
          el('span', { class: 'bell-day__idx', text: faDigits(d + 1) }),
          WEEK_DAY_NAMES[d],
          d === today ? el('span', { class: 'bell-day__today', text: 'امروز' }) : null),
        el('span', { class: 'bell-day__count', text: rows.length ? `${faDigits(rows.length)} زنگ` : 'بدون زنگ' })));
    const list = el('div', { class: 'bell-day__rows' });
    rows.forEach((b, i) => list.append(bellRow(b, d, i)));
    card.append(list);
    const add = el('button', { class: 'btn btn--dash btn--sm bell-day__add', type: 'button' }, icon('plus'), el('span', { text: 'افزودنِ زنگ' }));
    add.addEventListener('click', () => {
      // زنگِ نخستِ یک روزِ خالی از ۰۷:۴۵ شروع می‌شود؛ زنگِ بعدی: پایانِ قبلی + ۱۵ دقیقه تفریح، ۷۵ دقیقه طول
      const last = rows[rows.length - 1];
      const startMin = last ? Math.min(toMin(last.end_time) + 15, 22 * 60) : 7 * 60 + 45;
      bellsDraft.push({ day: d, period: rows.length + 1, start_time: fromMin(startMin), end_time: fromMin(Math.min(startMin + 75, 23 * 60 + 45)) });
      bellsDirty = true;
      renderBells();
      // روی دستگاهِ دارایِ ماوس، فوکوس روی ساعتِ شروعِ زنگِ تازه (روی لمسی، فوکوسِ خودکار صفحه‌کلیدِ زمان را باز می‌کند)
      if (window.matchMedia('(pointer: fine)').matches) {
        wrap.querySelector(`.bell-day[data-day="${d}"] .bell-row:last-of-type .bell-row__start`)?.focus();
      }
    });
    card.append(add);
    wrap.append(card);
  }
  setTag('bellsTag', total ? `${faDigits(total)} زنگ در ${faDigits(daysWithBells)} روز` : 'زنگی تعریف نشده است');
  setBellsStatus();
}

async function saveBells() {
  if (!bellsDraft) return;
  // مرتب‌سازی هر روز بر اساس ساعت شروع + شماره‌گذاری مجدد
  const out = [];
  for (let d = 0; d < 7; d++) {
    const rows = bellsDraft.filter((b) => b.day === d).sort((a, b) => a.start_time.localeCompare(b.start_time));
    // بررسیِ سمتِ کاربر: پایان بعد از شروع، و بدون هم‌پوشانی — پیامِ روشن به‌جای خطای خامِ سرور
    for (let i = 0; i < rows.length; i++) {
      if (!(toMin(rows[i].start_time) < toMin(rows[i].end_time))) {
        toast(`در ${WEEK_DAY_NAMES[d]}، پایانِ زنگِ ${faDigits(i + 1)} باید بعد از شروعِ آن باشد.`, 'error');
        return;
      }
      if (i > 0 && toMin(rows[i].start_time) < toMin(rows[i - 1].end_time)) {
        toast(`در ${WEEK_DAY_NAMES[d]}، زنگِ ${faDigits(i)} و زنگِ ${faDigits(i + 1)} روی هم می‌افتند.`, 'error');
        return;
      }
    }
    rows.forEach((b, i) => out.push({ day: d, period: i + 1, start: b.start_time, end: b.end_time }));
  }
  try {
    await withBusy($('#bellsSave'), async () => {
      await api('/api/admin/bells', { method: 'PUT', body: { bells: out } });
      // پیش‌نویس کنار می‌رود تا refreshAll زنگ‌های ذخیره‌شده را از پاسخِ تازه بسازد
      bellsDraft = null;
      bellsDirty = false;
      toast('زنگ‌ها ذخیره شد.', 'success');
      await refreshAll();
    });
  } catch (err) {
    toast(err.message, 'error');
  }
  setBellsStatus();
}

async function bellsTemplate() {
  // الگو پیش‌نویسِ فعلی را جایگزین می‌کند: اگر زنگی تنظیم شده، پیش از جایگزینی تأیید گرفته شود
  if (bellsDraft?.length) {
    const ok = await confirmDialog('الگوی آماده، زنگ‌های فعلیِ این پیش‌نویس را جایگزین می‌کند. تا «ذخیره‌ی زنگ‌ها» را نزنید چیزی روی سرور نمی‌رود.', 'اعمالِ الگوی ۴ زنگ');
    if (!ok) return;
  }
  // الگوی رایج مدارس: شنبه تا چهارشنبه ۴ زنگِ ۷۵ دقیقه‌ای از ۰۷:۴۵
  const tpl = [['07:45', '09:00'], ['09:15', '10:30'], ['11:00', '12:15'], ['12:30', '13:45']];
  bellsDraft = [];
  for (let d = 0; d <= 4; d++) {
    tpl.forEach(([s, e], i) => bellsDraft.push({ day: d, period: i + 1, start_time: s, end_time: e }));
  }
  bellsDirty = true;
  renderBells();
  toast('الگو آماده شد — اگر مناسب است «ذخیره‌ی زنگ‌ها» را بزنید.', 'info');
}

// ---------- بنر راه‌اندازی برای نصب تازه ----------
function updateSetupBanner() {
  const banner = $('#setupBanner');
  if (!banner) return;
  const hasBells = getBells().length > 0;
  const hasSubjects = (state.subjects ?? []).length > 0;
  const hasLessons = (state.scheduleDays ?? []).some((d) => Array.isArray(d) && d.length > 0);
  if (hasBells && hasSubjects && hasLessons) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  banner.textContent = '';
  const step = (n, done, title, desc, btn) => el('div', { class: `setup-step${done ? ' setup-step--done' : ''}` },
    el('span', { class: 'setup-step__n' }, done ? icon('check') : faDigits(n)),
    el('div', { class: 'setup-step__body' },
      el('div', { class: 'setup-step__title', text: title }),
      el('div', { class: 'setup-step__desc', text: desc }),
      btn));
  const goto = (tab, label) => el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => switchTab(tab) },
    icon('chevron-left'), el('span', { text: label }));
  banner.append(
    el('h3', { class: 'setup-banner__title' }, icon('info'), 'کلاس هنوز کامل راه‌نیفتاده است'),
    step(1, hasBells, 'ساختِ زنگ‌ها', 'ساعتِ شروع و پایانِ زنگ‌های هر روزِ هفته را تعیین کنید (یا از «الگوی ۴ زنگ» استفاده کنید).', goto('bells', 'رفتن به زنگ‌ها')),
    step(2, hasSubjects, 'افزودنِ درس‌ها', 'فهرستِ درس‌های کلاس را با رنگِ دلخواه بسازید.', goto('subjects', 'رفتن به درس‌ها')),
    step(3, hasLessons, 'چیدنِ برنامه‌ی هفتگی', 'در جدولِ برنامه، درسِ هر زنگ را انتخاب و ذخیره کنید. زنگ‌های گردشی هم همان‌جا تنظیم می‌شوند.', null));
}

// ---------- آمارِ هیرو و شمارِ تب‌ها ----------
// کاشی‌های آمارِ هیرو + شمارِ کنارِ هر تب — همه از همان state موجود
function renderAdminStats() {
  const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = faDigits(String(v)); };
  let nLessons = 0;
  for (const day of state.scheduleDays) nLessons += day?.length ?? 0;
  set('statLessons', nLessons);
  // تکالیفِ همین هفته‌ی در حال مرور (نه همه‌ی تاریخ‌ها) — همان منطقِ فهرستِ تکالیف
  let nHw = 0;
  for (let d = 0; d < 7; d++) {
    const hwDate = dateOfDayInFocus(d);
    for (const lesson of state.scheduleDays[d] || []) if (lesson.hwByDate?.[hwDate]) nHw += 1;
  }
  set('statHomework', nHw);
  set('statTasks', state.tasks.active.length);
  set('statAnns', state.announcements.length);
  const counts = {
    tasks: state.tasks.active.length,
    announcements: state.announcements.length,
    handouts: state.handouts.length,
    subjects: state.subjects.length,
  };
  for (const n of document.querySelectorAll('.admin-tab__count[data-count]')) {
    const v = counts[n.dataset.count] ?? 0;
    n.textContent = faDigits(v);
    n.hidden = v === 0;
  }
  const cls = $('#adminHeroClass');
  if (cls) cls.textContent = state.settings.class_name || 'پنل مدیریت';
  renderHeroNext();
}

// ---------- data refresh ----------
// همه‌ی داده‌های پنل از سرور خوانده و همه‌ی تب‌ها از نو ساخته می‌شوند.
// وضعیتِ انبارِ تلگرام جدا خوانده می‌شود: سرور برای آن به تلگرام تلفن می‌زند و
// نباید بقیه‌ی پنل (برنامه، مهلت‌ها، …) منتظرِ آن بماند.
async function refreshAll() {
  const [sched, tasks, anns, subjects, settings, houts] = await Promise.allSettled([
    api('/api/schedule'), api('/api/tasks'), api('/api/announcements'), api('/api/subjects'), api('/api/settings'), api('/api/admin/handouts'),
  ]);
  api('/api/admin/telegram')
    .then((tg) => { state.tg = tg; updateTgUi(); })
    .catch(() => { /* وضعیتِ قبلی می‌ماند */ });
  // خطای ۴۰۱ (نشستِ منقضی) جای خودش اعلام می‌شود؛ بقیه‌ی خطاها یک پیام می‌گیرند
  // تا مدیر با داده‌ی کهنه، چیزی را دوباره ثبت نکند
  const failed = [sched, tasks, anns, subjects, settings, houts]
    .find((r) => r.status === 'rejected' && r.reason?.status !== 401);
  if (failed) {
    toast(`بخشی از اطلاعاتِ کلاس تازه نشد (${failed.reason?.message || 'خطای شبکه'}). چند لحظه بعد دوباره تلاش کنید.`, 'error');
  }
  if (sched.status === 'fulfilled') {
    state.scheduleDays = sched.value.days;
    state.bells = sched.value.bells ?? [];
    setBells(state.bells);
    // پیش‌نویسِ ذخیره‌نشده‌ی زنگ‌ها سرِ جایش می‌ماند (renderBells از همان پیش‌نویس می‌سازد)
    renderBells();
  }
  if (tasks.status === 'fulfilled') state.tasks = { active: tasks.value.active, expired: tasks.value.expired };
  if (anns.status === 'fulfilled') state.announcements = anns.value.announcements;
  if (houts.status === 'fulfilled') state.handouts = houts.value.handouts ?? [];
  if (subjects.status === 'fulfilled') state.subjects = subjects.value.subjects;
  if (settings.status === 'fulfilled') state.settings = settings.value.settings;
  // کلیدهای API سبک‌اند — در refresh اصلی نمی‌آیند؛ موقع بازکردن تب بار می‌شوند
  if (!state.apiKeys) refreshApiKeys().catch(() => {});
  renderAdminStats();
  // بنر بعد از آماده‌شدن همه‌ی state (subjects/bells/lessons) ارزیابی می‌شود
  updateSetupBanner();
  renderLessonsTab();
  renderTasksTab();
  renderAnnsTab();
  renderHandoutsTab();
  renderSubjectsTab();
  renderCalendar();
  fillSettingsForm();
  renderRotationCard();
  updateTgUi();
}

// ---------- lessons tab: weekly grid editor ----------
// هر خانه گرید = (day, period). درس انتخابی با lessonهای سرور همگام می‌شود.
const grid = {
  cells: {},     // "d-p" -> { lessonId, subjectId, hwSet }
  dirty: new Set(),
};

// فهرستِ درس‌های فرمِ مهلت: مقدارِ انتخاب‌شده (مثلاً هنگامِ ویرایش) پس از بازسازی حفظ می‌شود
function fillSelects() {
  const sel = $('#taskSubject');
  if (!sel) return;
  const cur = sel.value;
  sel.textContent = '';
  sel.append(el('option', { value: '', text: '— بدون درس —' }));
  for (const s of state.subjects) sel.append(el('option', { value: String(s.id), text: s.name }));
  if (cur && ![...sel.options].some((o) => o.value === cur)) {
    // درسِ مهلتِ در حالِ ویرایش از فهرستِ درس‌ها حذف شده است: گزینه‌ای موقت تا انتخابِ فعلی نپرد
    const t = findTask($('#taskId').value);
    if (t && String(t.subject_id) === cur) {
      sel.append(el('option', { value: cur, text: `${t.subject_name || 'درس'} (از فهرستِ درس‌ها حذف شده)` }));
    }
  }
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : '';
}

function gridKey(day, period) { return `${day}-${period}`; }

function renderGrid() {
  const head = $('#gridHead');
  const body = $('#gridBody');
  // مقدارِ خانه‌های ویرایش‌شده‌ای که هنوز ذخیره نشده‌اند را قبل از بازسازیِ جدول نگه می‌داریم:
  // هر بازخوانی (پس از ذخیره‌ی یک مهلت، اطلاعیه و…) جدول را از نو می‌سازد و این ویرایش‌ها نباید بی‌صدا بپرند
  const pending = {};
  for (const td of body.querySelectorAll('td.grid-cell[data-key]')) {
    const sel = td.querySelector('.grid-cell__select:not(.grid-cell__select--alt)');
    const alt = td.querySelector('.grid-cell__select--alt');
    if (td.classList.contains('grid-cell--dirty') && sel && alt) {
      pending[td.dataset.key] = { subjectId: sel.value ? Number(sel.value) : null, altSubjectId: alt.value ? Number(alt.value) : null };
    }
  }
  head.textContent = '';
  body.textContent = '';

  // سرستون: زنگ + بازه زمانی — از زنگ‌های پیکربندی‌شده (بیشترین تعداد زنگ بین روزها)
  const days = classDays();
  const maxP = days.reduce((m, d) => Math.max(m, periodsPerDay(d)), 0);
  const hr = el('tr', {}, el('th', { class: 'grid-th-corner', scope: 'col' }, 'روز / زنگ'));
  for (let p = 1; p <= maxP; p++) {
    // بازه‌ی زمانی هر ستون از اولین روزِ دارای این زنگ
    let range = '';
    for (const d of days) {
      const bt = periodTimes(d, p);
      if (bt) { range = `${bt[0]}–${bt[1]}`; break; }
    }
    hr.append(el('th', { scope: 'col' },
      el('span', { class: 'grid-th__n', text: faDigits(p) }),
      el('span', { class: 'grid-day-sub', text: range })));
  }
  head.append(hr);

  // خانه‌ها از داده سرور: saved = آنچه روی سرور است، cells = مقدارِ فعلیِ فرم (با ویرایش‌های ذخیره‌نشده)
  // نشانگرِ تکلیف مربوط به همان روز در هفته‌ی در حال مرور است
  grid.saved = {};
  for (let d = 0; d < 7; d++) {
    const hwDate = dateOfDayInFocus(d);
    for (const l of state.scheduleDays[d] || []) {
      grid.saved[gridKey(d, l.period)] = {
        lessonId: l.id, subjectId: l.subject_id, altSubjectId: l.alt_subject_id ?? null,
        hwSet: Boolean(l.hwByDate?.[hwDate]),
      };
    }
  }
  grid.cells = {};
  for (const key of Object.keys(grid.saved)) grid.cells[key] = { ...grid.saved[key] };
  for (const [key, val] of Object.entries(pending)) {
    grid.cells[key] = { ...(grid.saved[key] ?? { lessonId: null, subjectId: null, altSubjectId: null, hwSet: false }), ...val };
  }

  const todayISO = tehranTodayISO();
  if (!days.length) {
    // هنوز زنگی ساخته نشده — راه‌اندازی تازه
    const go = el('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => switchTab('bells') },
      icon('bell'), el('span', { text: 'رفتن به تبِ زنگ‌ها' }));
    body.append(el('tr', {}, el('td', { class: 'grid-empty-row', colspan: String(maxP + 1) },
      emptyState('bell', 'هنوز زنگی ساخته نشده است',
        'برای چیدنِ برنامه، اول ساعتِ شروع و پایانِ زنگ‌های هر روز را در تب «زنگ‌ها» تعیین کنید (یا همان‌جا الگوی آماده را بزنید).', go))));
  }
  for (const d of days) {
    const nBells = bellsOfDay(d).length;
    const dayISO = dateOfDayInFocus(d);
    const j = jalaliOfISO(dayISO);
    // تاریخِ واقعیِ این روز در هفته‌ی در حال مرور، تا معلوم باشد تکلیف برای کدام تاریخ ثبت می‌شود
    const isToday = dayISO === todayISO;
    const tr = el('tr', { class: `grid-row${isToday ? ' grid-row--today' : ''}` });
    tr.append(el('td', { class: 'grid-row__day' },
      el('span', { class: 'grid-day__name', text: WEEK_DAY_NAMES[d] }),
      el('span', { class: 'grid-day__date', text: `${faDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]}` }),
      isToday ? el('span', { class: 'grid-day__tag', text: 'امروز' }) : null));
    // خانه‌های بدونِ زنگ در آن روز (انتهای ردیف) با الگوی «بدون کلاس» پر می‌شوند تا جدول مستطیل بماند
    for (let p = 1; p <= maxP; p++) {
      tr.append(p <= nBells ? gridCellEl(d, p) : el('td', { class: 'grid-cell grid-cell--disabled' }));
    }
    body.append(tr);
  }
  updateGridStatus();
}

// خانه‌ی (روز، زنگ): فهرستِ درس، فهرستِ درسِ گردشی، ساعت و دکمه‌ی تکلیف.
// مقدارِ فعلی با آنچه روی سرور است مقایسه می‌شود؛ تفاوت = «ذخیره‌نشده»
function gridCellEl(day, period) {
  const key = gridKey(day, period);
  const saved = grid.saved[key] ?? { lessonId: null, subjectId: null, altSubjectId: null, hwSet: false };
  const cur = grid.cells[key] ?? { ...saved };
  const bt = periodTimes(day, period) ?? ['--:--', '--:--'];
  const td = el('td', { class: 'grid-cell', 'data-key': key });

  const sel = el('select', { class: 'grid-cell__select', 'aria-label': `درس ${WEEK_DAY_NAMES[day]} زنگ ${faDigits(period)}` });
  sel.append(el('option', { value: '', text: '— خالی —' }));
  for (const s of state.subjects) sel.append(el('option', { value: String(s.id), text: s.name }));
  sel.value = cur.subjectId == null ? '' : String(cur.subjectId);

  // درس گردشی (دوم): زنگ‌هایی که هفته‌به‌هفته بین دو درس می‌چرخند
  const altSel = el('select', { class: 'grid-cell__select grid-cell__select--alt', 'aria-label': `درس گردشی ${WEEK_DAY_NAMES[day]} زنگ ${faDigits(period)}` });
  // keep=true: مقدارِ فعلیِ فهرستِ گردشی نگه داشته می‌شود؛ وقتی درسِ اصلی عوض شد، گردشیِ هم‌نامِ آن کنار می‌رود
  const rebuildAlt = (keep) => {
    const prev = keep ? altSel.value : '';
    altSel.textContent = '';
    altSel.append(el('option', { value: '', text: 'بدون درسِ گردشی' }));
    const mainId = sel.value;
    for (const s of state.subjects) {
      if (String(s.id) === mainId) continue;
      altSel.append(el('option', { value: String(s.id), text: `گردشی: ${s.name}` }));
    }
    altSel.value = [...altSel.options].some((o) => o.value === prev) ? prev : '';
    altSel.classList.toggle('grid-cell__select--hidden', !sel.value);
  };
  rebuildAlt(false);
  if (cur.altSubjectId != null) altSel.value = [...altSel.options].some((o) => o.value === String(cur.altSubjectId)) ? String(cur.altSubjectId) : '';

  const hwBtn = el('button', { class: 'hw-chip', type: 'button' }, icon('clipboard'), el('span', { text: 'تکلیف' }));
  hwBtn.addEventListener('click', () => {
    if (!saved.lessonId) {
      toast('برای ثبتِ تکلیف، اول برنامه را ذخیره کنید.', 'error');
      return;
    }
    // تکلیف برای تاریخِ همین روز در هفته‌ی در حال مرور
    const lesson = (state.scheduleDays[day] || []).find((l) => l.id === saved.lessonId);
    if (lesson) openHwEditor(lesson, dateOfDayInFocus(day));
  });

  const paint = () => {
    const subjectId = sel.value ? Number(sel.value) : null;
    const altSubjectId = altSel.value ? Number(altSel.value) : null;
    grid.cells[key] = { ...saved, subjectId, altSubjectId };
    const dirty = subjectId !== (saved.subjectId ?? null) || altSubjectId !== (saved.altSubjectId ?? null);
    const sub = subjectOf(subjectId);
    for (const c of [...td.classList]) if (c.startsWith('sub-')) td.classList.remove(c);
    td.classList.toggle('grid-cell--filled', Boolean(subjectId));
    td.classList.toggle('grid-cell--free', !subjectId);
    td.classList.toggle('grid-cell--dirty', dirty);
    if (sub) td.classList.add(subjectClass(sub.colorKey));
    sel.classList.toggle('grid-cell__select--empty', !subjectId);
    // دکمه‌ی تکلیف فقط برای خانه‌های ذخیره‌شده کار می‌کند (درسِ ذخیره‌نشده هنوز روی سرور وجود ندارد)
    hwBtn.disabled = !saved.lessonId;
    hwBtn.classList.toggle('hw-chip--set', Boolean(saved.hwSet));
    hwBtn.title = !saved.lessonId
      ? 'برای ثبتِ تکلیف، اول برنامه را ذخیره کنید'
      : saved.hwSet ? 'ویرایشِ تکلیفِ این روز' : 'ثبتِ تکلیفِ این روز';
    hwBtn.setAttribute('aria-label', `${saved.hwSet ? 'ویرایشِ' : 'ثبتِ'} تکلیفِ ${sub?.name ?? ''} — ${WEEK_DAY_NAMES[day]}، زنگِ ${faDigits(period)}`);
    hwBtn.lastElementChild.textContent = saved.hwSet ? 'تکلیف دارد' : 'تکلیف';
    if (dirty) grid.dirty.add(key);
    else grid.dirty.delete(key);
    updateGridStatus();
  };
  // درسِ اصلی عوض شد: درسِ گردشیِ قبلی اگر هنوز معتبر است می‌ماند (مگر همانِ درسِ اصلیِ تازه باشد)
  sel.addEventListener('change', () => { rebuildAlt(true); paint(); });
  altSel.addEventListener('change', paint);

  td.append(sel, altSel, el('div', { class: 'grid-cell__meta' },
    el('span', { class: 'grid-cell__time', text: `${bt[0]}–${bt[1]}` }),
    hwBtn));
  paint();
  return td;
}

// نوارِ پایینِ جدول: شمارِ خانه‌های ذخیره‌نشده با نقطه‌ی کهربایی، یا «ذخیره شده»؛ دکمه فقط وقتی تغییری هست فعال است
function updateGridStatus() {
  const st = $('#gridStatus');
  if (!st) return;
  const n = grid.dirty.size;
  st.className = `save-bar__status ${n ? 'save-bar__status--dirty' : 'save-bar__status--saved'}`;
  st.textContent = n
    ? `${faDigits(n)} خانه‌ی برنامه تغییر کرده و هنوز ذخیره نشده است`
    : 'همه‌ی تغییراتِ برنامه ذخیره شده‌اند';
  $('#gridSaveBar')?.classList.toggle('save-bar--dirty', n > 0);
  const btn = $('#gridSave');
  if (btn && !btn.dataset.busy) btn.disabled = n === 0;
}

async function saveGrid() {
  if (!grid.dirty.size) { toast('تغییری برای ذخیره نیست.', 'info'); return; }
  const btn = $('#gridSave');
  btn.disabled = true;
  btn.dataset.busy = '1';
  let done = 0;
  const errors = [];
  try {
    for (const key of [...grid.dirty]) {
      const [d, p] = key.split('-').map(Number);
      const cell = grid.saved[key] ?? { lessonId: null, subjectId: null, altSubjectId: null };
      const td = document.querySelector(`#gridEditor td[data-key="${key}"]`);
      const newSubject = Number(td?.querySelector('.grid-cell__select:not(.grid-cell__select--alt)')?.value) || null;
      const newAlt = Number(td?.querySelector('.grid-cell__select--alt')?.value) || null;
      // ساعت‌ها از کلاینت فرستاده نمی‌شوند — سرور آنها را از جدول زنگ‌ها می‌گیرد
      try {
        if (!newSubject) {
          // خالی‌کردن خانه
          if (cell.lessonId) {
            await api(`/api/admin/lessons/${cell.lessonId}`, { method: 'DELETE' });
          }
        } else if (cell.lessonId) {
          await api(`/api/admin/lessons/${cell.lessonId}`, {
            method: 'PUT',
            body: { day: d, period: p, subjectId: newSubject, altSubjectId: newAlt },
          });
        } else {
          await api('/api/admin/lessons', {
            method: 'POST',
            body: { day: d, period: p, subjectId: newSubject, altSubjectId: newAlt },
          });
        }
        done += 1;
      } catch (err) {
        errors.push(`${WEEK_DAY_NAMES[d]}، زنگِ ${faDigits(p)}: ${err.message}`);
      }
    }
    if (errors.length) {
      toast(`ذخیره‌ی ${faDigits(done)} خانه؛ ${faDigits(errors.length)} خانه ذخیره نشد:\n${errors.join('\n')}`, 'error', 9000);
    } else {
      toast(`برنامه ذخیره شد (${faDigits(done)} خانه).`, 'success');
    }
    await refreshAll();
  } finally {
    delete btn.dataset.busy;
    updateGridStatus();
  }
}

async function deleteLesson(lesson, label = lesson.subject_name) {
  const ok = await confirmDialog(`«${label}» (${WEEK_DAY_NAMES[lesson.day]}، زنگِ ${faDigits(lesson.period)}) از برنامه حذف شود؟ تکلیف‌های آن هم حذف می‌شوند.`, 'حذفِ درس');
  if (!ok) return;
  try {
    await api(`/api/admin/lessons/${lesson.id}`, { method: 'DELETE' });
    toast('درس از برنامه حذف شد.', 'success');
    refreshAll();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderLessonsTab() {
  fillSelects();
  renderGrid();
  updateWeekNav();
  const weekNote = $('#hwWeekNote');
  if (weekNote) weekNote.textContent = focusWeekLabel();
  const list = $('#lessonsList');
  list.textContent = '';
  const todayISO = tehranTodayISO();
  let count = 0;
  let hwCount = 0;
  for (let d = 0; d < 7; d++) {
    const lessons = (state.scheduleDays[d] || []).slice().sort((a, b) => a.period - b.period);
    if (!lessons.length) continue;
    const hwDate = dateOfDayInFocus(d);
    const j = jalaliOfISO(hwDate);
    count += lessons.length;
    const rows = el('div', { class: 'admin-list' });
    for (const lesson of lessons) {
      const hw = lesson.hwByDate?.[hwDate] ?? null;
      if (hw) hwCount += 1;
      rows.append(lessonRow(lesson, hwDate, hw));
    }
    list.append(el('div', { class: `list-group${hwDate < todayISO ? ' list-group--muted' : ''}` },
      el('div', { class: 'list-group__head' },
        icon('calendar'),
        WEEK_DAY_NAMES[d],
        el('span', { class: 'list-group__note', text: `${faDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]}${hwDate === todayISO ? ' · امروز' : ''}` }),
        el('span', { class: 'list-group__count', text: `${faDigits(lessons.length)} درس` })),
      rows));
  }
  if (!count) {
    list.append(emptyState('calendar', 'هنوز درسی در برنامه نیست',
      'از جدولِ «برنامه‌ی هفتگی» بالای همین صفحه، درسِ هر زنگ را انتخاب کنید و «ذخیره‌ی برنامه» را بزنید.'));
  }
  setTag('gridCountTag', count ? `${faDigits(count)} درس در هفته` : '');
  setTag('hwCountTag', count ? `${faDigits(hwCount)} تکلیف از ${faDigits(count)} درس` : '');
}

// ---------- ناوبری هفته (گرید و لیست تکالیف) ----------
function updateWeekNav() {
  const label = $('#weekLabel');
  if (!label) return;
  // نامِ هفته و بازه‌ی تاریخِ واقعی‌اش در دو سطر: «هفته‌ی جاری» / «۷ آذر تا ۱۳ آذر»
  label.textContent = focusWeekLabel();
  const dates = $('#weekDates');
  if (dates) dates.textContent = focusWeekRangeLabel();
  // «هفته‌ی جاری» وقتی لازم است که هفته‌ی در حال مرور، هفته‌ی تقویمیِ
  // امروز نباشد (مثلاً جمعه که پنل روی هفته‌ی درسیِ پیشِ رو باز می‌شود)
  const today = $('#weekToday');
  if (today) today.classList.toggle('hidden', viewSaturday() === calendarSaturday());
  renderWeekHint();
}

function setFocusWeek(sat) {
  // null = «هفته‌ی درسیِ فعال» (پویا — با گذرِ زمان، مثلاً نیمه‌شبِ آخرین روزِ
  // درسی، خودش به هفته‌ی بعد می‌غلتد). هفته‌ی تقویمی همیشه با انتخابِ صریح
  // ثبت می‌شود تا دکمه‌ی «برو به هفته‌ی جاری» همان را نشان دهد.
  state.focusSaturday = sat === activeSchoolSaturday() ? null : sat;
  renderLessonsTab();
}

// راهنمای «هفته‌ی درسی تمام شده»: وقتی زنگ‌های هفته تمام شده و مدیر روی
// هفته‌ی تقویمیِ (در حالِ پایان) مرور می‌کند، یادآوری می‌کنیم که تکلیفِ جدید
// برای هفته‌ی پیشِ روست + دکمه‌ی میان‌بر.
function renderWeekHint() {
  const hint = $('#weekHint');
  if (!hint) return;
  const schoolOver = activeSchoolSaturday() !== calendarSaturday();
  const onCalendarWeek = viewSaturday() === calendarSaturday();
  hint.classList.toggle('hidden', !(schoolOver && onCalendarWeek));
}

// نوارِ تاریخ در ادیتورِ تکلیف: تاریخِ واقعی + پرشِ ±۷ روز. تاریخِ گذشته قرمز
// مشخص می‌شود تا خطای «یک هفته عقب» (ثبتِ شنبه‌ی گذشته به‌جای شنبه‌ی پیشِ رو — باگی
// که تکالیفِ جمعه را یک هفته عقب می‌انداخت) دیگر بی‌صدا نماند.
function renderHwDateNote(hwDate) {
  const note = $('#hwDateNote');
  if (!note) return;
  const isPast = hwDate < tehranTodayISO();
  const dow = (new Date(hwDate + 'T00:00:00Z').getUTCDay() + 1) % 7; // شنبه=۰
  const j = jalaliOfISO(hwDate);
  note.textContent = '';
  note.className = `hw-date${isPast ? ' hw-date--past' : ''}`;
  note.append(
    el('span', { class: 'hw-date__icon' }, icon(isPast ? 'alert' : 'calendar')),
    el('span', { class: 'hw-date__text' },
      isPast ? 'تاریخِ این تکلیف گذشته است: ' : 'تاریخِ تکلیف: ',
      el('b', { text: `${WEEK_DAY_NAMES[dow]} ${faDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]} ${faDigits(j.jy)}` }),
      isPast ? ' — اگر تکلیف برای هفته‌ی بعد است، به هفته‌ی بعد بروید.' : ''),
    el('span', { class: 'hw-date__actions' },
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => shiftHwDate(-7) },
        icon('chevron-right'), el('span', { text: 'هفته‌ی قبل' })),
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => shiftHwDate(7) },
        el('span', { text: 'هفته‌ی بعد' }), icon('chevron-left'))));
}

// پرشِ تاریخِ ادیتورِ باز ±۷ روز — روزِ هفته حفظ می‌شود (سرور هم تطابق روزِ
// هفته را چک می‌کند) و محتوای تایپ‌شده تا جای ممکن نگه داشته می‌شود.
async function shiftHwDate(days) {
  if (!state.hwLessonId || !state.hwDate) return;
  const lesson = findLessonById(state.hwLessonId);
  if (!lesson) return;
  const draft = {
    title: $('#hwTitleInput').value,
    description: $('#hwDesc').value,
    pages: $('#hwPages').value,
    instructions: $('#hwInstructions').value,
    notes: $('#hwNotes').value,
  };
  await openHwEditor(lesson, shiftDateISO(state.hwDate, days));
  // اگر برای تاریخِ جدید تکلیفِ قبلی نبود، پیش‌نویس برمی‌گردد
  if (!$('#hwTitleInput').value && draft.title.trim()) {
    $('#hwTitleInput').value = draft.title;
    $('#hwDesc').value = draft.description;
    $('#hwPages').value = draft.pages;
    $('#hwInstructions').value = draft.instructions;
    $('#hwNotes').value = draft.notes;
  }
}

function findLessonById(id) {
  for (const day of state.scheduleDays) {
    for (const l of day || []) if (l.id === id) return l;
  }
  return null;
}

// ---------- homework editor ----------
// ادیتورِ تکلیف: شیت بلافاصله باز می‌شود و متنِ کاملِ تکلیف (و پیوست‌ها) در پس‌زمینه خوانده می‌شود.
// پاسخِ درخواستِ یک ادیتورِ قدیمی‌تر که در میانِ راه بسته شده باشد نادیده گرفته می‌شود.
async function openHwEditor(lesson, hwDate = tehranTodayISO()) {
  const seq = ++hwEditorSeq;
  state.hwLessonId = lesson.id;
  state.hwDate = hwDate;
  state.pendingUploads = [];
  const j = jalaliOfISO(hwDate);
  const sub = subjectOf(lesson.subject_id);
  const cls = subjectClass(sub?.colorKey);
  const chip = $('#hwChip');
  if (chip) chip.className = `sheet__chip title-chip${cls ? ` ${cls}` : ''}`;
  $('#hwTitle').textContent = `تکلیفِ ${lesson.subject_name}`;
  $('#hwSub').textContent = `${WEEK_DAY_NAMES[lesson.day]}، زنگِ ${faDigits(lesson.period)} — ${faDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]} ${faDigits(j.jy)}`;
  renderHwDateNote(hwDate);
  for (const id of ['hwTitleInput', 'hwDesc', 'hwPages', 'hwInstructions', 'hwNotes']) document.getElementById(id).value = '';
  renderPendingUploads();
  $('#hwExistingFiles').textContent = '';
  $('#hwDelete').classList.add('hidden');
  // تا وقتی متنِ تکلیف از سرور نیامده، بستنِ شیت بدونِ پرسش است
  state.hwLoaded = null;
  openOverlay($('#hwOverlay'));

  // متنِ کامل و پیوست‌ها فقط از جزئیاتِ درس می‌آیند (فهرستِ برنامه خلاصه است)
  const submit = $('#hwSubmit');
  submit.disabled = true;
  $('#hwExistingFiles').append(el('p', { class: 'admin-note', text: 'در حال خواندنِ تکلیف…' }));
  try {
    const data = await api(`/api/lessons/${lesson.id}?date=${hwDate}`);
    if (seq !== hwEditorSeq) return;
    const hw = data.lesson?.homework ?? null;
    $('#hwTitleInput').value = hw?.title || '';
    $('#hwDesc').value = hw?.description || '';
    $('#hwPages').value = hw?.textbook_pages || '';
    $('#hwInstructions').value = hw?.instructions || '';
    $('#hwNotes').value = hw?.notes || '';
    $('#hwDelete').classList.toggle('hidden', !hw);
    renderExistingFiles(data.lesson?.attachments || []);
    // «پایه‌ی» تشخیصِ تغییر: اگر مدیر متنی را عوض کرد یا پیوستی افزود، بستن با تأیید است
    state.hwLoaded = hwTextValues();
  } catch (err) {
    if (seq !== hwEditorSeq) return;
    toast(err.message, 'error');
    closeOverlay($('#hwOverlay'));
  } finally {
    if (seq === hwEditorSeq) submit.disabled = false;
  }
}

// فیلدهای تاریخ/ساعت شمسی (جایگزین datetime-local میلادی)
const taskDueField = createJalaliField($('#taskDueField'));
taskDueField.setDefault(); // فرم خالی: پیش‌فرضِ مفید (فردا ۰۸:۰۰)

function renderExistingFiles(files) {
  const list = $('#hwExistingFiles');
  list.textContent = '';
  if (!files.length) {
    list.append(el('p', { class: 'field__hint' }, icon('paperclip'), 'هنوز پیوستی برای این تکلیف ثبت نشده است.'));
    return;
  }
  for (const f of files) {
    list.append(fileRow(f, (x) => renderExistingFiles(files.filter((y) => y !== x))));
  }
}

function renderPendingUploads() {
  renderFileChips($('#hwUploadRow'), state.pendingUploads, (i) => {
    state.pendingUploads.splice(i, 1);
    renderPendingUploads();
  });
}


async function submitHomework(e) {
  e.preventDefault();
  const title = $('#hwTitleInput').value.trim();
  if (title.length < 2) {
    toast('عنوانِ تکلیف را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#hwTitleInput').focus();
    return;
  }
  const payload = {
    title,
    hwDate: state.hwDate,
    description: $('#hwDesc').value.trim(),
    textbookPages: $('#hwPages').value.trim(),
    instructions: $('#hwInstructions').value.trim(),
    notes: $('#hwNotes').value.trim(),
  };
  await withBusy($('#hwSubmit'), async () => {
    try {
      const res = await api(`/api/admin/lessons/${state.hwLessonId}/homework`, { method: 'PUT', body: payload });
      // آپلود پیوست‌ها با نوار پیشرفت
      const uploaded = await uploadFilesWithProgress(state.pendingUploads.splice(0), 'homework', res.id);
      toast(uploaded ? `تکلیف و ${faDigits(uploaded)} پیوست ذخیره شد.` : 'تکلیف ذخیره شد.', 'success');
      closeOverlay($('#hwOverlay'));
      await refreshAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

async function deleteHomework() {
  const ok = await confirmDialog('تکلیفِ این درس در این تاریخ (به‌همراهِ پیوست‌هایش) حذف شود؟', 'حذفِ تکلیف');
  if (!ok) return;
  try {
    await api(`/api/admin/lessons/${state.hwLessonId}/homework`, { method: 'DELETE', body: { hwDate: state.hwDate } });
    toast('تکلیف حذف شد.', 'success');
    closeOverlay($('#hwOverlay'));
    refreshAll();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------- tasks tab ----------
async function submitTask(e) {
  e.preventDefault();
  const payload = {
    kind: $('#taskKind').value,
    title: $('#taskTitle').value.trim(),
    subjectId: $('#taskSubject').value ? Number($('#taskSubject').value) : null,
    description: $('#taskDesc').value.trim(),
    dueAt: taskDueField.getISO(),
    priority: $('#taskPriority').value,
  };
  if (payload.title.length < 2) {
    toast('عنوانِ مهلت را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#taskTitle').focus();
    return;
  }
  if (!payload.dueAt) {
    toast('تاریخ و ساعتِ مهلت را انتخاب کنید.', 'error');
    return;
  }
  const id = $('#taskId').value;
  await withBusy($('#taskSubmit'), async () => {
    try {
      if (id) {
        await api(`/api/admin/tasks/${id}`, { method: 'PUT', body: payload });
        toast('مهلت به‌روزرسانی شد.', 'success');
      } else {
        await api('/api/admin/tasks', { method: 'POST', body: payload });
        toast('مهلتِ جدید ثبت شد.', 'success');
      }
      resetTaskForm();
      refreshAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function resetTaskForm() {
  $('#taskId').value = '';
  $('#taskKind').value = 'research';
  syncChoiceGroup('taskKindOpt', 'taskKind');
  $('#taskPriority').value = 'normal';
  syncChoiceGroup('taskPriorityOpt', 'taskPriority');
  $('#taskTitle').value = '';
  $('#taskDesc').value = '';
  $('#taskSubject').value = '';
  taskDueField.setDefault(); // پیش‌فرض: فردا ساعت ۰۸:۰۰
  $('#taskSubmitText').textContent = 'ثبتِ مهلت';
  $('#taskFormTitle').textContent = 'مهلتِ جدید';
  setFormChip('taskFormChip', 'plus');
}

function editTask(task) {
  // ویرایش از هر کجا (هیرو، تقویم) که شروع شود، فرمِ مهلت‌ها دیده می‌شود
  switchTab('tasks');
  $('#taskId').value = task.id;
  $('#taskKind').value = task.kind || 'research';
  syncChoiceGroup('taskKindOpt', 'taskKind');
  $('#taskPriority').value = task.priority || 'normal';
  syncChoiceGroup('taskPriorityOpt', 'taskPriority');
  $('#taskTitle').value = task.title ?? '';
  $('#taskDesc').value = task.description ?? '';
  if (task.due_at) taskDueField.setISO(task.due_at);
  // درسِ این مهلت اگر دیگر در فهرست نیست، گزینه‌ای موقت می‌گیرد تا انتخاب پاک نشود
  const subj = $('#taskSubject');
  if (task.subject_id != null && ![...subj.options].some((o) => o.value === String(task.subject_id))) {
    subj.append(el('option', { value: String(task.subject_id), text: `${task.subject_name || 'درس'} (از فهرستِ درس‌ها حذف شده)` }));
  }
  subj.value = task.subject_id == null ? '' : String(task.subject_id);
  $('#taskSubmitText').textContent = 'به‌روزرسانیِ مهلت';
  $('#taskFormTitle').textContent = 'ویرایشِ مهلت';
  setFormChip('taskFormChip', 'edit');
  scrollToUnderTabs($('#taskForm'));
  $('#taskTitle').focus({ preventScroll: true });
}

async function deleteTask(task) {
  const ok = await confirmDialog(`مهلتِ «${task.title}» حذف شود؟`, 'حذفِ مهلت');
  if (!ok) return;
  try {
    await api(`/api/admin/tasks/${task.id}`, { method: 'DELETE' });
    toast('مهلت حذف شد.', 'success');
    if (String($('#taskId').value) === String(task.id)) resetTaskForm();
    refreshAll();
  } catch (err) { toast(err.message, 'error'); }
}

async function archiveTask(task, btn) {
  await withBusy(btn, async () => {
    try {
      await api(`/api/admin/tasks/${task.id}/archive`, { method: 'POST' });
      toast(task.archived ? 'مهلت از آرشیو برگشت و دوباره برای دانش‌آموزان نمایش داده می‌شود.' : 'مهلت بایگانی شد و از فهرستِ دانش‌آموزان برداشته شد.', 'success');
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// فهرستِ مهلت‌ها به سه گروهِ زمانی + گروهِ جمع‌شونده‌ی گذشته‌ها
function renderTasksTab() {
  const list = $('#tasksList');
  list.textContent = '';
  const all = allTasks();
  if (!all.length) {
    list.append(emptyState('hourglass', 'هنوز مهلتی ثبت نشده است',
      'از فرمِ «مهلتِ جدید»، اولین امتحان، آزمونک یا تحویل را با تاریخِ شمسی ثبت کنید.'));
    setTag('tasksTag', '');
    return;
  }
  const upcoming = all.filter((t) => !isPastTask(t)).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const past = all.filter(isPastTask);
  const groups = [
    ['today', 'alert', 'امروز'],
    ['tomorrow', 'sun', 'فردا'],
    ['later', 'calendar', 'روزهای آینده'],
  ];
  for (const [g, ico, label] of groups) {
    const items = upcoming.filter((t) => {
      const s = countdown(t.due_at).state;
      return g === 'later' ? (s !== 'today' && s !== 'tomorrow') : s === g;
    });
    if (!items.length) continue;
    list.append(el('div', { class: 'list-group' },
      el('div', { class: 'list-group__head' }, icon(ico), label, el('span', { class: 'list-group__count', text: faDigits(items.length) })),
      el('div', { class: 'admin-list' }, ...items.map(taskRow))));
  }
  if (!upcoming.length) {
    list.append(el('p', { class: 'admin-note', text: 'مهلتِ فعالی برای روزهای پیشِ رو نیست؛ مواردِ گذشته در پایین جمع شده‌اند.' }));
  }
  if (past.length) {
    list.append(el('details', { class: 'fold' },
      el('summary', {}, icon('archive'), `گذشته و بایگانی‌شده (${faDigits(past.length)})`, icon('chevron-down', 'fold__chev')),
      el('div', { class: 'fold__body admin-list' }, ...past.map(taskRow))));
  }
  setTag('tasksTag', `${faDigits(state.tasks.active.length)} مهلتِ فعال`);
}

// برچسبِ فارسیِ حوزه‌های دسترسیِ کلید
const API_SCOPE_FA = { read: 'فقط خواندن', write: 'نوشتن' };

// ---------- API keys tab (کلیدهای بیرونی: ربات تلگرام و…) ----------
// فهرستِ کلیدها سه حالت دارد: در حال خواندن، خطا (با دکمه‌ی تلاشِ دوباره) و فهرستِ واقعی
function renderApiKeysTab() {
  const list = $('#apiKeysList');
  if (!list) return;
  list.textContent = '';
  const keys = state.apiKeys;
  if (!keys) {
    if (state.apiKeysError) {
      list.append(emptyState('alert', 'فهرستِ کلیدها خوانده نشد', state.apiKeysError,
        el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => refreshApiKeys().catch(() => {}) },
          icon('refresh'), el('span', { text: 'تلاشِ دوباره' }))));
    } else {
      list.append(el('p', { class: 'admin-note', text: 'در حال خواندنِ کلیدها…' }));
    }
    setTag('apiKeysTag', '');
    return;
  }
  // فهرستِ قبلی هست ولی بازخوانی شکست خورده: همان می‌ماند و فقط یک یادآوری بالایش می‌آید
  if (state.apiKeysError) {
    list.append(el('p', { class: 'admin-note', text: `فهرست تازه نشد: ${state.apiKeysError}` }));
  }
  if (!keys.length) {
    list.append(emptyState('key', 'هنوز کلیدی ساخته نشده است',
      'برای وصل‌کردنِ ربات یا برنامه‌ی بیرونی، از فرمِ «ساختِ کلیدِ جدید» بالای همین تب یک کلید بسازید.'));
    setTag('apiKeysTag', '');
    return;
  }
  const activeN = keys.filter((k) => k.active).length;
  list.append(...keys.map(apiKeyRow));
  setTag('apiKeysTag', `${faDigits(activeN)} از ${faDigits(keys.length)} فعال`);
}

async function refreshApiKeys() {
  try {
    const res = await api('/api/v1/keys');
    state.apiKeys = res.keys ?? [];
    state.apiKeysError = null;
  } catch (err) {
    // فهرستِ قبلی (اگر هست) می‌ماند تا یک خطِ شبکه، فهرستِ کلیدها «خالی» نشان ندهد
    state.apiKeysError = err.message;
  }
  renderApiKeysTab();
}

async function submitApiKeyForm(e) {
  e.preventDefault();
  const label = $('#apiKeyLabel').value.trim();
  if (label.length < 2) {
    toast('نامِ کلید را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#apiKeyLabel').focus();
    return;
  }
  const scopes = $('#apiKeyScopes').value.split(',');
  await withBusy(e.currentTarget.querySelector('button[type="submit"]'), async () => {
    try {
      const res = await api('/api/v1/keys', { method: 'POST', body: { label, scopes } });
      $('#apiKeyLabel').value = '';
      showNewApiKey(res.key);
      toast('کلیدِ API ساخته شد.', 'success');
      await refreshApiKeys();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function toggleApiKey(k, btn) {
  await withBusy(btn, async () => {
    try {
      await api(`/api/v1/keys/${k.id}/toggle`, { method: 'POST' });
      toast(k.active ? `کلیدِ «${k.label}» از کار افتاد؛ برنامه‌ای که با آن وصل شده دیگر دسترسی ندارد.` : `کلیدِ «${k.label}» دوباره فعال شد.`, 'success');
      await refreshApiKeys();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function deleteApiKey(k) {
  const ok = await confirmDialog(`کلیدِ «${k.label}» حذف شود؟ برنامه‌ای که با آن وصل شده از کار می‌افتد.`, 'حذفِ کلید');
  if (!ok) return;
  try {
    await api(`/api/v1/keys/${k.id}`, { method: 'DELETE' });
    toast('کلید حذف شد.', 'success');
    await refreshApiKeys();
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- announcements tab ----------
async function submitAnn(e) {
  e.preventDefault();
  const id = $('#annId').value;
  const payload = {
    title: $('#annTitle').value.trim(),
    body: $('#annBody').value.trim(),
    pinned: $('#annPinned').checked,
  };
  if (payload.title.length < 2) {
    toast('عنوانِ اطلاعیه را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#annTitle').focus();
    return;
  }
  if (payload.body.length < 2) {
    toast('متنِ اطلاعیه را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#annBody').focus();
    return;
  }
  await withBusy($('#annSubmit'), async () => {
    try {
      if (id) {
        await api(`/api/admin/announcements/${id}`, { method: 'PUT', body: payload });
        toast('اطلاعیه به‌روزرسانی شد.', 'success');
      } else {
        await api('/api/admin/announcements', { method: 'POST', body: payload });
        toast('اطلاعیه برای کلاس منتشر شد.', 'success');
      }
      resetAnnForm();
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

function resetAnnForm() {
  $('#annId').value = '';
  $('#annTitle').value = '';
  $('#annBody').value = '';
  $('#annPinned').checked = false;
  $('#annSubmitText').textContent = 'انتشار';
  $('#annFormTitle').textContent = 'اطلاعیه‌ی جدید';
  setFormChip('annFormChip', 'plus');
}

function editAnn(ann) {
  switchTab('announcements');
  $('#annId').value = String(ann.id);
  $('#annTitle').value = ann.title ?? '';
  $('#annBody').value = ann.body ?? '';
  $('#annPinned').checked = Boolean(ann.pinned);
  $('#annSubmitText').textContent = 'به‌روزرسانیِ اطلاعیه';
  $('#annFormTitle').textContent = 'ویرایشِ اطلاعیه';
  setFormChip('annFormChip', 'edit');
  scrollToUnderTabs($('#annForm'));
  $('#annTitle').focus({ preventScroll: true });
}

async function deleteAnn(ann) {
  const ok = await confirmDialog(`اطلاعیه‌ی «${ann.title}» حذف شود؟ دانش‌آموزان دیگر آن را نمی‌بینند.`, 'حذفِ اطلاعیه');
  if (!ok) return;
  try {
    await api(`/api/admin/announcements/${ann.id}`, { method: 'DELETE' });
    toast('اطلاعیه حذف شد.', 'success');
    if ($('#annId').value === String(ann.id)) resetAnnForm();
    refreshAll();
  } catch (err) { toast(err.message, 'error'); }
}

function renderAnnsTab() {
  const list = $('#annsList');
  if (!list) return;
  list.textContent = '';
  const anns = state.announcements;
  if (!anns.length) {
    list.append(emptyState('megaphone', 'هنوز اطلاعیه‌ای منتشر نشده است',
      'از فرمِ بالای همین تب، اولین اطلاعیه را بنویسید و منتشر کنید.'));
    setTag('annsTag', '');
    return;
  }
  list.append(...anns.map(annRow));
  const pinnedN = anns.filter((a) => a.pinned).length;
  setTag('annsTag', `${faDigits(anns.length)} اطلاعیه${pinnedN ? ` · ${faDigits(pinnedN)} سنجاق‌شده` : ''}`);
}

// ---------- handouts tab ----------
function renderHandoutsTab() {
  const list = $('#handoutsList');
  if (!list) return;
  list.textContent = '';
  const hs = state.handouts;
  if (!hs.length) {
    list.append(emptyState('book', 'هنوز جزوه یا تمرینی بارگذاری نشده است',
      'از فرمِ بالای همین تب، فایلِ جزوه را همراهِ یک عنوان اضافه کنید؛ دانش‌آموزان آن را در بخشِ جزوه‌ها می‌بینند.'));
    setTag('handoutsTag', '');
  } else {
    list.append(...hs.map(handoutRow));
    const files = hs.reduce((n, h) => n + (h.attachment_count || 0), 0);
    setTag('handoutsTag', `${faDigits(hs.length)} جزوه · ${faDigits(files)} فایل`);
  }
  fillHandoutSubjectOptions();
}

function fillHandoutSubjectOptions() {
  const sel = $('#handoutSubject');
  const cur = sel.value;
  sel.textContent = '';
  sel.append(el('option', { value: '', text: '— بدون درس —' }));
  for (const s of state.subjects) {
    sel.append(el('option', { value: String(s.id), text: s.name }));
  }
  if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
}

function renderHandoutPending() {
  renderFileChips($('#handoutUploadRow'), state.pendingHandoutFiles, (i) => {
    state.pendingHandoutFiles.splice(i, 1);
    renderHandoutPending();
  });
}

// فایل‌های موجودِ جزوه‌ی در حالِ ویرایش؛ با حذفِ هر فایل، فهرستِ جزوه‌ها هم تازه می‌شود
function renderHandoutExisting(files) {
  const list = $('#handoutExistingFiles');
  if (!list) return;
  list.textContent = '';
  if (!files.length) {
    list.append(el('p', { class: 'field__hint' }, icon('paperclip'), 'هنوز فایلی برای این جزوه بارگذاری نشده است.'));
    return;
  }
  for (const f of files) {
    list.append(fileRow(f, (x) => {
      const rest = files.filter((y) => y !== x);
      renderHandoutExisting(rest);
      const h = state.handouts.find((y) => y.id === Number($('#handoutId').value));
      if (h) { h.attachments = rest; h.attachment_count = rest.length; }
      renderHandoutsTab();
    }));
  }
}

function resetHandoutForm() {
  $('#handoutId').value = '';
  $('#handoutTitle').value = '';
  $('#handoutDesc').value = '';
  $('#handoutSubject').value = '';
  $('#handoutFormTitle').textContent = 'جزوه‌ی جدید';
  $('#handoutSubmitText').textContent = 'ذخیره‌ی جزوه';
  setFormChip('handoutFormChip', 'plus');
  state.pendingHandoutFiles.splice(0);
  renderHandoutPending();
  $('#handoutExistingFiles').textContent = '';
}

function editHandout(h) {
  // ویرایش از فهرست: اول تب مطمئن باز می‌شود، بعد فرم پر می‌شود
  switchTab('handouts');
  $('#handoutId').value = String(h.id);
  $('#handoutTitle').value = h.title ?? '';
  $('#handoutDesc').value = h.description || '';
  const sel = $('#handoutSubject');
  // درسِ این جزوه اگر دیگر در فهرستِ درس‌ها نیست، گزینه‌ای موقت می‌گیرد تا انتخاب پاک نشود
  if (h.subject_id != null && ![...sel.options].some((o) => o.value === String(h.subject_id))) {
    sel.append(el('option', { value: String(h.subject_id), text: `${h.subject_name || 'درس'} (از فهرستِ درس‌ها حذف شده)` }));
  }
  sel.value = h.subject_id == null ? '' : String(h.subject_id);
  $('#handoutFormTitle').textContent = 'ویرایشِ جزوه';
  $('#handoutSubmitText').textContent = 'به‌روزرسانیِ جزوه';
  setFormChip('handoutFormChip', 'edit');
  state.pendingHandoutFiles.splice(0);
  renderHandoutPending();
  renderHandoutExisting(h.attachments ?? []);
  scrollToUnderTabs($('#handoutForm'));
  $('#handoutTitle').focus({ preventScroll: true });
}

async function submitHandout(e) {
  e.preventDefault();
  const title = $('#handoutTitle').value.trim();
  if (title.length < 2) {
    toast('عنوانِ جزوه را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#handoutTitle').focus();
    return;
  }
  const payload = {
    title,
    description: $('#handoutDesc').value.trim(),
    subjectId: $('#handoutSubject').value || null,
  };
  const editing = Boolean($('#handoutId').value);
  await withBusy($('#handoutSubmit'), async () => {
    try {
      let id = Number($('#handoutId').value);
      if (id) {
        await api(`/api/admin/handouts/${id}`, { method: 'PUT', body: payload });
      } else {
        id = (await api('/api/admin/handouts', { method: 'POST', body: payload })).id;
      }
      const uploaded = await uploadFilesWithProgress(state.pendingHandoutFiles.splice(0), 'handout', id);
      toast(uploaded
        ? `جزوه و ${faDigits(uploaded)} فایل ذخیره شد.`
        : editing ? 'جزوه به‌روزرسانی شد.' : 'جزوه ذخیره شد.', 'success');
      resetHandoutForm();
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function deleteHandout(h) {
  const ok = await confirmDialog(`جزوه‌ی «${h.title}» و همه‌ی فایل‌هایش حذف شوند؟`, 'حذفِ جزوه');
  if (!ok) return;
  try {
    await api(`/api/admin/handouts/${h.id}`, { method: 'DELETE' });
    toast('جزوه حذف شد.', 'success');
    if ($('#handoutId').value === String(h.id)) resetHandoutForm();
    refreshAll();
  } catch (err) { toast(err.message, 'error'); }
}

// ---------- subjects tab ----------
async function submitSubject(e) {
  e.preventDefault();
  const name = $('#subjectName').value.trim();
  if (name.length < 2) {
    toast('نامِ درس را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#subjectName').focus();
    return;
  }
  const colorKey = $('#subjectColor').value;
  await withBusy(e.currentTarget.querySelector('button[type="submit"]'), async () => {
    try {
      await api('/api/admin/subjects', { method: 'POST', body: { name, colorKey } });
      toast(`درسِ «${name}» اضافه شد.`, 'success');
      $('#subjectName').value = '';
      syncSubjectPreview();
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

function renderSubjectsTab() {
  const list = $('#subjectsList');
  if (!list) return;
  list.textContent = '';
  const subs = state.subjects;
  if (!subs.length) {
    list.append(emptyState('layers', 'هنوز درسی تعریف نشده است',
      'از فرمِ بالای همین تب، درس‌های کلاس را یکی‌یکی با رنگِ دلخواه اضافه کنید.'));
    setTag('subjectsTag', '');
    syncSubjectPreview();
    return;
  }
  // شمارِ زنگِ هر درس در هفته‌ی در حال مرور (همان هفته‌ای که تب «برنامه» نشان می‌دهد)؛
  // زنگِ گردشی به هر دو درسش شمرده می‌شود
  const perSubject = new Map();
  for (let d = 0; d < 7; d++) {
    for (const l of state.scheduleDays[d] || []) {
      for (const sid of [l.subject_id, l.alt_subject_id]) {
        if (sid != null) perSubject.set(String(sid), (perSubject.get(String(sid)) ?? 0) + 1);
      }
    }
  }
  list.append(...subs.map((s) => {
    const n = perSubject.get(String(s.id)) ?? 0;
    return el('div', { class: `subject-card ${subjectClass(s.colorKey)}` },
      el('span', { class: 'subject-card__swatch' }, icon('book')),
      el('span', { class: 'subject-card__text' },
        el('span', { class: 'subject-card__name', text: s.name }),
        el('span', { class: 'subject-card__meta', text: n ? `${faDigits(n)} زنگ در هفته` : 'در برنامه‌ی این هفته نیست' })));
  }));
  setTag('subjectsTag', `${faDigits(subs.length)} درس`);
  syncSubjectPreview();
}

// ---------- settings tab: زنگ‌های گردشی ----------
// فهرست زنگ‌های گردشی + درسِ واقعیِ همین هفته + وضعیتِ مبنای چرخش
function renderRotationCard() {
  const box = $('#rotationList');
  if (!box) return;
  const anchor = state.settings.rotation_anchor || null;
  const parity = weekParity(Date.now(), anchor); // 'main' | 'alt' | null
  const slots = [];
  for (let d = 0; d < 7; d++) {
    for (const l of state.scheduleDays[d] || []) if (l.alt_subject_name) slots.push(l);
  }
  box.textContent = '';
  if (!slots.length) {
    box.append(emptyState('repeat', 'هنوز زنگِ گردشی‌ای تنظیم نشده است',
      'در تب «برنامه»، درسِ دومِ خانه‌ی موردنظر را از فهرستِ «گردشی» انتخاب کنید؛ آن زنگ از آن پس هفته‌به‌هفته بین دو درس می‌چرخد.'));
  } else {
    for (const l of slots) {
      const useAlt = parity === 'alt';
      const nowId = useAlt ? l.alt_subject_id : l.subject_id;
      const cls = subjectClass(subjectOf(nowId)?.colorKey);
      box.append(el('div', { class: `rot-row${cls ? ` ${cls}` : ''}` },
        el('span', { class: 'rot-row__day' }, icon('calendar'), WEEK_DAY_NAMES[l.day]),
        el('span', { class: 'rot-pair' },
          el('span', { class: 'rot-pair__now', text: useAlt ? l.alt_subject_name : l.subject_name }),
          el('span', { class: 'rot-pair__i' }, icon('repeat')),
          el('span', { class: 'rot-pair__next', text: useAlt ? l.subject_name : l.alt_subject_name })),
        el('span', { class: 'rot-row__time', text: `زنگِ ${faDigits(l.period)} · ${faDigits(l.start_time)}–${faDigits(l.end_time)}` })));
    }
  }
  // تا وقتی مبنا ساخته نشود، همه‌ی هفته‌ها درسِ اصلی را نشان می‌دهند (خطرناک نیست، ولی باید روشن باشد)
  const st = $('#rotationStatus');
  if (st) {
    st.className = `status-note ${anchor ? 'status-note--saved' : ''}`;
    st.textContent = anchor
      ? `مبنای چرخش تنظیم است — این هفته: درسِ ${parity === 'alt' ? 'گردشی' : 'اصلی'}، هفته‌ی بعد: درسِ ${parity === 'alt' ? 'اصلی' : 'گردشی'}.`
      : 'مبنای چرخش هنوز تنظیم نشده؛ همه‌ی هفته‌ها فعلاً درسِ اصلی را نشان می‌دهند. با اولین «جابه‌جاییِ هفته‌ی فعلی» مبنا ساخته می‌شود.';
  }
  const flip = $('#rotationFlip');
  if (flip) flip.disabled = !slots.length;
}

async function flipRotation() {
  await withBusy($('#rotationFlip'), async () => {
    try {
      const res = await api('/api/admin/rotation', { method: 'PUT', body: { mode: 'flip' } });
      state.settings.rotation_anchor = res.anchor;
      toast('چرخشِ هفته‌ی جاری جابه‌جا شد؛ زنگ‌های گردشی از این پس درسِ دیگر را نشان می‌دهند.', 'success');
      refreshAll();
    } catch (err) { toast(err.message, 'error'); }
  });
}

function formatSizeFa(bytes) {
  if (bytes >= 1_048_576) return `${faDigits((bytes / 1_048_576).toFixed(1))} مگابایت`;
  if (bytes >= 1024) return `${faDigits(Math.round(bytes / 1024))} کیلوبایت`;
  return `${faDigits(bytes)} بایت`;
}

// فرمِ «ظاهرِ سایت» فقط وقتی از سرور پر می‌شود که مدیر وسطِ تایپ نباشد:
// هر فهرست با آخرین مقداری که خودمان در آن نوشته‌ایم مقایسه می‌شود
function fillSettingsForm() {
  for (const [id, key] of Object.entries(SETTINGS_FIELDS)) {
    const input = document.getElementById(id);
    if (!input) continue;
    const serverValue = state.settings[key] || '';
    if (input.value.trim() === (settingsFilled[id] ?? '')) {
      input.value = serverValue;
      settingsFilled[id] = serverValue;
    }
  }
}

/** به‌روزرسانی UI از روی state.tg: وضعیت + برچسب سقف فایل‌ها */
function updateTgUi() {
  const st = state.tg || { configured: false };
  const chatInput = $('#tgChat');
  if (chatInput && st.chatId && !chatInput.value) chatInput.value = st.chatId;
  const banner = $('#tgStatus');
  if (banner) {
    const ok = st.configured && Boolean(st.bot);
    banner.className = `status-banner ${ok ? 'status-banner--ok' : st.configured ? 'status-banner--warn' : 'status-banner--off'}`;
    banner.textContent = '';
    const text = el('span', { class: 'status-banner__text' });
    if (ok) {
      text.append(el('b', { text: 'انبارِ تلگرام فعال است' }), `بات @${st.bot} (توکن ${st.maskedToken}) — سقفِ هر فایل ۲۰ مگابایت.`);
    } else if (st.configured) {
      text.append(el('b', { text: 'توکن ذخیره شده ولی بات پاسخ نداد' }), 'دوباره «تستِ اتصال» را بزنید یا توکن را بررسی کنید.');
    } else {
      text.append(el('b', { text: 'انبارِ تلگرام غیرفعال است' }), 'فایل‌ها در دیتابیسِ سایت ذخیره می‌شوند (سقفِ هر فایل ۱٫۵ مگابایت).');
    }
    banner.append(el('span', { class: 'status-banner__icon' }, icon(ok ? 'check-circle' : st.configured ? 'alert' : 'cloud')), text);
  }
  // «هر فایل تا …» / «سقفِ هر فایل: …» در فرمِ تکلیف و جزوه
  const limit = st.configured ? '۲۰ مگابایت (انبارِ تلگرام)' : '۱٫۵ مگابایت';
  const hw = $('#hwLimitNote');
  if (hw) hw.textContent = limit;
  const hlimit = $('#handoutLimitNote');
  if (hlimit) hlimit.textContent = limit;
}

/** وضعیت انبار تلگرام: دریافت + به‌روزرسانی UI */
async function loadTgStatus() {
  try {
    state.tg = await api('/api/admin/telegram');
  } catch { /* آفلاین/بدون نشست — بی‌صدا */ }
  updateTgUi();
}

async function submitTgForm(e) {
  e.preventDefault();
  const body = {};
  const token = $('#tgToken').value.trim();
  const chat = $('#tgChat').value.trim();
  if (token) body.tg_bot_token = token;
  if (chat !== '') body.tg_chat_id = chat;
  if (!Object.keys(body).length) { toast('چیزی برای ذخیره نیست.', 'info'); return; }
  await withBusy(e.currentTarget.querySelector('button[type="submit"]'), async () => {
    try {
      await api('/api/admin/settings', { method: 'PUT', body });
      toast('تنظیماتِ انبار ذخیره شد.', 'success');
      $('#tgToken').value = '';
      await loadTgStatus();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function tgDiscover(btn) {
  await withBusy(btn, async () => {
    try {
      // توکن خالی → سرور از توکنِ ذخیره‌شده استفاده می‌کند
      const st = await api('/api/admin/telegram/chatid', { method: 'POST', body: { token: $('#tgToken').value.trim() } });
      $('#tgChat').value = st.chatId;
      toast(`شناسه‌ی چت پیدا شد: ${st.chatId} — برای ثبت، «ذخیره» را بزنید.`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function tgDisable(btn) {
  if (!state.tg?.configured) {
    toast('انبارِ تلگرام از قبل غیرفعال است.', 'info');
    return;
  }
  const ok = await confirmDialog('انبارِ فایلِ تلگرام غیرفعال شود؟ پیوست‌های تازه از این به بعد در دیتابیسِ سایت ذخیره می‌شوند (سقفِ هر فایل ۱٫۵ مگابایت)؛ فایل‌های قبلی دست‌نخورده می‌مانند.', 'غیرفعال‌کردنِ انبار');
  if (!ok) return;
  await withBusy(btn, async () => {
    try {
      await api('/api/admin/settings', { method: 'PUT', body: { tg_bot_token: '', tg_chat_id: '' } });
      toast('انبارِ تلگرام غیرفعال شد — پیوست‌ها از این به بعد در دیتابیس ذخیره می‌شوند.', 'success');
      $('#tgToken').value = '';
      $('#tgChat').value = '';
      await loadTgStatus();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function tgTest(btn) {
  await withBusy(btn, async () => {
    try {
      const r = await api('/api/admin/telegram/test', { method: 'POST', body: {} });
      toast(`اتصال برقرار است — بات @${r.bot} پیامِ آزمایشی را گرفت.`, 'success');
      await loadTgStatus();
    } catch (err) { toast(err.message, 'error'); }
  });
}

async function submitSettings(e) {
  e.preventDefault();
  const values = {};
  for (const [id, key] of Object.entries(SETTINGS_FIELDS)) values[key] = document.getElementById(id).value.trim();
  if (values.class_name.length < 2) {
    toast('نامِ کلاس را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#setClassName').focus();
    return;
  }
  if (values.welcome_message.length < 2) {
    toast('پیامِ خوش‌آمد را بنویسید (دستِ کم ۲ نویسه).', 'error');
    $('#setWelcome').focus();
    return;
  }
  await withBusy(e.currentTarget.querySelector('button[type="submit"]'), async () => {
    try {
      await api('/api/admin/settings', { method: 'PUT', body: values });
      Object.assign(state.settings, values);
      // مقدارِ ذخیره‌شده = «آخرین مقداری که خودمان نوشته‌ایم»؛ بازخوانیِ بعدی وسطِ تایپِ بعدی نمی‌پرد
      for (const [id, key] of Object.entries(SETTINGS_FIELDS)) {
        settingsFilled[id] = values[key];
        document.getElementById(id).value = values[key];
      }
      toast('تنظیمات ذخیره شد.', 'success');
      renderAdminStats();
      renderRotationCard();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// ---------- calendar tab (monthly) ----------
// مدیر می‌تواند هر ماه شمسی را ببیند و برای هر روز مهلت/امتحان ثبت کند.
const cal = {
  jy: 0, jm: 0,   // ماه در حال نمایش
};

function jalaliMonthLength(jy, jm) {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  // اسفند: کبیسه؟ — سال کبیسه جلالی اگر باقیمانده سال به ۳۳ در این مجموعه باشد
  const remainders = [1, 5, 9, 13, 17, 22, 26, 30];
  return remainders.includes(jy % 33) ? 30 : 29;
}

function initCalendar() {
  const { jy, jm } = todayJalali(); // امروزِ تهران — مستقل از منطقه‌ی زمانی مرورگر
  cal.jy = jy; cal.jm = jm;
  $('#calPrev').addEventListener('click', () => {
    cal.jm -= 1;
    if (cal.jm < 1) { cal.jm = 12; cal.jy -= 1; }
    renderCalendar();
  });
  $('#calNext').addEventListener('click', () => {
    cal.jm += 1;
    if (cal.jm > 12) { cal.jm = 1; cal.jy += 1; }
    renderCalendar();
  });
  $('#calToday').addEventListener('click', () => {
    const t = todayJalali();
    cal.jy = t.jy; cal.jm = t.jm;
    renderCalendar();
  });
}

/** مهلت‌های یک روز مشخص (به وقت تهران) */
function tasksOnJalaliDay(jy, jm, jd) {
  // از fromJalali نونِ روز محلی می‌سازیم؛ بازه تهران روز = [03:30 UTC, +24h]
  const local = fromJalali(jy, jm, jd);         // نون محلی
  const startUtc = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) - 3.5 * 3600_000;
  const endUtc = startUtc + 86_400_000;
  const all = [...state.tasks.active, ...state.tasks.expired];
  return all.filter((t) => {
    const ts = new Date(t.due_at).getTime();
    return ts >= startUtc && ts < endUtc;
  });
}

// مدیر هر ماه شمسی را می‌بیند و برای هر روز، زنگ‌ها/تکالیف/مهلت‌ها را مرور یا مهلت ثبت می‌کند.
function renderCalendar() {
  const title = $('#calTitle');
  if (title) title.textContent = `${JALALI_MONTHS[cal.jm - 1]} ${faDigits(cal.jy)}`;
  const cells = $('#calGrid');
  if (!cells) return;
  cells.textContent = '';

  const today = todayJalali();
  const monthLen = jalaliMonthLength(cal.jy, cal.jm);
  const first = fromJalali(cal.jy, cal.jm, 1);
  const firstDow = iranDayIndex(first); // 0=شنبه
  const monthName = JALALI_MONTHS[cal.jm - 1];

  // خانه‌های خالی پیش از روزِ اولِ ماه
  for (let i = 0; i < firstDow; i++) cells.append(el('div', { class: 'cal-cell cal-cell--pad' }));

  for (let jd = 1; jd <= monthLen; jd++) {
    const isToday = today.jy === cal.jy && today.jm === cal.jm && today.jd === jd;
    const date = fromJalali(cal.jy, cal.jm, jd);
    const dayIdx = iranDayIndex(date);
    const isOff = dayIdx === 5 || dayIdx === 6;
    const dayTasks = tasksOnJalaliDay(cal.jy, cal.jm, jd);
    const nLessons = periodsPerDay(dayIdx);
    // تاریخِ این روز از اجزای محلی ساخته می‌شود تا با منطقه‌ی زمانیِ مرورگر جابه‌جا نشود
    const dateISO = localYMD(date);
    const dayHW = nLessons
      ? (state.scheduleDays[dayIdx] || []).filter((l) => l.period <= nLessons)
          .reduce((n, l) => n + (l.hwByDate?.[dateISO] ? 1 : 0), 0)
      : 0;

    const parts = [`${WEEK_DAY_NAMES[dayIdx]} ${faDigits(jd)} ${monthName}`];
    if (nLessons) parts.push(`${faDigits(nLessons)} زنگ`);
    if (dayHW) parts.push(`${faDigits(dayHW)} تکلیف`);
    if (dayTasks.length) parts.push(`${faDigits(dayTasks.length)} مهلت`);
    const cell = el('button', {
      class: `cal-cell${isToday ? ' cal-cell--today' : ''}${isOff ? ' cal-cell--off' : ''}`,
      type: 'button',
      'aria-label': parts.join('، '),
      onclick: () => openCalDay(cal.jy, cal.jm, jd),
    },
    el('span', { class: 'cal-cell__num', text: faDigits(jd) }),
    el('span', { class: 'cal-cell__dots' },
      nLessons ? el('i', { class: 'cal-dot cal-dot--lesson', title: `${faDigits(nLessons)} زنگِ کلاس` }) : null,
      dayHW ? el('i', { class: 'cal-dot cal-dot--hw', title: `${faDigits(dayHW)} تکلیف در این روز` }) : null,
      ...dayTasks.slice(0, 3).map((t) => el('i', {
        class: `cal-dot cal-dot--task${t.priority === 'high' ? ' cal-dot--high' : ''}`,
        title: `${KIND_LABELS[t.kind] || t.kind}: ${t.title}`,
      })),
      dayTasks.length > 3 ? el('i', { class: 'cal-dot cal-dot--more', title: `${faDigits(dayTasks.length - 3)} موردِ دیگر` }) : null));
    cells.append(cell);
  }

  // «این ماه» فقط وقتی کار دارد که ماهِ نمایش‌داده‌شده، ماهِ جاری نیست
  const todayBtn = $('#calToday');
  if (todayBtn) todayBtn.disabled = today.jy === cal.jy && today.jm === cal.jm;

  // فهرستِ مهلت‌های ماه
  const list = $('#calMonthTasks');
  if (list) {
    list.textContent = '';
    const all = allTasks()
      .filter((t) => {
        const d = toJalali(new Date(new Date(t.due_at).getTime() + 3.5 * 3600_000));
        return d.jy === cal.jy && d.jm === cal.jm;
      })
      .sort((a, b) => a.due_at.localeCompare(b.due_at));
    if (!all.length) {
      list.append(emptyState('hourglass', `در ${monthName} مهلتی ثبت نشده است`,
        'روی یک روزِ تقویم بزنید و از پنجره‌ی همان روز، سریع یک مهلت اضافه کنید.'));
    } else {
      list.append(...all.map((t) => taskRow(t)));
    }
    setTag('calTasksTag', all.length ? `${faDigits(all.length)} مهلت در ${monthName}` : '');
  }
}

/** شیت جزئیات یک روز: زنگ‌ها + مهلت‌ها + افزودن سریع مهلت */
function openCalDay(jy, jm, jd) {
  const date = fromJalali(jy, jm, jd);
  const dayIdx = iranDayIndex(date);
  const dayISO = localYMD(date);
  state.calDateISO = dayISO;
  const monthName = JALALI_MONTHS[jm - 1];
  $('#dayTitle').textContent = `${WEEK_DAY_NAMES[dayIdx]} ${faDigits(jd)} ${monthName} ${faDigits(jy)}`;
  const body = $('#dayBody');
  body.textContent = '';

  const nP = periodsPerDay(dayIdx);
  const lessons = (state.scheduleDays[dayIdx] || []).filter((l) => l.period <= (nP || 12));
  const dayTasks = tasksOnJalaliDay(jy, jm, jd);
  const hwN = lessons.filter((l) => l.hwByDate?.[dayISO]).length;
  const summary = [
    lessons.length ? `${faDigits(lessons.length)} زنگ` : 'بدون کلاس',
    hwN ? `${faDigits(hwN)} تکلیف` : null,
    dayTasks.length ? `${faDigits(dayTasks.length)} مهلت` : null,
  ].filter(Boolean);
  $('#daySub').textContent = summary.join(' · ');

  const wrap = el('div', { class: 'detail-lesson' });

  // زنگ‌های روز — برای زنگِ گردشی، درسِ واقعیِ همین هفته (نه همیشه «این هفته»)
  const lessonsBlock = daySection('calendar', `زنگ‌های این روز (${faDigits(lessons.length)})`);
  if (!lessons.length) {
    lessonsBlock.append(el('p', { class: 'detail-block__text detail-block__text--muted', text: 'این روز کلاسی ندارد (تعطیل یا بدون زنگ).' }));
  } else {
    const useAlt = weekParity(date.getTime(), state.settings.rotation_anchor) === 'alt';
    const list = el('div', { class: 'cal-day-lessons' });
    for (const l of lessons) {
      const rotating = Boolean(l.alt_subject_name);
      const name = rotating ? (useAlt ? l.alt_subject_name : l.subject_name) : l.subject_name;
      const nowId = rotating ? (useAlt ? l.alt_subject_id : l.subject_id) : l.subject_id;
      const cls = subjectClass(subjectOf(nowId)?.colorKey);
      const hw = l.hwByDate?.[dayISO];
      list.append(el('div', { class: `cal-day-lesson${cls ? ` ${cls}` : ''}` },
        el('span', { class: 'cal-day-lesson__p', text: faDigits(l.period) }),
        el('span', { class: 'cal-day-lesson__main' },
          el('span', { class: 'cal-day-lesson__name' },
            name,
            rotating ? el('span', { class: 'rotating-tag', text: 'گردشی' }) : null),
          el('span', { class: 'cal-day-lesson__time', text: `${faDigits(l.start_time)}–${faDigits(l.end_time)}${rotating ? ` · هفته‌ی بعد: ${useAlt ? l.subject_name : l.alt_subject_name}` : ''}` })),
        hw ? el('span', { class: 'cal-day-lesson__hw' }, icon('clipboard'), el('span', { text: hw.title })) : null,
        rowButton(hw ? 'edit' : 'plus', hw ? 'ویرایشِ تکلیفِ این روز' : 'ثبتِ تکلیف برای این روز',
          () => { closeOverlay($('#dayOverlay')); openHwEditor(l, dayISO); })));
    }
    lessonsBlock.append(list);
  }
  wrap.append(lessonsBlock);

  // مهلت‌های همین روز؛ ویرایش/حذف از اینجا اول شیت را می‌بندد تا فرمِ مهلت‌ها زیرِ آن پنهان نماند
  const tasksBlock = daySection('hourglass', `مهلت‌های این روز (${faDigits(dayTasks.length)})`);
  if (!dayTasks.length) {
    tasksBlock.append(el('p', { class: 'detail-block__text detail-block__text--muted', text: 'برای این روز مهلتی ثبت نشده است.' }));
  } else {
    const closeDay = () => closeOverlay($('#dayOverlay'));
    tasksBlock.append(el('div', { class: 'admin-list' }, ...dayTasks.map((t) => taskRow(t, closeDay))));
  }
  wrap.append(tasksBlock);

  // افزودنِ سریعِ مهلت به همین روز
  const kinds = ['exam', 'quiz', 'submission', 'project', 'research', 'presentation'];
  const kindSel = el('select', { class: 'select', id: 'dayQtKind' },
    ...kinds.map((k) => el('option', { value: k, text: KIND_LABELS[k] })));
  const subjSel = el('select', { class: 'select', id: 'dayQtSubject' },
    el('option', { value: '', text: '— بدون درس —' }),
    ...state.subjects.map((s) => el('option', { value: String(s.id), text: s.name })));
  const prioSel = el('select', { class: 'select', id: 'dayQtPriority' },
    el('option', { value: 'low', text: 'کم' }),
    el('option', { value: 'normal', text: 'معمولی', selected: '' }),
    el('option', { value: 'high', text: 'مهم' }));
  const titleIn = el('input', { class: 'input', id: 'dayQtTitle', maxlength: '200', placeholder: 'مثلاً: امتحانِ فصل ۳' });
  const timeIn = el('input', { class: 'input input--time', id: 'dayQtTime', type: 'time', value: '08:00' });
  const submit = el('button', { class: 'btn btn--primary', type: 'submit' }, icon('plus'), el('span', { text: 'افزودنِ مهلت' }));
  const form = el('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const title = titleIn.value.trim();
      if (title.length < 2) {
        toast('عنوانِ مهلت را بنویسید (دستِ کم ۲ نویسه).', 'error');
        titleIn.focus();
        return;
      }
      // ساعتِ انتخابی به وقتِ تهران فرض می‌شود؛ تاریخ همان این روز است
      const utc = new Date(new Date(`${dayISO}T${timeIn.value || '08:00'}:00Z`).getTime() - 3.5 * 3600_000);
      await withBusy(submit, async () => {
        try {
          await api('/api/admin/tasks', {
            method: 'POST',
            body: {
              kind: kindSel.value,
              title,
              subjectId: subjSel.value ? Number(subjSel.value) : null,
              dueAt: utc.toISOString().slice(0, 19) + 'Z',
              priority: prioSel.value,
            },
          });
          toast('مهلت برای این روز ثبت شد.', 'success');
          await refreshAll();
          openCalDay(jy, jm, jd); // شیت با داده‌ی تازه
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  },
  el('div', { class: 'form-grid' },
    el('div', { class: 'field', style: 'grid-column: 1 / -1;' },
      el('label', { class: 'field__label', for: 'dayQtTitle' }, 'عنوان ', el('span', { class: 'field__req', text: '*' })),
      titleIn),
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'dayQtTime', text: 'ساعت (به وقتِ تهران)' }),
      timeIn),
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'dayQtKind', text: 'نوع' }),
      kindSel),
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'dayQtSubject', text: 'درس (اختیاری)' }),
      subjSel),
    el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'dayQtPriority', text: 'اولویت' }),
      prioSel)),
  el('div', { class: 'form-foot' }, submit));
  wrap.append(daySection('plus', 'افزودنِ مهلت به همین روز', form));

  body.append(wrap);
  openOverlay($('#dayOverlay'));
  $('#dayClose').focus();
}

// ---------- ابزارهای مشترکِ رابط (نسخه‌ی ۵) ----------

// دکمه‌ی فقط‌آیکونِ ردیف‌ها با عنوانِ راهنما (دسترس‌پذیر)
function rowButton(ico, title, onClick, extra = '') {
  return el('button', { class: `row-btn${extra ? ` ${extra}` : ''}`, type: 'button', title, 'aria-label': title, onclick: onClick }, icon(ico));
}

// حالتِ «هنوز چیزی ثبت نشده»: کاشیِ آیکون + عنوان + راهنما + دکمه‌ی اختیاری
function emptyState(ico, title, hint, action = null) {
  const box = el('div', { class: 'empty-state' },
    el('span', { class: 'empty-state__icon empty-state__icon--muted' }, icon(ico)),
    el('p', { class: 'empty-state__title', text: title }));
  if (hint) box.append(el('p', { class: 'empty-state__hint', text: hint }));
  if (action) box.append(action);
  return box;
}

// برچسبِ شمارِ کنارِ عنوانِ کارت‌ها؛ وقتی چیزی برای شمردن نیست پنهان می‌شود
function setTag(id, text) {
  const n = document.getElementById(id);
  if (!n) return;
  n.textContent = text || '';
  n.classList.toggle('hidden', !text);
}

// در حینِ یک درخواست دکمه را قفل می‌کند تا با دوبار زدن، چیزی دو بار ثبت نشود
async function withBusy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } finally { if (btn) btn.disabled = false; }
}

// «HH:MM» → دقیقه‌ی شبانه‌روز (مدتِ زنگ، فاصله‌ی تفریح) و برگشتِ آن
function toMin(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
}

function fromMin(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

// آیکونِ کاشیِ کنارِ عنوانِ فرم: «+» برای موردِ تازه، «مداد» برای ویرایش
function setFormChip(id, ico) {
  const use = document.getElementById(id)?.querySelector('use');
  if (use) use.setAttribute('href', `#i-${ico}`);
}

// گروهِ رادیویی (چیپ‌ها / کنترلِ قطعه‌ای) با یک ورودیِ مخفیِ هم‌ارزش
function bindChoiceGroup(radioName, hiddenId, onChange = null) {
  for (const r of document.querySelectorAll(`input[type="radio"][name="${radioName}"]`)) {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      const hidden = document.getElementById(hiddenId);
      if (hidden) hidden.value = r.value;
      if (onChange) onChange(r.value);
    });
  }
}

function syncChoiceGroup(radioName, hiddenId) {
  const val = document.getElementById(hiddenId)?.value ?? '';
  for (const r of document.querySelectorAll(`input[type="radio"][name="${radioName}"]`)) r.checked = r.value === val;
}

// ناحیه‌ی بارگذاری: کلیک، انتخابِ فایل و کشیدن‌ورهاکردن همگی به یک تابع می‌رسند
function bindDropzone(zoneId, inputId, onFiles) {
  const zone = document.getElementById(zoneId);
  const input = document.getElementById(inputId);
  if (!zone || !input) return;
  zone.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { onFiles([...input.files]); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dropzone--over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dropzone--over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('dropzone--over');
    if (e.dataTransfer?.files.length) onFiles([...e.dataTransfer.files]);
  });
}

// پیش‌نمایشِ زنده‌ی درس در فرمِ «درسِ جدید»: رنگ و نامِ همان لحظه
function syncSubjectPreview() {
  const card = document.getElementById('subjectPreview');
  if (!card) return;
  const color = document.querySelector('input[name="subjectColorOpt"]:checked')?.value || 'lavender';
  card.className = `subject-card ${subjectClass(color)}`;
  const name = document.getElementById('subjectName')?.value.trim();
  const label = document.getElementById('subjectPreviewName');
  if (label) label.textContent = name || 'نامِ درس';
}

// لبه‌های محوِ نوارِ تب: فقط سمتِ‌هایی که هنوز زبانه مانده است
function updateTabFade() {
  const nav = $('#adminTabs');
  if (!nav) return;
  const max = nav.scrollWidth - nav.clientWidth - 1;
  const hideEnd = max > 0 && Math.abs(nav.scrollLeft) < max;
  const hideStart = max > 0 && Math.abs(nav.scrollLeft) > 1;
  nav.classList.toggle('admin-tabs--end', hideEnd && !hideStart);
  nav.classList.toggle('admin-tabs--start', hideStart && !hideEnd);
  nav.classList.toggle('admin-tabs--middle', hideStart && hideEnd);
}

// فایل‌های تازه‌انتخاب‌شده به‌شکلِ چیپ: نام + حجم + دکمه‌ی حذف
function renderFileChips(rowEl, files, onRemove) {
  rowEl.textContent = '';
  for (const [i, file] of files.entries()) {
    rowEl.append(el('span', { class: 'file-chip' },
      el('span', { class: 'file-chip__name' }, icon('paperclip'), el('span', { text: file.name, dir: 'auto', title: file.name })),
      el('span', { class: 'file-chip__size', text: formatSizeFa(file.size) }),
      el('button', {
        class: 'file-chip__x', type: 'button', title: `حذف ${file.name}`, 'aria-label': `حذف ${file.name}`,
        onclick: () => { onRemove(i); },
      }, icon('x'))));
  }
}

// ردیفِ یک پیوستِ موجود (فایل یا لینک) با دکمه‌ی حذف
function fileRow(f, onDeleted) {
  const isLink = !!f.url;
  const isTelegram = !isLink && Boolean(f.telegram_file_id);
  const link = isLink
    ? { href: f.url, target: '_blank', rel: 'noopener', title: 'بازکردنِ لینک' }
    : { href: `${window.__API_BASE__ ?? API_BASE}/api/attachments/${f.id}`, download: f.filename, title: 'دریافتِ فایل' };
  return el('div', { class: 'admin-row' },
    el('span', { class: 'row-ico' }, icon(isLink ? 'link' : isTelegram ? 'cloud' : 'archive')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        el('a', { class: 'admin-row__link', ...link }, el('span', { class: 'admin-row__name', text: f.filename, dir: 'auto' }))),
      el('div', { class: 'admin-row__meta' },
        el('span', {}, icon(isLink ? 'external-link' : isTelegram ? 'cloud' : 'archive'),
          isLink ? 'لینکِ بیرونی' : isTelegram ? 'تلگرام' : 'ذخیره‌شده در سایت'),
        isLink ? null : el('span', {}, icon('file'), formatSizeFa(f.size)))),
    el('div', { class: 'admin-row__actions' },
      rowButton('trash', 'حذفِ پیوست', (e) => {
        const btn = e.currentTarget;
        confirmDialog(`پیوستِ «${f.filename}» حذف شود؟`, 'حذفِ پیوست').then((ok) => {
          if (!ok) return;
          return withBusy(btn, async () => {
            try {
              await api(`/api/admin/attachments/${f.id}`, { method: 'DELETE' });
              toast('پیوست حذف شد.', 'success');
              onDeleted(f);
            } catch (err) { toast(err.message, 'error'); }
          });
        });
      }, 'row-btn--danger')));
}

// سقفِ هر فایل به وضعیتِ انبارِ تلگرام بستگی دارد: با آن ۲۰ مگابایت، بدون آن ۱٫۵ مگابایت
function fileLimit() {
  return state.tg?.configured
    ? { bytes: 20 * 1024 * 1024, label: '۲۰ مگابایت' }
    : { bytes: 1_500_000, label: '۱٫۵ مگابایت' };
}

function addHomeworkFiles(files) {
  const { bytes, label } = fileLimit();
  for (const f of files) {
    if (f.size > bytes) { toast(`«${f.name}» بزرگ‌تر از سقفِ ${label} است.`, 'error'); continue; }
    state.pendingUploads.push(f);
  }
  renderPendingUploads();
}

function addHandoutFiles(files) {
  const { bytes, label } = fileLimit();
  for (const f of files) {
    if (f.size > bytes) { toast(`«${f.name}» بزرگ‌تر از سقفِ ${label} است.`, 'error'); continue; }
    state.pendingHandoutFiles.push(f);
  }
  renderHandoutPending();
}

// همه‌ی مهلت‌ها (فعال + گذشته/بایگانی‌شده)
function allTasks() {
  return [...state.tasks.active, ...state.tasks.expired];
}

function findTask(id) {
  return allTasks().find((t) => String(t.id) === String(id)) ?? null;
}

// اسکرولِ صفحه تا یک عنصر درست زیرِ نوارِ چسبانِ تب‌ها بنشیند (نه پشتِ آن)
function scrollToUnderTabs(node) {
  if (!node) return;
  const nav = $('#adminTabs');
  const offset = (nav ? nav.offsetHeight : 0) + 20;
  window.scrollTo({ top: Math.max(0, node.getBoundingClientRect().top + window.scrollY - offset), behavior: 'smooth' });
}

// زمانِ SQLite («YYYY-MM-DD HH:MM:SS»، به وقتِ UTC و بدونِ نشانه‌ی منطقه) به ISO.
// بدونِ این، مرورگر آن را به وقتِ محلی می‌خواند و ساعتِ نمایش‌داده‌شده اشتباه می‌شود.
function utcStamp(v) {
  if (!v) return '';
  const s = String(v).trim().replace(' ', 'T');
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) ? s : `${s}Z`;
}

// «YYYY-MM-DD» از اجزای محلیِ یک تاریخ (نه toISOString که با منطقه‌ی زمانیِ مرورگر جابه‌جا می‌شود)
function localYMD(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// نشستِ مدیر منقضی شده است (پاسخِ ۴۰۱ پس از ورود): یک‌بار اعلام و بازگشت به صفحه‌ی ورود
function sessionExpired() {
  if (sessionExpiredAt || !state.me) return;
  sessionExpiredAt = Date.now();
  storeToken(null);
  toast('نشستِ شما منقضی شده است؛ چند لحظه دیگر به صفحه‌ی ورود برمی‌گردیم.', 'error', 6000);
  setTimeout(() => location.reload(), 2400);
}

// نزدیک‌ترین مهلت‌های پیشِ رو به‌شکلِ چیپِ کلیک‌شونده زیرِ متنِ هیرو (کلیک = ویرایشِ همان مهلت)
function renderHeroNext() {
  const box = $('#heroNext');
  if (!box) return;
  const now = Date.now();
  const next = state.tasks.active
    .filter((t) => !t.archived && new Date(t.due_at).getTime() >= now)
    .sort((a, b) => a.due_at.localeCompare(b.due_at))
    .slice(0, 3);
  box.textContent = '';
  box.hidden = next.length === 0;
  if (!next.length) return;
  box.append(el('span', { class: 'hero-next__label' }, icon('hourglass'), 'نزدیک‌ترین مهلت‌ها'));
  for (const t of next) {
    const cd = countdown(t.due_at);
    const urgent = cd.state === 'today' || cd.state === 'tomorrow';
    box.append(el('button', {
      class: `hero-chip${urgent ? ' hero-chip--soon' : ''}`,
      type: 'button',
      title: `${t.title} — ${formatJalaliDateTime(t.due_at)} (برای ویرایش کلیک کنید)`,
      onclick: () => editTask(t),
    },
    el('b', { text: t.title }),
    el('span', { text: cd.state === 'today' ? 'امروز' : cd.text })));
  }
}

// یک ردیفِ زنگ: شماره | شروع | پایان | حذف، و زیرش مدتِ زنگ و فاصله‌ی تفریحِ تا زنگِ بعد
function bellRow(b, d, i) {
  const row = el('div', { class: 'bell-row' }, el('span', { class: 'bell-row__n', text: faDigits(i + 1) }));
  const sIn = el('input', { class: 'input input--time bell-row__time bell-row__start', type: 'time', value: b.start_time, 'aria-label': `شروعِ زنگِ ${faDigits(i + 1)} ${WEEK_DAY_NAMES[d]}` });
  const eIn = el('input', { class: 'input input--time bell-row__time bell-row__end', type: 'time', value: b.end_time, 'aria-label': `پایانِ زنگِ ${faDigits(i + 1)} ${WEEK_DAY_NAMES[d]}` });
  const meta = el('div', { class: 'bell-row__meta' });
  const del = rowButton('trash', `حذفِ زنگِ ${faDigits(i + 1)} ${WEEK_DAY_NAMES[d]}`, () => {
    bellsDraft = bellsDraft.filter((x) => x !== b);
    bellsDirty = true;
    renderBells();
  }, 'bell-row__del');

  const paint = () => {
    const s = toMin(sIn.value);
    const e = toMin(eIn.value);
    const bad = !(s < e);
    sIn.classList.toggle('input--invalid', bad);
    eIn.classList.toggle('input--invalid', bad);
    meta.textContent = '';
    if (bad) {
      meta.append(el('span', { class: 'bell-row__warn' }, icon('alert'), 'پایان باید بعد از شروع باشد'));
      return;
    }
    const mins = e - s;
    meta.append(el('span', {}, icon('clock'), el('b', { text: Number.isInteger(mins) ? faDigits(mins) : faDigits(mins.toFixed(1)).replace('.', '٫') }), 'دقیقه'));
    // فاصله‌ی تفریح تا زنگِ بعدِ همان روز (ردیف‌ها بر اساسِ ساعتِ شروع چیده شده‌اند)
    const nextStart = row.nextElementSibling?.querySelector('.bell-row__start')?.value;
    if (nextStart) {
      const gap = toMin(nextStart) - e;
      if (gap > 0) meta.append(el('span', {}, icon('coffee'), `تفریحِ ${faDigits(gap)} دقیقه‌ای`));
      else meta.append(el('span', { class: 'bell-row__warn' }, icon('alert'), 'با زنگِ بعدی هم‌پوشانی دارد'));
    }
  };
  // تغییرِ ساعت: مقدار در پیش‌نویس نوشته می‌شود و همین ردیف و همسایه‌ها (به‌خاطرِ تفریح) تازه می‌شوند؛
  // کلِ فهرست دوباره ساخته نمی‌شود تا فوکوسِ ورودی از دست نرود
  const touch = () => {
    bellsDirty = true;
    setBellsStatus();
    paint();
    row.previousElementSibling?.paint?.();
    row.nextElementSibling?.paint?.();
  };
  sIn.addEventListener('input', () => { if (sIn.value) b.start_time = sIn.value; touch(); });
  eIn.addEventListener('input', () => { if (eIn.value) b.end_time = eIn.value; touch(); });
  row.paint = paint;
  row.append(sIn, eIn, del, meta);
  paint();
  return row;
}

// متنِ کنارِ دکمه‌ی ذخیره: «ذخیره نشده» با نقطه‌ی کهربایی، یا «ذخیره شده»؛ دکمه فقط وقتی تغییری هست فعال است
function setBellsStatus() {
  const st = $('#bellsStatus');
  if (!st) return;
  st.className = `status-note ${bellsDirty ? 'status-note--dirty' : 'status-note--saved'}`;
  st.textContent = bellsDirty ? 'تغییرات ذخیره نشده‌اند' : 'زنگ‌ها ذخیره شده‌اند';
  const save = $('#bellsSave');
  if (save) save.disabled = !bellsDirty;
}

// یک درسِ هفته در فهرستِ تکالیف: رنگِ درس، ساعت و زنگ، وضعیتِ تکلیف و دکمه‌های تکلیف/حذف
function lessonRow(lesson, hwDate, hw) {
  const cls = subjectClass(subjectOf(lesson.subject_id)?.colorKey);
  return el('div', { class: `admin-row${cls ? ` ${cls}` : ''}` },
    el('span', { class: 'row-ico' }, icon('book')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        el('span', { class: 'admin-row__name', text: lesson.subject_name }),
        lesson.alt_subject_name ? el('span', { class: 'tag tag--accent' }, icon('repeat'), `گردشی با ${lesson.alt_subject_name}`) : null,
        hw ? el('span', { class: 'tag tag--ok' }, icon('check'), 'تکلیف دارد') : null),
      el('div', { class: 'admin-row__meta' },
        el('span', {}, icon('clock'), `${faDigits(lesson.start_time)}–${faDigits(lesson.end_time)}`),
        el('span', {}, icon('bookmark'), `زنگِ ${faDigits(lesson.period)}`),
        el('span', {}, icon('clipboard'), hw ? hw.title : 'بدون تکلیف'))),
    el('div', { class: 'admin-row__actions' },
      rowButton('clipboard', hw ? 'ویرایشِ تکلیف' : 'ثبتِ تکلیف', () => openHwEditor(lesson, hwDate), 'row-btn--ok'),
      rowButton('trash', `حذفِ ${lesson.subject_name} از برنامه`, () => deleteLesson(lesson), 'row-btn--danger')));
}

// مقدارِ فعلیِ فهرست‌های متنیِ ادیتور — برای تشخیصِ «تغییرِ ذخیره‌نشده»
function hwTextValues() {
  return ['hwTitleInput', 'hwDesc', 'hwPages', 'hwInstructions', 'hwNotes'].map((id) => document.getElementById(id).value);
}

// بستنِ ادیتورِ تکلیف (دکمه، کلیکِ بیرون، Escape): اگر چیزی تغییر کرده و ذخیره نشده، یک‌بار تأیید گرفته می‌شود
function requestCloseHw() {
  const base = state.hwLoaded;
  const changed = base
    ? hwTextValues().some((v, i) => v !== base[i]) || state.pendingUploads.length > 0
    : false;
  if (!changed) {
    closeOverlay($('#hwOverlay'));
    return;
  }
  confirmDialog('متنِ تکلیف یا پیوست‌هایش تغییر کرده و هنوز ذخیره نشده است. این پنجره بسته شود و تغییرات کنار برود؟', 'بستنِ بدونِ ذخیره')
    .then((ok) => {
      if (!ok) return;
      // پاسخِ درخواستِ در جریانِ همین ادیتور هم دیگر به فرم نوشته نشود
      hwEditorSeq += 1;
      closeOverlay($('#hwOverlay'));
    });
}

// آیا مهلت در گروهِ «گذشته و بایگانی‌شده» می‌نشیند؟
function isPastTask(task) {
  return Boolean(task.archived) || countdown(task.due_at).state === 'passed';
}

// یک مهلت در فهرست‌ها: آیکونِ نوع، برچسبِ اولویت، تاریخ شمسی و شمارشِ معکوسِ رنگ‌دار.
// before (اختیاری): پیش از ویرایش/حذف اجرا می‌شود — برای بستنِ شیتِ روزِ تقویم
function taskRow(t, before = null) {
  const cd = countdown(t.due_at);
  const past = isPastTask(t);
  const cls = subjectClass(subjectOf(t.subject_id)?.colorKey);
  const urgent = cd.state === 'today' || cd.state === 'tomorrow';
  const act = (fn) => () => { if (before) before(); fn(); };
  return el('div', { class: `admin-row${past ? ' admin-row--muted' : ''}${cls ? ` ${cls}` : ''}` },
    el('span', { class: 'row-ico' }, icon(KIND_ICONS_SVG[t.kind] || 'hourglass')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        el('span', { class: 'admin-row__name', text: t.title }),
        PRIORITY_TAG[t.priority] ? el('span', { class: `tag ${PRIORITY_TAG[t.priority][0]}` }, PRIORITY_TAG[t.priority][1]) : null,
        t.archived ? el('span', { class: 'tag' }, 'بایگانی‌شده') : null),
      el('div', { class: 'admin-row__meta' },
        el('span', {}, icon('calendar'), formatJalaliDateTime(t.due_at)),
        t.subject_name ? el('span', {}, icon('book'), t.subject_name) : null,
        past ? null : el('span', { class: `tag${urgent ? ' tag--danger' : cd.state === 'soon' ? ' tag--warn' : ''}` },
          icon(urgent ? 'alert' : 'hourglass'),
          cd.state === 'today' ? 'امروز' : cd.text))),
    el('div', { class: 'admin-row__actions' },
      rowButton('edit', 'ویرایشِ مهلت', act(() => editTask(t))),
      rowButton(t.archived ? 'play' : 'archive', t.archived ? 'بازگردانی از آرشیو' : 'بایگانی',
        (e) => { if (before) before(); archiveTask(t, e.currentTarget); }, t.archived ? 'row-btn--ok' : ''),
      rowButton('trash', 'حذفِ مهلت', act(() => deleteTask(t)), 'row-btn--danger')));
}

function apiKeyRow(k) {
  const scopeFa = k.scopes.map((s) => API_SCOPE_FA[s] ?? s).join(' + ');
  const used = k.requests
    ? `${faDigits(k.requests)} درخواست${k.last_used_at ? ` · آخرین استفاده: ${formatJalaliDateTime(utcStamp(k.last_used_at))}` : ''}`
    : 'هنوز استفاده نشده است';
  return el('div', { class: `admin-row${k.active ? '' : ' admin-row--muted'}` },
    el('span', { class: 'row-ico' }, icon('key')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        el('span', { class: 'admin-row__name', text: k.label }),
        el('span', { class: `tag${k.active ? ' tag--ok' : ''}`, text: k.active ? 'فعال' : 'از کار افتاده' }),
        el('span', { class: 'tag tag--accent', text: scopeFa })),
      el('div', { class: 'admin-row__meta' },
        el('span', { class: 'admin-row__mono', dir: 'ltr', text: k.key_prefix }),
        el('span', {}, icon('send'), used),
        k.created_at ? el('span', {}, icon('calendar'), `ساخته‌شده: ${formatJalaliDateTime(utcStamp(k.created_at))}`) : null)),
    el('div', { class: 'admin-row__actions' },
      rowButton(k.active ? 'pause' : 'play', k.active ? 'از کار انداختنِ کلید' : 'فعال‌کردنِ کلید',
        (e) => toggleApiKey(k, e.currentTarget), k.active ? '' : 'row-btn--ok'),
      rowButton('trash', 'حذفِ کلید', () => deleteApiKey(k), 'row-btn--danger')));
}

// کلیدِ خام فقط همین یک‌بار نشان داده می‌شود — بعدش فقط هش در دیتابیس است
function showNewApiKey(rawKey) {
  const box = $('#apiKeyNew');
  box.textContent = '';
  const input = el('input', {
    class: 'input input--mono', dir: 'ltr', readonly: '', value: rawKey,
    'aria-label': 'کلیدِ تازه‌ساخته‌شده', spellcheck: 'false',
  });
  input.addEventListener('focus', () => input.select());
  box.append(
    el('p', { class: 'key-reveal__note' }, icon('check-circle'),
      el('span', {}, 'کلید ساخته شد و فقط همین یک‌بار نمایش داده می‌شود. کپی‌اش کنید و جایی امن نگه دارید:')),
    el('div', { class: 'key-reveal__row' },
      input,
      el('button', {
        class: 'btn btn--primary btn--sm', type: 'button',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(rawKey);
            toast('کلید کپی شد.', 'success');
          } catch {
            // مرورگرهای قدیمی یا صفحه‌ی بدونِ HTTPS: راهِ جایگزین
            input.select();
            const legacyOk = document.execCommand('copy');
            toast(legacyOk ? 'کلید کپی شد.' : 'کپی خودکار ممکن نشد — متن را انتخاب و کپی کنید.', legacyOk ? 'success' : 'info');
          }
        },
      }, icon('copy'), el('span', { text: 'کپی' })),
      el('button', {
        class: 'btn btn--ghost btn--sm', type: 'button',
        onclick: () => { box.classList.add('hidden'); box.textContent = ''; },
      }, 'بستن')));
  box.classList.remove('hidden');
}

function annRow(a) {
  return el('div', { class: 'admin-row' },
    el('span', { class: 'row-ico' }, icon('megaphone')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        a.pinned ? el('span', { class: 'tag tag--pin' }, icon('bookmark'), 'سنجاق‌شده') : null,
        el('span', { class: 'admin-row__name', text: a.title })),
      el('p', { class: 'admin-row__excerpt', text: a.body }),
      el('div', { class: 'admin-row__meta' },
        el('span', {}, icon('clock'), formatJalaliDateTime(utcStamp(a.published_at))),
        a.attachment_count ? el('span', {}, icon('paperclip'), `${faDigits(a.attachment_count)} پیوست`) : null)),
    el('div', { class: 'admin-row__actions' },
      rowButton('edit', 'ویرایشِ اطلاعیه', () => editAnn(a)),
      rowButton('trash', 'حذفِ اطلاعیه', () => deleteAnn(a), 'row-btn--danger')));
}

// یک جزوه در فهرست: رنگِ درسِ آن، شمارِ فایل‌ها و هشدارِ «بدون فایل»
function handoutRow(h) {
  const cls = subjectClass(h.color_key || subjectOf(h.subject_id)?.colorKey);
  return el('div', { class: `admin-row${cls ? ` ${cls}` : ''}` },
    el('span', { class: 'row-ico' }, icon('book')),
    el('div', { class: 'admin-row__main' },
      el('div', { class: 'admin-row__title' },
        el('span', { class: 'admin-row__name', text: h.title }),
        h.subject_name ? el('span', { class: 'tag tag--accent', text: h.subject_name }) : null,
        h.attachment_count ? null : el('span', { class: 'tag tag--warn' }, icon('alert'), 'بدون فایل')),
      h.description ? el('p', { class: 'admin-row__excerpt', text: h.description }) : null,
      el('div', { class: 'admin-row__meta' },
        el('span', {}, icon('clock'), `آخرین تغییر: ${formatJalaliDateTime(utcStamp(h.updated_at))}`),
        el('span', {}, icon('paperclip'), h.attachment_count ? `${faDigits(h.attachment_count)} فایل` : 'فایلی ندارد'))),
    el('div', { class: 'admin-row__actions' },
      rowButton('edit', 'ویرایشِ جزوه', () => editHandout(h)),
      rowButton('trash', 'حذفِ جزوه', () => deleteHandout(h), 'row-btn--danger')));
}

// یک بخش از شیتِ روز: عنوان با آیکون + محتوا
function daySection(ico, title, ...body) {
  const block = el('div', { class: 'detail-block' });
  const head = el('p', { class: 'detail-block__title' },
    el('span', { class: 'detail-block__icon', 'aria-hidden': 'true' }, icon(ico)), title);
  block.append(head, ...body);
  return block;
}

// ---------- tabs ----------
function switchTab(name) {
  const tabs = [...document.querySelectorAll('.admin-tab')];
  const target = tabs.find((b) => b.dataset.tab === name);
  if (!target) return;
  for (const btn of tabs) {
    const active = btn === target;
    btn.classList.toggle('admin-tab--active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  }
  for (const panel of document.querySelectorAll('.admin-panel')) {
    panel.classList.toggle('hidden', panel.id !== `tab-${name}`);
  }
  try { sessionStorage.setItem('classhub_admin_tab', name); } catch { /* private mode */ }
  // کلیدها هر بار موقع ورود به تب تازه می‌شوند (مصرف/آخرین استفاده)
  if (name === 'apikeys') refreshApiKeys().catch(() => {});
  // در صفحه‌های باریک، نوارِ تب افقی اسکرول می‌کند؛ زبانه‌ی فعال کامل دیده شود
  // (فقط جابه‌جاییِ افقیِ خودِ نوار: block 'nearest' صفحه را عمودی نمی‌برد)
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  // اگر مدیر پایینِ تبِ قبلی بوده، سربرگِ تبِ تازه زیرِ نوارِ چسبان پنهان نشود
  const panel = document.getElementById(`tab-${name}`);
  const nav = $('#adminTabs');
  if (panel && nav) {
    const gap = panel.getBoundingClientRect().top - nav.getBoundingClientRect().bottom;
    if (gap < -8) window.scrollBy({ top: gap - 12, behavior: 'smooth' });
  }
  updateTabFade();
}

// ---------- boot ----------
/** ارتفاعِ واقعیِ هدر را به CSS بدهد تا نوارِ تبِ چسبان دقیقاً زیرش بنشیند
    (مثل صفحه‌ی دانش‌آموز؛ توکن --header-min مستقل است تا حلقه نسازد) */
function syncHeaderHeight() {
  const h = document.querySelector('.site-header')?.offsetHeight || 64;
  document.documentElement.style.setProperty('--header-h', `${h}px`);
}

async function boot() {
  syncHeaderHeight();
  window.addEventListener('resize', syncHeaderHeight);
  // با آماده‌شدنِ فونت‌ها ارتفاعِ هدر ممکن است کمی تغییر کند
  document.fonts?.ready.then(syncHeaderHeight).catch(() => {});
  $('#brandDate').textContent = formatJalali(tehranLocalDate(), { withWeekday: true });
  initMirrorOriginPicker();
  // روی آینه، دکمه‌ی خانه باید به صفحه‌ی دانش‌آموزِ خودِ آینه برگردد نه /
  // (روی github.io ریشه‌ی / مال نام کاربری است و ۴۰۴ می‌شود).
  if (IS_MIRROR && $('#homeLink')) {
    $('#homeLink').href = '../';
  }
  updateTabFade();
  const authed = await checkAuth();
  if (authed) {
    showAdmin();
    return;
  }
  // نصبِ تازه: هنوز مدیری وجود ندارد
  try {
    const need = await api('/api/admin/auth/status');
    if (need.bootstrapRequired) {
      $('#loginSub').textContent = 'نخستین بار: حسابِ مدیرِ کلاس را بسازید';
      $('#loginSubmitText').textContent = 'ساختِ حسابِ مدیر';
      $('#loginForm').dataset.mode = 'bootstrap';
      $('#loginUser').setAttribute('autocomplete', 'new-username');
      $('#loginPass').setAttribute('autocomplete', 'new-password');
      const hint = $('#loginHint');
      hint.className = 'form-alert form-alert--info';
      hint.textContent = 'یک نامِ کاربری و گذرواژه (دستِ کم ۸ نویسه) انتخاب کنید.';
    }
  } catch { /* default login mode */ }
}

// ---------- اتصالِ رویدادها ----------
// ورود / ساختِ حسابِ نخست: بررسیِ سمتِ کاربر پیش از ارسال؛ پیامِ خطا زیرِ فرم و پیامِ کوتاه
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const hint = $('#loginHint');
  const username = $('#loginUser').value.trim();
  const password = $('#loginPass').value;
  const bootstrap = form.dataset.mode === 'bootstrap';
  hint.className = 'form-alert';
  if (!username || !password) {
    hint.textContent = 'نامِ کاربری و گذرواژه را بنویسید.';
    $(username ? '#loginPass' : '#loginUser').focus();
    return;
  }
  if (bootstrap && (username.length < 3 || password.length < 8)) {
    hint.textContent = `نامِ کاربری دستِ کم ۳ نویسه و گذرواژه دستِ کم ۸ نویسه باشد (گذرواژه اکنون ${faDigits(password.length)} نویسه است).`;
    $(username.length < 3 ? '#loginUser' : '#loginPass').focus();
    return;
  }
  await withBusy($('#loginSubmit'), async () => {
    try {
      if (bootstrap) {
        await api('/api/admin/auth/bootstrap', { method: 'POST', body: { username, password } });
      }
      await handleLoginInner();
    } catch (err) {
      toast(err.message, 'error');
      hint.textContent = err.message;
    }
  });
});

// نمایش/پنهان‌کردنِ گذرواژه: آیکون و برچسبِ دسترس‌پذیر با حالت هم‌گام می‌مانند
$('#loginToggle').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const input = $('#loginPass');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.querySelector('use')?.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
  btn.setAttribute('aria-pressed', String(show));
  const label = show ? 'پنهان‌کردنِ گذرواژه' : 'نمایشِ گذرواژه';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  input.focus({ preventScroll: true });
});

$('#logoutBtn').addEventListener('click', handleLogout);
$('#gridSave').addEventListener('click', saveGrid);
$('#bellsSave').addEventListener('click', saveBells);
$('#weekPrev')?.addEventListener('click', () => setFocusWeek(shiftSaturday(-1)));
$('#weekNext')?.addEventListener('click', () => setFocusWeek(shiftSaturday(1)));
$('#weekToday')?.addEventListener('click', () => setFocusWeek(calendarSaturday()));
$('#weekHintGo')?.addEventListener('click', () => setFocusWeek(shiftSaturday(1)));
$('#bellsTemplate').addEventListener('click', bellsTemplate);
// «بازخوانی» پیش‌نویسِ ذخیره‌نشده را دور می‌ریزد: اگر تغییری هست، پیش از آن تأیید گرفته می‌شود
$('#bellsReset').addEventListener('click', async () => {
  if (bellsDirty) {
    const ok = await confirmDialog('تغییراتِ ذخیره‌نشده‌ی زنگ‌ها کنار بگذاشته شود و زنگ‌های ذخیره‌شده دوباره خوانده شوند؟', 'بازخوانیِ زنگ‌ها');
    if (!ok) return;
  }
  bellsDraft = null;
  bellsDirty = false;
  renderBells();
});
$('#taskForm').addEventListener('submit', submitTask);
$('#taskReset').addEventListener('click', resetTaskForm);
$('#annForm').addEventListener('submit', submitAnn);
$('#annReset').addEventListener('click', resetAnnForm);
$('#subjectForm').addEventListener('submit', submitSubject);
$('#apiKeyForm').addEventListener('submit', submitApiKeyForm);
$('#settingsForm').addEventListener('submit', submitSettings);
$('#tgForm').addEventListener('submit', submitTgForm);
$('#tgDiscover').addEventListener('click', (e) => tgDiscover(e.currentTarget));
$('#tgTest').addEventListener('click', (e) => tgTest(e.currentTarget));
$('#tgDisable').addEventListener('click', (e) => tgDisable(e.currentTarget));
$('#rotationFlip').addEventListener('click', flipRotation);

// ادیتورِ تکلیف و شیتِ روز
$('#hwForm').addEventListener('submit', submitHomework);
$('#hwDelete').addEventListener('click', deleteHomework);
$('#hwClose').addEventListener('click', requestCloseHw);
$('#dayClose').addEventListener('click', () => closeOverlay($('#dayOverlay')));
$('#dayOverlay').addEventListener('mousedown', (e) => {
  if (e.target === e.currentTarget) closeOverlay($('#dayOverlay'));
});
$('#hwOverlay').addEventListener('mousedown', (e) => {
  if (e.target === e.currentTarget) requestCloseHw();
});
$('#uploadCancel').addEventListener('click', () => activeUploadXhr?.abort());
$('#handoutForm').addEventListener('submit', submitHandout);
$('#handoutReset').addEventListener('click', resetHandoutForm);
// ناحیه‌های بارگذاری: کلیک، انتخابِ فایل و کشیدن‌ورهاکردن (سقفِ هر فایل در addHomeworkFiles/addHandoutFiles)
bindDropzone('hwAddFile', 'hwFile', addHomeworkFiles);
bindDropzone('handoutAddFile', 'handoutFile', addHandoutFiles);
// رهاکردنِ فایل بیرون از ناحیه‌ی بارگذاری نباید باعث شود مرورگر فایل را باز کند
for (const ev of ['dragover', 'drop']) {
  document.addEventListener(ev, (e) => {
    if (e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) e.preventDefault();
  });
}

// گروه‌های انتخابی (چیپ‌ها و کنترلِ قطعه‌ای) با ورودیِ مخفیِ هم‌ارزش در فرم
bindChoiceGroup('taskKindOpt', 'taskKind');
bindChoiceGroup('taskPriorityOpt', 'taskPriority');
bindChoiceGroup('apiKeyScopeOpt', 'apiKeyScopes');
bindChoiceGroup('subjectColorOpt', 'subjectColor', syncSubjectPreview);
$('#subjectName')?.addEventListener('input', syncSubjectPreview);

// کاشی‌های آمارِ هیرو: میان‌بُر به تبِ مربوط
for (const tile of document.querySelectorAll('[data-goto]')) {
  tile.addEventListener('click', () => switchTab(tile.dataset.goto));
}

// تب‌ها: کلیک، پیمایشِ صفحه‌کلید (در چیدمانِ راست‌به‌چپ فلشِ چپ = تبِ بعدی) و محوِ لبه‌ها
const adminTabButtons = [...document.querySelectorAll('.admin-tab')];
adminTabButtons.forEach((btn, i) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  btn.addEventListener('keydown', (e) => {
    let next = -1;
    if (e.key === 'ArrowLeft') next = (i + 1) % adminTabButtons.length;
    else if (e.key === 'ArrowRight') next = (i - 1 + adminTabButtons.length) % adminTabButtons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = adminTabButtons.length - 1;
    if (next < 0) return;
    e.preventDefault();
    adminTabButtons[next].focus();
    switchTab(adminTabButtons[next].dataset.tab);
  });
});
$('#adminTabs')?.addEventListener('scroll', updateTabFade, { passive: true });
window.addEventListener('resize', updateTabFade);

// Escape: اولِ دیالوگِ تأیید بسته می‌شود (نه شیتِ زیرش)؛ بعدِ ادیتورِ تکلیف (با تأییدِ تغییرات)، بعدِ شیتِ روز
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const confirm = $('#confirmOverlay');
  if (confirm && !confirm.hidden) { $('#confirmNo').click(); return; }
  if (!$('#uploadOverlay').hidden) return;
  if (!$('#hwOverlay').hidden) { requestCloseHw(); return; }
  if (!$('#dayOverlay').hidden) closeOverlay($('#dayOverlay'));
});

initCalendar();
boot();

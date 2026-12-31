(function () {
  'use strict';

  var SUPABASE_URL = 'https://lwnlzjvpukhmooqvwfsf.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_tTb8' + '3XpBxaSd2sOazmR2gA_9o-NHNCl';
  var SESSION_KEY = 'clinicSession';

  var SERVICES = [
    { id: 'exam', name: 'كشف وتشخيص', price: 200, note: 'فحص شامل وأشعة لو محتاجة', dur: '20 دقيقة' },
    { id: 'clean', name: 'تنظيف الجير', price: 700, note: 'إزالة الجير والتلميع', dur: '40 دقيقة' },
    { id: 'filling', name: 'حشو تجميلي', price: 900, note: 'حشو بلون الضرس', dur: '45 دقيقة' },
    { id: 'whiten', name: 'تبييض بالليزر', price: 2500, note: 'جلسة واحدة والنتيجة فورية', dur: '60 دقيقة', hot: true },
    { id: 'extract', name: 'خلع ضرس', price: 500, note: 'بتخدير موضعي', dur: '30 دقيقة' },
    { id: 'ortho', name: 'استشارة تقويم', price: 300, note: 'خطة العلاج والمدة والتكلفة', dur: '30 دقيقة' }
  ];

  var SLOTS = [];
  for (var h = 14; h <= 21; h++) {
    SLOTS.push(pad(h) + ':00');
    SLOTS.push(pad(h) + ':30');
  }

  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  var state = {
    view: 'book',
    step: 1,
    service: null,
    day: null,
    slot: null,
    name: '',
    phone: '',
    booking: null,
    error: '',
    busy: false,
    taken: {},          // day -> { slot: true }
    loadingSlots: false,
    clinic: { rows: [], loading: true, error: '', syncedAt: null },
    seenIds: {},
    freshId: null,
    freshAt: 0,
    session: readSession(),
    authError: '',
    authNotice: '',
    authBusy: false,
    authEmail: '',
    authPass: ''
  };

  var viewEl = document.getElementById('view');
  var tabBook = document.getElementById('tab-book');
  var tabClinic = document.getElementById('tab-clinic');
  var slotsTimer = null;
  var clinicTimer = null;

    function pad(n) { return (n < 10 ? '0' : '') + n; }

  function money(n) { return Number(n).toLocaleString('en-US') + ' ج.م'; }

  function isoDay(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function today() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }

  function nextDays(count) {
    var out = [];
    var d = today();
    while (out.length < count) {
      if (d.getDay() !== 5) out.push(new Date(d));   // الجمعة إجازة
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  function dayLabel(d) {
    var t = today();
    var diff = Math.round((d - t) / 86400000);
    if (diff === 0) return 'النهاردة';
    if (diff === 1) return 'بكرة';
    return WEEKDAYS[d.getDay()];
  }

  function timeLabel(slot) {
    var parts = slot.split(':');
    var h = parseInt(parts[0], 10);
    var suffix = h >= 12 ? 'م' : 'ص';
    var h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':' + parts[1] + ' ' + suffix;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function bookingCode() {
    var n = Math.floor(1000 + Math.random() * 9000);
    return 'SL-' + n;
  }

  function timeNow() {
    var d = new Date();
    return d.getHours() + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

    function rpc(name, body, token) {
    return fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': 'Bearer ' + (token || SUPABASE_KEY),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function restGet(path) {
    return fetch(SUPABASE_URL + '/rest/v1/' + path, {
      headers: { 'apikey': SUPABASE_KEY, 'Authorization': 'Bearer ' + SUPABASE_KEY }
    }).then(function (res) {
      return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
    });
  }

    function readSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.token || !s.expiresAt || s.expiresAt < Date.now()) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      return s;
    } catch (e) {
      return null;
    }
  }

  function saveSession(payload) {
    var session = {
      token: payload.access_token,
      refresh: payload.refresh_token,
      email: payload.user && payload.user.email ? payload.user.email : '',
      expiresAt: Date.now() + (payload.expires_in ? payload.expires_in * 1000 : 3600000)
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    state.session = session;
  }

  function clearSession() {
    localStorage.removeItem(SESSION_KEY);
    state.session = null;
  }

  function needsSecondFactor() {
    return false;
  }

  function authRequest(path, body) {
    return fetch(SUPABASE_URL + '/auth/v1/' + path, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function authMessage(data) {
    if (!data) return '';
    return data.msg || data.message || data.error_description || data.error || '';
  }

  function signIn(email, password) {
    if (state.authBusy) return;
    state.authBusy = true;
    state.authError = '';
    state.authNotice = '';
    render();

    authRequest('token?grant_type=password', { email: email, password: password })
      .then(function (r) {
        state.authBusy = false;
        if (r.ok && r.data && r.data.access_token) {
          saveSession(r.data);
          state.authError = '';
          state.authPass = '';
          if (needsSecondFactor()) {
            clearSession();
            state.authError = 'الحساب محتاج خطوة تحقق تانية.';
          }
          render();
          loadClinic();
          return;
        }
        state.authError = r.data && r.data.error === 'invalid_grant'
          ? 'الإيميل أو كلمة السر غلط.'
          : (authMessage(r.data) || 'الدخول متمش. جرّب تاني.');
        render();
      })
      .catch(function () {
        state.authBusy = false;
        state.authError = 'مفيش اتصال بالسيرفر.';
        render();
      });
  }

  function signUp(email, password) {
    if (state.authBusy) return;
    state.authBusy = true;
    state.authError = '';
    state.authNotice = '';
    render();

    authRequest('signup', { email: email, password: password })
      .then(function (r) {
        state.authBusy = false;
        if (r.ok) {
          if (r.data && r.data.access_token) {
            saveSession(r.data);
            render();
            loadClinic();
          } else {
            state.authNotice = 'تم إنشاء الحساب. افتح رسالة التأكيد اللي وصلت على الإيميل وبعدها ادخل.';
            render();
          }
          return;
        }
        state.authError = authMessage(r.data) || 'إنشاء الحساب متمش.';
        render();
      })
      .catch(function () {
        state.authBusy = false;
        state.authError = 'مفيش اتصال بالسيرفر.';
        render();
      });
  }

  function signOut() {
    clearSession();
    state.clinic.rows = [];
    state.seenIds = {};
    render();
  }

  function loadAvailability() {
    var from = isoDay(today());
    state.loadingSlots = true;
    return restGet('bookings?select=day,slot,status&day=gte.' + from + '&status=neq.cancelled')
      .then(function (r) {
        var taken = {};
        if (r.ok && Array.isArray(r.data)) {
          r.data.forEach(function (row) {
            if (!taken[row.day]) taken[row.day] = {};
            taken[row.day][row.slot] = true;
          });
        }
        state.taken = taken;
        state.loadingSlots = false;
        if (state.view === 'book' && state.step === 3) render();
      })
      .catch(function () { state.loadingSlots = false; });
  }

  function slotsFor(day) {
    var map = state.taken[day] || {};
    return SLOTS.map(function (s) { return { slot: s, taken: !!map[s] }; });
  }

    function startFlow() {
    state.step = 1; state.service = null; state.day = null; state.slot = null;
    state.name = ''; state.phone = ''; state.booking = null; state.error = '';
    render();
  }

  function chooseService(id) {
    state.service = SERVICES.filter(function (s) { return s.id === id; })[0];
    state.step = 2;
    state.error = '';
    loadAvailability();
    render();
  }

  function chooseDay(iso) {
    state.day = iso;
    state.slot = null;
    state.step = 3;
    state.error = '';
    loadAvailability();
    render();
  }

  function chooseSlot(slot) {
    state.slot = slot;
    state.step = 4;
    state.error = '';
    render();
  }

  function submitBooking() {
    if (state.busy) return;
    var name = (document.getElementById('f-name') || {}).value || state.name;
    var phone = (document.getElementById('f-phone') || {}).value || state.phone;
    name = name.trim();
    phone = phone.trim();
    state.name = name;
    state.phone = phone;

    if (name.length < 3) { state.error = 'اكتب اسمك بالكامل'; render(); return; }
    if (!/^01[0-9]{9}$/.test(phone)) { state.error = 'رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 01'; render(); return; }

    state.busy = true;
    state.error = '';
    render();

    rpc('book_slot', {
      p_code: bookingCode(),
      p_service_id: state.service.id,
      p_service_name: state.service.name,
      p_price: state.service.price,
      p_day: state.day,
      p_slot: state.slot,
      p_name: name,
      p_phone: phone
    }).then(function (r) {
      state.busy = false;
      if (r.ok && Array.isArray(r.data) && r.data.length) {
        state.booking = r.data[0];
        state.step = 5;
        loadAvailability();
        render();
        return;
      }
      var code = r.data && (r.data.code || '');
      if (r.status === 409 || code === '23505') {
        state.error = 'الموعد ده اتحجز قبل ما تخلص. اختار موعد تاني.';
        state.step = 3;
        state.slot = null;
        loadAvailability();
      } else {
        state.error = 'الحجز متمش. جرّب تاني بعد شوية.';
      }
      render();
    }).catch(function () {
      state.busy = false;
      state.error = 'مفيش اتصال بقاعدة البيانات. جرّب تاني.';
      render();
    });
  }

    function loadClinic() {
    if (!state.session) { state.clinic.loading = false; return Promise.resolve(); }
    return rpc('clinic_bookings', {}, state.session.token)
      .then(function (r) {
        if (r.ok && Array.isArray(r.data)) {
          var rows = r.data.filter(function (b) { return b.status !== 'cancelled' || true; });
          var fresh = null;
          rows.forEach(function (b) {
            if (!state.seenIds[b.id] && Object.keys(state.seenIds).length) {
              fresh = b;
            }
            state.seenIds[b.id] = true;
          });
          if (fresh) { state.freshId = fresh.id; state.freshAt = Date.now(); }
          state.clinic.rows = rows;
          state.clinic.error = '';
          state.clinic.syncedAt = timeNow();
        } else if (r.status === 401 || r.status === 403) {
          clearSession();
          state.clinic.error = '';
        } else {
          state.clinic.error = 'مش قادر أقرا الحجوزات دلوقتي';
        }
        state.clinic.loading = false;
        if (state.view === 'clinic') render();
      })
      .catch(function () {
        state.clinic.loading = false;
        state.clinic.error = 'مفيش اتصال بقاعدة البيانات';
        if (state.view === 'clinic') render();
      });
  }

  function setStatus(id, status) {
    rpc('clinic_set_status', { booking_id: id, new_status: status }, state.session.token)
      .then(function () { return loadClinic(); });
  }

    function stepsBar(step) {
    var bars = '';
    for (var i = 1; i <= 4; i++) bars += '<span class="' + (i <= step ? 'fill' : '') + '"></span>';
    return '<div class="steps-bar">' + bars + '</div>';
  }

  function stepsTop(step, label) {
    var back = step > 1 && step < 5
      ? '<button class="back" id="btn-back" aria-label="رجوع">›</button>'
      : '<div class="back-space"></div>';
    return '<div class="steps-top">' + back + '<div class="steps-label">خطوة ' + step + ' من 4 · ' + label + '</div></div>';
  }

  function renderBooking() {
    var s = state;

    if (s.step === 1) {
      var cards = SERVICES.map(function (x) {
        return '<button class="service" data-service="' + x.id + '">' +
          '<span class="service-top"><span class="service-name">' + esc(x.name) +
          (x.hot ? '<span class="tag-hot">الأكثر طلباً</span>' : '') + '</span>' +
          '<span class="service-price">' + money(x.price) + '</span></span>' +
          '<span class="service-note">' + esc(x.note) + '</span>' +
          '<span class="service-dur">' + esc(x.dur) + '</span></button>';
      }).join('');
      return '<div class="panel">' + stepsTop(1, 'الخدمة') +
        '<h1 class="h1">اختار الخدمة</h1>' +
        '<p class="lead">الأسعار ثابتة ومكتوبة قبل الحجز. الكشف بيتخصم من تكلفة العلاج لو كملت في نفس الزيارة.</p>' +
        '<div class="services">' + cards + '</div>' +
        '<p class="fine">الحجز بيتم فوراً وبيتحفظ في قاعدة بيانات العيادة.</p></div>';
    }

    if (s.step === 2) {
      var days = nextDays(7).map(function (d) {
        var iso = isoDay(d);
        var free = SLOTS.length - Object.keys(state.taken[iso] || {}).length;
        return '<button class="day" data-day="' + iso + '">' +
          '<span class="day-wd">' + dayLabel(d) + '</span>' +
          '<span class="day-num">' + d.getDate() + '</span>' +
          '<span class="day-mo">' + MONTHS[d.getMonth()] + '</span>' +
          '<span class="day-free">' + (free > 0 ? free + ' موعد فاضي' : 'مليان') + '</span></button>';
      }).join('');
      return '<div class="panel">' + stepsTop(2, 'اليوم') +
        '<h1 class="h1">اختار اليوم</h1>' +
        '<p class="lead">' + esc(s.service.name) + ' · ' + money(s.service.price) + ' · ' + esc(s.service.dur) + '</p>' +
        '<div class="days">' + days + '</div>' +
        '<p class="fine">الجمعة إجازة. المواعيد المتاحة بتتحدث من قاعدة البيانات.</p></div>';
    }

    if (s.step === 3) {
      var d0 = new Date(s.day + 'T00:00:00');
      var list = slotsFor(s.day);
      var grid = list.map(function (x) {
        var cls = 'slot' + (x.taken ? ' taken' : '') + (s.slot === x.slot ? ' on' : '');
        return '<button class="' + cls + '" ' + (x.taken ? 'disabled' : '') + ' data-slot="' + x.slot + '">' +
          '<span class="slot-time' + (x.taken ? ' off' : '') + '">' + timeLabel(x.slot) + '</span>' +
          (x.taken ? '<span class="slot-tag">محجوز</span>' : '') + '</button>';
      }).join('');
      return '<div class="panel">' + stepsTop(3, 'الموعد') +
        '<h1 class="h1">اختار الموعد</h1>' +
        '<p class="lead">' + dayLabel(d0) + ' ' + d0.getDate() + ' ' + MONTHS[d0.getMonth()] + ' · ' + esc(s.service.name) + '</p>' +
        '<div class="slots">' + grid + '</div>' +
        (s.loadingSlots ? '<p class="fine">بحدث المواعيد...</p>' : '') +
        (s.error ? '<p class="err">' + esc(s.error) + '</p>' : '') + '</div>';
    }

    if (s.step === 4) {
      var d1 = new Date(s.day + 'T00:00:00');
      return '<div class="panel">' + stepsTop(4, 'بياناتك') +
        '<h1 class="h1">بيانات الحجز</h1>' +
        '<div class="summary"><span>' + esc(s.service.name) + '</span><span>' + dayLabel(d1) + ' ' + d1.getDate() + ' ' + MONTHS[d1.getMonth()] + '</span><span>' + timeLabel(s.slot) + '</span><span class="summary-price">' + money(s.service.price) + '</span></div>' +
        '<label class="field"><span>الاسم</span><input id="f-name" type="text" autocomplete="name" placeholder="اسمك بالكامل" value="' + esc(s.name) + '" /></label>' +
        '<label class="field"><span>رقم الموبايل</span><input id="f-phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="01xxxxxxxxx" class="ltr" value="' + esc(s.phone) + '" /></label>' +
        (s.error ? '<p class="err">' + esc(s.error) + '</p>' : '') +
        '<button class="primary" id="btn-book" ' + (s.busy ? 'disabled' : '') + '>' + (s.busy ? 'بيتحفظ...' : 'تأكيد الحجز') + '</button>' +
        '<p class="fine">بالضغط على تأكيد الحجز، الحجز بيتسجل باسمك في قاعدة بيانات العيادة وبيوصل إشعار للاستقبال.</p></div>';
    }

    var d2 = new Date(s.booking.day + 'T00:00:00');
    return '<div class="panel done center">' +
      '<div class="tick"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div>' +
      '<h1 class="h1">تم الحجز</h1>' +
      '<p class="lead">وصلك إشعار للاستقبال. الحجز محفوظ في قاعدة بيانات العيادة، تقدر تقفل الصفحة وتفتحها تاني وهتلاقيه.</p>' +
      '<div class="ticket">' +
        '<div class="ticket-row"><span>كود الحجز</span><b class="mono">' + esc(s.booking.code) + '</b></div>' +
        '<div class="ticket-row"><span>الخدمة</span><b>' + esc(s.service.name) + '</b></div>' +
        '<div class="ticket-row"><span>اليوم</span><b>' + dayLabel(d2) + ' ' + d2.getDate() + ' ' + MONTHS[d2.getMonth()] + '</b></div>' +
        '<div class="ticket-row"><span>الموعد</span><b>' + timeLabel(s.booking.slot) + '</b></div>' +
        '<div class="ticket-row"><span>السعر</span><b>' + money(s.service.price) + '</b></div>' +
      '</div>' +
      '<button class="primary" id="btn-again">احجز موعد تاني</button>' +
      '<button class="ghost" id="btn-see-clinic">شوف الحجز في لوحة العيادة</button>' +
      '<p class="fine">ده نموذج تجريبي، مفيش دفع أونلاين.</p></div>';
  }

  function clinicRows(rows) {
    if (!rows.length) return '<p class="fine">مفيش حجوزات لسه. أي حجز جديد هيظهر هنا لوحده.</p>';
    return rows.map(function (b) {
      var d = new Date(b.day + 'T00:00:00');
      var chip = b.status === 'confirmed' ? '<span class="chip confirmed">مؤكد</span>'
        : b.status === 'cancelled' ? '<span class="chip cancelled">ملغي</span>'
        : '<span class="chip pending">في الانتظار</span>';
      var actions = b.status === 'cancelled' ? '' :
        '<div class="row-actions">' +
          (b.status !== 'confirmed' ? '<button class="mini ok" data-confirm="' + b.id + '">تأكيد</button>' : '') +
          '<button class="mini no" data-cancel="' + b.id + '">إلغاء</button>' +
        '</div>';
      var fresh = state.freshId === b.id && Date.now() - state.freshAt < 120000;
      return '<div class="row' + (fresh ? ' fresh-row-bg' : '') + '">' +
        '<div class="row-main">' +
          '<div class="row-time">' + timeLabel(b.slot) + '</div>' +
          '<div class="row-info"><div class="row-name">' + esc(b.patient_name) + '</div>' +
          '<div class="row-meta">' + dayLabel(d) + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' · ' + esc(b.service_name) + ' · ' + esc(b.patient_phone) + '</div></div>' +
          chip +
        '</div>' + actions + '</div>';
    }).join('');
  }

  function renderLogin() {
    return '<div class="panel">' +
      '<div class="clinic-top"><div><div class="clinic-title">لوحة العيادة</div>' +
      '<div class="clinic-sub">حساب واحد لكل عيادة</div></div></div>' +
      '<h1 class="h1">ادخل بحساب العيادة</h1>' +
      '<p class="lead">اللوحة مش بتفتح غير بحساب العيادة، والبيانات بتتقري بجلسة الحساب نفسه.</p>' +
      '<label class="field"><span>الإيميل</span><input id="a-email" type="email" autocomplete="username" class="ltr" placeholder="clinic@example.com" value="' + esc(state.authEmail) + '" /></label>' +
      '<label class="field"><span>كلمة السر</span><input id="a-pass" type="password" autocomplete="current-password" class="ltr" value="' + esc(state.authPass) + '" /></label>' +
      (state.authError ? '<p class="err">' + esc(state.authError) + '</p>' : '') +
      (state.authNotice ? '<p class="fine">' + esc(state.authNotice) + '</p>' : '') +
      '<button class="primary" id="btn-signin" ' + (state.authBusy ? 'disabled' : '') + '>' + (state.authBusy ? 'بيدخل...' : 'دخول') + '</button>' +
      '<button class="ghost" id="btn-signup" ' + (state.authBusy ? 'disabled' : '') + '>إنشاء حساب عيادة</button>' +
      '<p class="fine">الحساب بيتعمل على الإيميل، وبعد أول مرة تقدر تدخل من أي جهاز.</p></div>';
  }


  function startOfWeek(t) {
    var d = new Date(t.getTime());
    var sinceSat = (d.getDay() + 1) % 7;
    d.setDate(d.getDate() - sinceSat);
    return d;
  }

  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }

  function sumPrice(list) {
    return list.reduce(function (sum, b) { return sum + Number(b.price || 0); }, 0);
  }

  function inDays(list, fromIso, toIso) {
    return list.filter(function (b) { return b.day >= fromIso && b.day <= toIso; });
  }

  function change(cur, prev) {
    if (!prev) return cur > 0 ? 'new' : 0;
    return Math.round(((cur - prev) / prev) * 100);
  }

  function hourLabel(h) {
    var suffix = h < 12 ? 'ص' : 'م';
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ' ' + suffix;
  }

  function analyticsFor(rows) {
    var t = today();
    var todayIso = isoDay(t);
    var weekStart = startOfWeek(t);
    var weekStartIso = isoDay(weekStart);
    var monthKey = todayIso.slice(0, 7);
    var prevMonthDate = new Date(t.getFullYear(), t.getMonth() - 1, 1);
    var prevMonthKey = isoDay(prevMonthDate).slice(0, 7);

    var live = rows.filter(function (b) { return b.status !== 'cancelled'; });
    var confirmed = rows.filter(function (b) { return b.status === 'confirmed'; });
    var pending = rows.filter(function (b) { return b.status === 'pending'; });
    var cancelled = rows.filter(function (b) { return b.status === 'cancelled'; });

    var revToday = sumPrice(inDays(live, todayIso, todayIso));
    var revYesterday = sumPrice(inDays(live, isoDay(addDays(t, -1)), isoDay(addDays(t, -1))));
    var revWeek = sumPrice(inDays(live, weekStartIso, todayIso));
    var revPrevWeek = sumPrice(inDays(live, isoDay(addDays(weekStart, -7)), isoDay(addDays(t, -7))));
    var monthRows = live.filter(function (b) { return String(b.day).slice(0, 7) === monthKey; });
    var prevMonthRows = live.filter(function (b) { return String(b.day).slice(0, 7) === prevMonthKey; });
    var revMonth = sumPrice(monthRows);
    var revPrevMonth = sumPrice(prevMonthRows);

    var last30 = inDays(live, isoDay(addDays(t, -29)), todayIso);
    var avgValue = live.length ? Math.round(sumPrice(live) / live.length) : 0;
    var avgPerDay = (last30.length / 30);

    var upcoming = live.filter(function (b) { return b.day >= todayIso; });
    var expectedConfirmed = sumPrice(upcoming.filter(function (b) { return b.status === 'confirmed'; }));
    var expectedPending = sumPrice(upcoming.filter(function (b) { return b.status === 'pending'; }));
    var lostMonth = sumPrice(cancelled.filter(function (b) { return String(b.day).slice(0, 7) === monthKey; }));

    var days = [];
    for (var i = 0; i < 14; i++) {
      var d = addDays(t, i);
      var iso = isoDay(d);
      days.push({ iso: iso, date: d, n: live.filter(function (b) { return b.day === iso; }).length });
    }

    var dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    var byDay = [0, 0, 0, 0, 0, 0, 0];
    var byHour = {};
    live.forEach(function (b) {
      var dd = new Date(String(b.day) + 'T00:00:00');
      if (!isNaN(dd.getTime())) byDay[dd.getDay()] += 1;
      var hh = parseInt(String(b.slot || '').slice(0, 2), 10);
      if (!isNaN(hh)) byHour[hh] = (byHour[hh] || 0) + 1;
    });
    var busiestDay = null;
    byDay.forEach(function (n, idx) {
      if (!busiestDay || n > busiestDay.n) busiestDay = { name: dayNames[idx], n: n };
    });
    var busiestHour = null;
    Object.keys(byHour).forEach(function (h) {
      var n = byHour[h];
      if (!busiestHour || n > busiestHour.n) busiestHour = { hour: Number(h), n: n };
    });

    var services = {};
    var totalRevenue = 0;
    live.forEach(function (b) {
      var key = b.service_name || 'غير محدد';
      services[key] = services[key] || { name: key, n: 0, revenue: 0 };
      services[key].n += 1;
      services[key].revenue += Number(b.price || 0);
      totalRevenue += Number(b.price || 0);
    });
    var ranked = Object.keys(services).map(function (k) {
      var s = services[k];
      s.share = totalRevenue ? (s.revenue / totalRevenue) * 100 : 0;
      return s;
    }).sort(function (a, b) { return b.revenue - a.revenue; }).slice(0, 5);

    var say = '';
    if (ranked.length && busiestDay && busiestDay.n) {
      say = 'أكتر يوم بيجي فيه حجوزات هو ' + busiestDay.name + '، وأكتر خدمة بتجيب فلوس هي ' +
        ranked[0].name + ' بحوالي ' + Math.round(ranked[0].share) + '٪ من الإيراد.';
    } else {
      say = 'لسه مفيش حجوزات كفاية عشان نقول حاجة مفيدة.';
    }

    return {
      today: inDays(live, todayIso, todayIso).length,
      week: inDays(live, weekStartIso, todayIso).length,
      month: monthRows.length,
      revenue: {
        today: { value: revToday, delta: change(revToday, revYesterday), label: 'إيراد النهاردة' },
        week: { value: revWeek, delta: change(revWeek, revPrevWeek), label: 'إيراد الأسبوع' },
        month: { value: revMonth, delta: change(revMonth, revPrevMonth), label: 'إيراد الشهر' }
      },
      rate: (confirmed.length + pending.length) ? Math.round((confirmed.length / (confirmed.length + pending.length)) * 100) : 0,
      confirmed: confirmed.length,
      pending: pending.length,
      cancelled: cancelled.length,
      avgValue: avgValue,
      avgPerDay: avgPerDay,
      expectedConfirmed: expectedConfirmed,
      expectedPending: expectedPending,
      lostMonth: lostMonth,
      busiestDay: busiestDay,
      busiestHour: busiestHour,
      days: days,
      ranked: ranked,
      say: say
    };
  }

  function deltaTag(delta) {
    if (delta === 'new') return '<span class="delta up">جديد</span>';
    if (delta === 0) return '<span class="delta flat">—</span>';
    if (delta > 0) return '<span class="delta up">+' + delta + '٪</span>';
    return '<span class="delta down">' + delta + '٪</span>';
  }

  function renderAnalytics(rows) {
    var a = analyticsFor(rows);

    function revRow(item) {
      return '<div class="rev-row"><span class="rev-label">' + item.label + '</span>' +
        '<b>' + money(item.value) + '</b>' + deltaTag(item.delta) + '</div>';
    }

    var revenue = '<div class="rev">' +
      revRow(a.revenue.today) + revRow(a.revenue.week) + revRow(a.revenue.month) + '</div>';

    function mini(value, label) {
      return '<div class="mini-stat"><b>' + value + '</b><span>' + label + '</span></div>';
    }

    var minis = '<div class="minis">' +
      mini(money(a.avgValue), 'متوسط الحجز') +
      mini(a.avgPerDay.toFixed(1), 'حجز/يوم آخر 30') +
      mini(money(a.expectedConfirmed), 'متوقع مؤكد') +
      mini(money(a.expectedPending), 'متوقع في الانتظار') +
      mini(money(a.lostMonth), 'ملغي الشهر') +
      mini(a.busiestHour ? hourLabel(a.busiestHour.hour) : '—', 'أزحم ساعة') +
      '</div>';

    var maxN = 1;
    a.days.forEach(function (d) { if (d.n > maxN) maxN = d.n; });
    var barW = 16, gap = 5, baseY = 92;
    var bars = a.days.map(function (d, i) {
      var h = d.n ? Math.max(3, Math.round((d.n / maxN) * 62)) : 0;
      var x = 8 + i * (barW + gap);
      var y = baseY - h;
      var out = '';
      if (h) out += '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="3" class="bar"></rect>';
      if (d.n) out += '<text x="' + (x + barW / 2) + '" y="' + (y - 5) + '" class="bar-val">' + d.n + '</text>';
      if (i % 4 === 0 || i === a.days.length - 1) {
        out += '<text x="' + (x + barW / 2) + '" y="' + (baseY + 12) + '" class="bar-tick">' + d.date.getDate() + '</text>';
      }
      return out;
    }).join('');

    var chart = '<div class="card-chart"><div class="chart-title">حجوزات الجاي 14 يوم</div>' +
      '<svg viewBox="0 0 320 108" class="bars" role="img" aria-label="عدد الحجوزات في كل يوم من الأيام الجاية 14">' +
      '<line x1="6" y1="' + baseY + '" x2="314" y2="' + baseY + '" class="bar-axis"></line>' +
      bars + '</svg></div>';

    var statusTotal = a.confirmed + a.pending + a.cancelled;
    var segs = [
      { key: 'confirmed', n: a.confirmed, label: 'مؤكد' },
      { key: 'pending', n: a.pending, label: 'في الانتظار' },
      { key: 'cancelled', n: a.cancelled, label: 'ملغي' }
    ].filter(function (s) { return s.n > 0; });

    var status = '<div class="card-chart"><div class="chart-title">حالة الحجوزات</div>' +
      (statusTotal
        ? '<div class="stack">' + segs.map(function (s) {
            return '<i class="s-' + s.key + '" style="width:' + ((s.n / statusTotal) * 100).toFixed(1) + '%"></i>';
          }).join('') + '</div>'
        : '<p class="fine">مفيش حجوزات لسه.</p>') +
      '<div class="legend">' + segs.map(function (s) {
        return '<span><i class="s-' + s.key + '"></i>' + s.label + ' <b>' + s.n + '</b></span>';
      }).join('') + '</div></div>';

    var services = '<div class="card-chart"><div class="chart-title">الإيراد حسب الخدمة</div>' +
      (a.ranked.length
        ? '<div class="svc">' + a.ranked.map(function (s) {
            return '<div class="svc-row"><div class="svc-top"><span class="svc-name">' + esc(s.name) + '</span>' +
              '<span>' + money(s.revenue) + ' · ' + Math.round(s.share) + '٪</span></div>' +
              '<div class="svc-bar"><i style="width:' + s.share.toFixed(1) + '%"></i></div></div>';
          }).join('') + '</div>'
        : '<p class="fine">مفيش حجوزات لسه.</p>') + '</div>';

    return '<div class="analytics">' +
      '<div class="list-head">أرقام العيادة</div>' + revenue + minis +
      '<p class="say">' + esc(a.say) + '</p>' +
      chart + status + services +
      '<p class="fine">الأرقام محسوبة من الحجوزات المحفوظة نفسها، وبتتحدث مع اللوحة كل 5 ثواني. مفيش أسماء ولا أرقام موبايل في الجزء ده.</p>' +
      '</div>';
  }

  function renderClinic() {
    if (!state.session) return renderLogin();
    var rows = state.clinic.rows.slice();
    var active = rows.filter(function (b) { return b.status !== 'cancelled'; });
    var confirmed = rows.filter(function (b) { return b.status === 'confirmed'; });
    var pending = rows.filter(function (b) { return b.status === 'pending'; });
    var total = active.reduce(function (sum, b) { return sum + Number(b.price || 0); }, 0);
    var freshRow = rows.filter(function (b) { return b.id === state.freshId && Date.now() - state.freshAt < 120000; })[0];

    var head = '<div class="clinic-top"><div>' +
      '<div class="clinic-title">حجوزات العيادة</div>' +
      '<div class="clinic-sub">' + (state.clinic.syncedAt ? 'آخر تحديث ' + state.clinic.syncedAt : 'بيتزامن...') + '</div></div>' +
      '<div class="wa-status"><span class="live-dot"></span>متزامن مع قاعدة البيانات</div></div>' +
      '<div class="clinic-sub">' + esc(state.session.email) + ' · <button class="mini" id="btn-signout">خروج</button></div>';

    var stats = '<div class="stats">' +
      '<div class="stat"><b>' + active.length + '</b><span>حجز قادم</span></div>' +
      '<div class="stat"><b>' + confirmed.length + '</b><span>مؤكد</span></div>' +
      '<div class="stat"><b>' + pending.length + '</b><span>في الانتظار</span></div></div>';

    var totalBox = '<div class="day-total"><span>إجمالي الحجوزات القادمة</span><b>' + money(total) + '</b></div>';

    var analytics = renderAnalytics(rows);

    var fresh = freshRow ? '<div class="fresh"><div class="fresh-tag">حجز جديد وصل دلوقتي</div>' +
      '<div class="fresh-row"><div><div class="row-name">' + esc(freshRow.patient_name) + '</div>' +
      '<div class="row-meta">' + esc(freshRow.service_name) + ' · ' + timeLabel(freshRow.slot) + '</div></div>' +
      '<span class="chip ' + (freshRow.status === 'confirmed' ? 'confirmed' : 'pending') + '">' +
      (freshRow.status === 'confirmed' ? 'مؤكد' : 'في الانتظار') + '</span></div></div>' : '';

    return '<div class="panel">' + head + stats + totalBox + analytics + fresh +
      '<div class="list-head">كل الحجوزات المحفوظة</div>' +
      (state.clinic.error ? '<p class="err">' + esc(state.clinic.error) + '</p>' : '') +
      '<div class="rows">' + (state.clinic.loading ? '<p class="fine">بقرا الحجوزات...</p>' : clinicRows(rows)) + '</div>' +
      '<p class="fine">اللوحة بتسأل قاعدة البيانات كل 5 ثواني، فأي حجز جديد بيظهر لوحده من غير إعادة تحميل. التأكيد والإلغاء بيتحفظوا في نفس الجدول.</p></div>';
  }

  function render() {
    tabBook.className = state.view === 'book' ? 'on' : '';
    tabClinic.className = state.view === 'clinic' ? 'on' : '';
    viewEl.innerHTML = state.view === 'book' ? renderBooking() : renderClinic();

    var back = document.getElementById('btn-back');
    if (back) back.onclick = function () {
      if (state.step === 2) { state.step = 1; state.error = ''; }
      else if (state.step === 3) { state.step = 2; state.error = ''; }
      else if (state.step === 4) { state.step = 3; state.error = ''; }
      render();
    };

    var book = document.getElementById('btn-book');
    if (book) book.onclick = submitBooking;

    var again = document.getElementById('btn-again');
    if (again) again.onclick = startFlow;

    var authEmailEl = document.getElementById('a-email');
    var authPassEl = document.getElementById('a-pass');
    if (authEmailEl) authEmailEl.oninput = function () { state.authEmail = authEmailEl.value; };
    if (authPassEl) authPassEl.oninput = function () { state.authPass = authPassEl.value; };

    var signin = document.getElementById('btn-signin');
    if (signin) signin.onclick = function () {
      signIn((state.authEmail || '').trim(), state.authPass || '');
    };

    var signup = document.getElementById('btn-signup');
    if (signup) signup.onclick = function () {
      if ((state.authPass || '').length < 6) { state.authError = 'كلمة السر لازم 6 حروف على الأقل.'; render(); return; }
      signUp((state.authEmail || '').trim(), state.authPass || '');
    };

    var signout = document.getElementById('btn-signout');
    if (signout) signout.onclick = signOut;

    var seeClinic = document.getElementById('btn-see-clinic');
    if (seeClinic) seeClinic.onclick = function () { switchView('clinic'); };

    Array.prototype.forEach.call(viewEl.querySelectorAll('[data-service]'), function (el) {
      el.onclick = function () { chooseService(el.getAttribute('data-service')); };
    });
    Array.prototype.forEach.call(viewEl.querySelectorAll('[data-day]'), function (el) {
      el.onclick = function () { chooseDay(el.getAttribute('data-day')); };
    });
    Array.prototype.forEach.call(viewEl.querySelectorAll('[data-slot]'), function (el) {
      el.onclick = function () { if (!el.disabled) chooseSlot(el.getAttribute('data-slot')); };
    });
    Array.prototype.forEach.call(viewEl.querySelectorAll('[data-confirm]'), function (el) {
      el.onclick = function () { setStatus(el.getAttribute('data-confirm'), 'confirmed'); };
    });
    Array.prototype.forEach.call(viewEl.querySelectorAll('[data-cancel]'), function (el) {
      el.onclick = function () { setStatus(el.getAttribute('data-cancel'), 'cancelled'); };
    });

    if (state.view === 'book' && state.step === 4) {
      var nameEl = document.getElementById('f-name');
      var phoneEl = document.getElementById('f-phone');
      if (nameEl) nameEl.oninput = function () { state.name = nameEl.value; };
      if (phoneEl) phoneEl.oninput = function () { state.phone = phoneEl.value; };
    }
  }

  function switchView(view) {
    state.view = view;
    render();
    if (view === 'clinic') {
      loadClinic();
      if (!clinicTimer) clinicTimer = setInterval(loadClinic, 5000);
    } else {
      if (clinicTimer) { clearInterval(clinicTimer); clinicTimer = null; }
    }
  }

  tabBook.onclick = function () { switchView('book'); };
  tabClinic.onclick = function () { switchView('clinic'); };

  loadAvailability().then(render);
  render();
})();

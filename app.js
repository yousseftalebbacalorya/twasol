/* ============================================================
   تواصل — Twasol
   A small private circle: one question a day, no likes,
   no follower counts, no public numbers.
   Plain browser JavaScript, no build step.
   ============================================================ */

(function () {
  'use strict';

  var CFG = window.TWASOL_CONFIG || {};
  var app = document.getElementById('app');

  var state = {
    client: null,
    session: null,
    profile: null,
    question: null,
    answers: [],
    circles: [],
    view: 'home',
    editing: false,
    photo: null
  };

  // signed photo URLs, kept for an hour so we do not re-sign on every render
  var signed = {};

  /* ---------------------------------------------------------
     helpers
     --------------------------------------------------------- */

  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; });
  }

  function meId() {
    return state.session && state.session.user ? state.session.user.id : null;
  }

  function configured() {
    var u = String(CFG.SUPABASE_URL || '').trim();
    var k = String(CFG.SUPABASE_ANON_KEY || '').trim();
    return /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(u) && k.length > 40 && k.indexOf('YOUR') === -1;
  }

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 5000);
  }

  function humanError(err) {
    if (!err) return 'حصلت مشكلة، جرّب تاني.';
    var code = String(err.code || '');
    var msg = String(err.message || '');
    if (code === '23505' || /duplicate key/i.test(msg)) return 'اليوزر ده محجوز، جرّب غيره.';
    if (code === 'P0002' || /الكود مش صح/.test(msg)) return 'الكود مش صح، راجعه.';
    if (code === '42501' || /row-level security/i.test(msg)) return 'مش مسموح بالحركة دي.';
    if (code === '23514' || /check constraint/i.test(msg)) return 'البيانات مش مظبوطة، راجعها.';
    if (/Failed to fetch|NetworkError|network error/i.test(msg)) return 'النت قطع، جرّب تاني.';
    if (/JWT|token|session|refresh/i.test(msg)) return 'الجلسة خلصت، سجّل دخول تاني.';
    return 'حصلت مشكلة: ' + msg;
  }

  function arDigits(n) {
    return String(n).replace(/[0-9]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[+d]; });
  }

  // ١ دقيقة، دقيقتين، ٥ دقايق، ١١ دقيقة
  function ago(n, one, two, few, many) {
    if (n === 1) return 'من ' + one;
    if (n === 2) return 'من ' + two;
    if (n >= 3 && n <= 10) return 'من ' + few.replace('%d', arDigits(n));
    return 'من ' + many.replace('%d', arDigits(n));
  }

  function timeAgo(iso) {
    var t = new Date(iso).getTime();
    if (!t) return '';
    var s = Math.round((Date.now() - t) / 1000);
    if (s < 60) return 'دلوقتي';
    if (s < 3600) return ago(Math.floor(s / 60), 'دقيقة', 'دقيقتين', '%d دقايق', '%d دقيقة');
    if (s < 86400) return ago(Math.floor(s / 3600), 'ساعة', 'ساعتين', '%d ساعات', '%d ساعة');
    if (s < 172800) return 'امبارح';
    return ago(Math.floor(s / 86400), 'يوم', 'يومين', '%d أيام', '%d يوم');
  }

  function dateLabel(iso) {
    try {
      var d = iso ? new Date(iso + 'T12:00:00') : new Date();
      return new Intl.DateTimeFormat('ar-EG', {
        weekday: 'long', day: 'numeric', month: 'long'
      }).format(d);
    } catch (e) {
      return '';
    }
  }

  function initial(name) {
    var s = String(name || '?').trim();
    return s ? s.charAt(0) : '?';
  }

  function busy(button, on, label) {
    if (!button) return;
    if (on) {
      button.dataset.label = button.textContent;
      button.textContent = label || 'لحظة…';
      button.disabled = true;
    } else {
      if (button.dataset.label) button.textContent = button.dataset.label;
      button.disabled = false;
    }
  }

  /* ---------------------------------------------------------
     data
     --------------------------------------------------------- */

  async function loadProfile() {
    var res = await state.client
      .from('profiles')
      .select('id,username,display_name')
      .eq('id', meId())
      .maybeSingle();
    if (res.error) { toast(humanError(res.error)); state.profile = null; return null; }
    state.profile = res.data || null;
    return state.profile;
  }

  async function loadToday() {
    var q = await state.client.rpc('today_question');
    if (q.error) { toast(humanError(q.error)); return; }
    state.question = (q.data && q.data[0]) || null;
    if (!state.question) return;

    var a = await state.client
      .from('answers')
      .select('body,created_at,user_id,photo_path,profiles(username,display_name)')
      .eq('answer_date', state.question.answer_date)
      .order('created_at', { ascending: true });
    if (a.error) { toast(humanError(a.error)); return; }
    state.answers = a.data || [];
    var my = null;
    for (var i = 0; i < state.answers.length; i++) {
      if (state.answers[i].user_id === meId()) my = state.answers[i];
    }
    state.photo = my && my.photo_path ? my.photo_path : null;
  }

  async function loadCircles() {
    var c = await state.client
      .from('circles')
      .select('id,name,invite_code,created_by,created_at,circle_members(user_id,profiles(username,display_name))')
      .order('created_at', { ascending: true });
    if (c.error) { toast(humanError(c.error)); return; }
    state.circles = c.data || [];
  }

  async function signIn() {
    var redirect = window.location.origin + window.location.pathname;
    var res = await state.client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirect, queryParams: { prompt: 'select_account' } }
    });
    if (res.error) toast(humanError(res.error));
  }

  async function signOut() {
    await state.client.auth.signOut();
    state.session = null;
    state.profile = null;
    state.answers = [];
    state.circles = [];
    state.question = null;
    renderWelcome();
  }

  /* ---------------------------------------------------------
     views
     --------------------------------------------------------- */

  function renderWelcome() {
    app.innerHTML =
      '<div class="gate">' +
        '<div class="brand"><span class="dot"></span>تواصل</div>' +
        '<p class="tagline">دايرة صغيرة. سؤال واحد في اليوم.<br>مفيش لايكات، مفيش أرقام، مفيش وجع دماغ.</p>' +
        '<button class="btn btn-gold" data-act="signin">ادخل بجوجل</button>' +
        '<p class="fine">بندخل بحساب جوجل، ومش بنحتفظ بأي باسورد. إجاباتك بتوصل لناس دايرتك بس.</p>' +
      '</div>';
  }

  function renderSetup() {
    app.innerHTML =
      '<div class="gate">' +
        '<div class="brand small"><span class="dot"></span>تواصل</div>' +
        '<h1 style="margin-top:26px">الموقع شغال، ناقص الاتصال</h1>' +
        '<p class="lead">الصفحات جاهزة. عشان تبقى حقيقية وتدخل بحسابك، محتاجة مشروع Supabase بتاعك.</p>' +
        '<ol class="steps">' +
          '<li><b>اعمل مشروع</b> جديد على supabase.com (الخطة المجانية كفاية).</li>' +
          '<li><b>شغّل الملف</b> <code>schema.sql</code> كله مرة واحدة في SQL Editor.</li>' +
          '<li><b>حط القيمتين</b> في <code>config.js</code>: الرابط ومفتاح <code>anon public</code> من Project Settings ← API.</li>' +
        '</ol>' +
        '<p class="fine">بعدها الصفحة دي هتفتح على شاشة الدخول. الخطوات بالتفصيل في <code>README.md</code>.</p>' +
      '</div>';
  }

  function renderFatal(msg) {
    app.innerHTML =
      '<div class="gate">' +
        '<div class="brand small"><span class="dot"></span>تواصل</div>' +
        '<h1 style="margin-top:26px">مش قادر أحمّل</h1>' +
        '<p class="lead">' + esc(msg) + '</p>' +
        '<button class="btn btn-ghost" data-act="reload">جرّب تحديث الصفحة</button>' +
      '</div>';
  }

  function renderOnboarding() {
    app.innerHTML =
      '<div class="page">' +
        '<header class="top"><div class="brand small"><span class="dot"></span>تواصل</div></header>' +
        '<main>' +
          '<h1>اختار اسمك</h1>' +
          '<p class="lead">اليوزر هو اللي أصحابك هيعرفوك بيه جوه الدايرة. حروف إنجليزي صغيرة وأرقام و<code>_</code> أو <code>.</code>، وبيبقى ليك لوحدك.</p>' +
          '<form class="card" data-form="username">' +
            '<label for="u">اليوزر</label>' +
            '<div class="input-wrap"><span class="at">@</span>' +
              '<input id="u" name="username" required minlength="3" maxlength="20" ' +
                'pattern="[a-z0-9][a-z0-9_.]{2,19}" autocomplete="username" autocapitalize="none" ' +
                'spellcheck="false" placeholder="y_._w_._1" dir="ltr"></div>' +
            '<label for="d">الاسم اللي يظهر لأصحابك</label>' +
            '<input id="d" name="display_name" required maxlength="40" placeholder="اسمك" autocomplete="name">' +
            '<button class="btn btn-gold" type="submit">يلا نبدأ</button>' +
          '</form>' +
        '</main>' +
      '</div>';
  }

  function navBar() {
    var tabs = [
      { id: 'home', label: 'النهاردة' },
      { id: 'circles', label: 'دايرتي' },
      { id: 'me', label: 'أنا' }
    ];
    return '<nav class="tabs">' + tabs.map(function (t) {
      return '<button data-act="tab" data-view="' + t.id + '"' +
        (state.view === t.id ? ' class="on"' : '') + '>' + t.label + '</button>';
    }).join('') + '</nav>';
  }

  function topBar() {
    return '<header class="top">' +
      '<div class="brand small"><span class="dot"></span>تواصل</div>' +
      '<span class="who">@' + esc(state.profile.username) + '</span>' +
    '</header>';
  }

  /* photos: shrink on the device, upload to a private bucket,
     show through short-lived signed links */

  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1280;
        var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * scale));
        var h = Math.max(1, Math.round(img.naturalHeight * scale));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) {
          if (!b) { reject(new Error('encode')); return; }
          if (b.size <= 400 * 1024) { resolve(b); return; }
          c.toBlob(function (b2) {
            resolve(b2 && b2.size < b.size ? b2 : b);
          }, 'image/jpeg', 0.6);
        }, 'image/jpeg', 0.8);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function photoTag(path) {
    return '<div class="photo-frame"><img class="ans-photo" data-path="' + esc(path) +
      '" alt="صورة مع الإجابة" loading="lazy" decoding="async"></div>';
  }

  async function photoUrl(path) {
    var hit = signed[path];
    if (hit && hit.exp > Date.now() + 60000) return hit.url;
    var r = await state.client.storage.from('answers').createSignedUrl(path, 3600);
    if (r.error || !r.data) return '';
    signed[path] = { url: r.data.signedUrl, exp: Date.now() + 3600 * 1000 };
    return r.data.signedUrl;
  }

  async function hydratePhotos() {
    var imgs = app.querySelectorAll('img[data-path]');
    for (var i = 0; i < imgs.length; i++) {
      var el = imgs[i];
      if (el.getAttribute('data-loading') === '1') continue;
      el.setAttribute('data-loading', '1');
      var u = await photoUrl(el.getAttribute('data-path'));
      if (!u) continue;
      el.addEventListener('load', function (ev) { ev.target.classList.add('on'); });
      el.src = u;
      if (el.complete && el.naturalWidth) el.classList.add('on');
    }
  }

  async function takePhoto(file) {
    if (!state.question) { toast('استنى السؤال يحمل الأول.'); return; }
    if (file.size > 25 * 1024 * 1024) { toast('الصورة كبيرة أوي.'); return; }
    toast('بنصغّر الصورة…');
    var blob;
    try { blob = await shrink(file); } catch (e) { toast('مش قادر أفتح الصورة دي.'); return; }
    toast('بنرفع الصورة…');
    var path = meId() + '/' + state.question.answer_date + '.jpg';
    var up = await state.client.storage.from('answers')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (up.error) { toast(humanError(up.error)); return; }
    delete signed[path];
    state.photo = path;
    keepText();
    toast('الصورة جاهزة.');
  }

  function keepText() {
    var t = document.getElementById('ans');
    var v = t ? t.value : '';
    render();
    var t2 = document.getElementById('ans');
    if (t2) t2.value = v;
  }

  function photoPicker() {
    var has = state.photo;
    return '<div class="photo-pick">' +
      '<input id="ph" type="file" accept="image/*" hidden>' +
      (has
        ? '<div class="photo-prev"><img data-path="' + esc(has) + '" alt="صورتك" loading="lazy" decoding="async">' +
          '<button type="button" class="btn btn-ghost btn-small" data-act="remove-photo">شيل الصورة</button></div>'
        : '<button type="button" class="btn btn-ghost btn-small" data-act="pick-photo">صورة مع الإجابة</button>') +
      '<p class="fine" style="margin:8px 0 0">' +
        (has ? 'هتتبعت مع الإجابة، ومش هتتشوف غير للي في دايرتك.'
             : 'اختياري. بتتصغّر على موبايلك قبل ما تترفع، ومش بتتشوف غير للي في دايرتك.') +
      '</p>' +
    '</div>';
  }

  function renderHome() {
    var mine = null;
    var others = [];
    var uid = meId();
    state.answers.forEach(function (a) {
      if (a.user_id === uid) mine = a;
      else others.push(a);
    });

    var q = state.question;
    var questionCard = q
      ? '<section class="card q">' +
          '<div class="q-meta">سؤال النهاردة · ' + esc(dateLabel(q.answer_date)) + '</div>' +
          '<h2>' + esc(q.prompt) + '</h2>' +
        '</section>'
      : '<section class="card"><p class="lead" style="margin:0">مش قادر أجيب سؤال النهاردة. اسحب لتحديث الصفحة.</p></section>';

    var answerArea;
    if (mine && !state.editing) {
      answerArea =
        '<section class="card mine">' +
          '<div class="q-meta">إجابتك</div>' +
          (mine.photo_path ? photoTag(mine.photo_path) : '') +
          '<p class="ans-body">' + esc(mine.body) + '</p>' +
          '<div class="btn-row" style="margin-top:14px">' +
            '<button class="btn btn-ghost btn-small" data-act="edit">عدّلها</button>' +
          '</div>' +
        '</section>';
    } else {
      answerArea =
        '<form class="card" data-form="answer">' +
          '<label for="ans">' + (mine ? 'عدّل إجابتك' : 'اكتب إجابتك') + '</label>' +
          '<textarea id="ans" name="body" required maxlength="1000" ' +
            'placeholder="اكتب اللي في دماغك، مفيش حد هيقيّمك هنا.">' +
            (mine ? esc(mine.body) : '') + '</textarea>' +
          photoPicker() +
          '<div class="btn-row">' +
            '<button class="btn btn-gold" type="submit">' + (mine ? 'احفظ' : 'ابعت') + '</button>' +
            (mine ? '<button class="btn btn-ghost" type="button" data-act="cancel-edit">إلغاء</button>' : '') +
          '</div>' +
        '</form>';
    }

    var list;
    if (!others.length) {
      list = state.circles.length
        ? '<div class="empty">لسه محدش جاوب النهاردة غيرك. الدايرة هتظهر هنا أول ما حد يكتب.</div>'
        : '<div class="empty">انت لسه لوحدك هنا. اعمل دايرة من «دايرتي» وابعت الكود لأصحابك.</div>';
    } else {
      list = others.map(function (a) {
        var p = a.profiles || {};
        return '<article class="card ans">' +
          '<div class="ans-head">' +
            '<span class="avatar">' + esc(initial(p.display_name)) + '</span>' +
            '<span class="name">' + esc(p.display_name || 'حد في دايرتك') + '</span>' +
            '<span class="handle">@' + esc(p.username || '') + '</span>' +
            '<span class="ago">' + esc(timeAgo(a.created_at)) + '</span>' +
          '</div>' +
          (a.photo_path ? photoTag(a.photo_path) : '') +
          '<p class="ans-body">' + esc(a.body) + '</p>' +
        '</article>';
      }).join('');
    }

    app.innerHTML =
      '<div class="page">' + topBar() +
        '<main>' + questionCard + answerArea +
          '<h3 class="sec">إجابات دايرتك</h3>' + list +
        '</main>' +
      '</div>' + navBar();
  }

  function renderCircles() {
    var uid = meId();
    var cards = state.circles.map(function (c) {
      var members = (c.circle_members || []).map(function (m) {
        var p = m.profiles || {};
        var mine = m.user_id === uid;
        return '<span class="chip' + (mine ? ' me' : '') + '">@' + esc(p.username || '?') + '</span>';
      }).join('');

      return '<article class="card">' +
        '<h3>' + esc(c.name) + '</h3>' +
        '<div class="code-row">' +
          '<span class="code">' + esc(c.invite_code) + '</span>' +
          '<button class="btn btn-ghost btn-small" data-act="copy" data-code="' + esc(c.invite_code) + '">انسخ الكود</button>' +
        '</div>' +
        '<p class="fine" style="margin:0 0 12px">ابعت الكود ده للي تحبهم يدخلوا الدايرة. اللي مش معاه الكود مش هيشوف حاجة.</p>' +
        '<div class="members">' + members + '</div>' +
      '</article>';
    }).join('');

    app.innerHTML =
      '<div class="page">' + topBar() +
        '<main>' +
          '<h1>دايرتي</h1>' +
          '<p class="lead">الدايرة هي مجموعتك الصغيرة. إجاباتك بتوصل للناس اللي معاك في دوايرك، ومش بتظهر لأي حد براهم.</p>' +
          (cards || '<div class="empty">لسه مفيش دايرة. اعمل واحدة تحت وابعت الكود لأصحابك.</div>') +
          '<div class="card">' +
            '<h3>اعمل دايرة</h3>' +
            '<form data-form="circle-create">' +
              '<input name="name" required maxlength="60" placeholder="مثلاً: أصحابي">' +
              '<button class="btn btn-gold" type="submit">اعملها</button>' +
            '</form>' +
          '</div>' +
          '<div class="card">' +
            '<h3>معاك كود؟</h3>' +
            '<form data-form="circle-join">' +
              '<input name="code" required minlength="6" maxlength="6" dir="ltr" ' +
                'placeholder="ABC123" autocapitalize="characters" spellcheck="false">' +
              '<button class="btn" type="submit">انضم</button>' +
            '</form>' +
          '</div>' +
        '</main>' +
      '</div>' + navBar();
  }

  function renderMe() {
    var p = state.profile;
    app.innerHTML =
      '<div class="page">' + topBar() +
        '<main>' +
          '<h1>أنا</h1>' +
          '<p class="lead">ده اللي أصحابك بيشوفوه.</p>' +
          '<form class="card" data-form="profile">' +
            '<label for="dn">الاسم اللي يظهر</label>' +
            '<input id="dn" name="display_name" required maxlength="40" value="' + esc(p.display_name) + '">' +
            '<label>اليوزر</label>' +
            '<div class="input-wrap"><span class="at">@</span>' +
              '<input value="' + esc(p.username) + '" dir="ltr" disabled>' +
            '</div>' +
            '<button class="btn btn-gold" type="submit">احفظ</button>' +
          '</form>' +
          '<button class="btn btn-ghost" data-act="signout" style="margin-top:6px">اطلع من الحساب</button>' +
          '<p style="margin-top:18px;text-align:center"><a href="./privacy.html" style="color:var(--muted);font-size:13px">الخصوصية</a></p>' +
        '</main>' +
      '</div>' + navBar();
  }

  function render() {
    if (!state.session) { renderWelcome(); return; }
    if (!state.profile) { renderOnboarding(); return; }
    if (state.view === 'circles') renderCircles();
    else if (state.view === 'me') renderMe();
    else renderHome();
    hydratePhotos();
  }

  /* ---------------------------------------------------------
     actions
     --------------------------------------------------------- */

  async function saveUsername(form) {
    var username = String(form.username.value || '').trim().toLowerCase();
    var display = String(form.display_name.value || '').trim();
    if (!/^[a-z0-9][a-z0-9_.]{2,19}$/.test(username)) {
      toast('اليوزر بحروف إنجليزي صغيرة أو أرقام، من ٣ لـ ٢٠ حرف.');
      return;
    }
    var btn = form.querySelector('button[type=submit]');
    busy(btn, true);
    try {
      var res = await state.client.from('profiles').insert({
        id: meId(), username: username, display_name: display
      });
      if (res.error) { toast(humanError(res.error)); return; }
      await loadProfile();
      await Promise.all([loadToday(), loadCircles()]);
      state.view = 'home';
      render();
    } finally {
      busy(btn, false);
    }
  }

  async function saveAnswer(form) {
    var body = String(form.body.value || '').trim();
    if (!body) { toast('اكتب حاجة الأول.'); return; }
    var btn = form.querySelector('button[type=submit]');
    busy(btn, true, 'بيتبعت…');
    try {
      var res = await state.client.from('answers').upsert({
        user_id: meId(),
        answer_date: state.question.answer_date,
        question_id: state.question.id,
        body: body,
        photo_path: state.photo || null
      }, { onConflict: 'user_id,answer_date' });
      if (res.error) { toast(humanError(res.error)); return; }
      state.editing = false;
      await loadToday();
      render();
    } finally {
      busy(btn, false);
    }
  }

  async function createCircle(form) {
    var name = String(form.name.value || '').trim();
    if (!name) { toast('اكتب اسم للدايرة.'); return; }
    var btn = form.querySelector('button[type=submit]');
    busy(btn, true);
    try {
      var res = await state.client.rpc('create_circle', { p_name: name });
      if (res.error) { toast(humanError(res.error)); return; }
      await loadCircles();
      render();
      toast('الدايرة اتفتحت. انسخ الكود وابعته لأصحابك.');
    } finally {
      busy(btn, false);
    }
  }

  async function joinCircle(form) {
    var code = String(form.code.value || '').trim().toUpperCase();
    if (code.length !== 6) { toast('الكود ٦ حروف.'); return; }
    var btn = form.querySelector('button[type=submit]');
    busy(btn, true);
    try {
      var res = await state.client.rpc('join_circle', { p_code: code });
      if (res.error) { toast(humanError(res.error)); return; }
      await Promise.all([loadCircles(), loadToday()]);
      render();
      toast('دخلت الدايرة.');
    } finally {
      busy(btn, false);
    }
  }

  async function saveProfile(form) {
    var display = String(form.display_name.value || '').trim();
    if (!display) { toast('الاسم مينفعش يبقى فاضي.'); return; }
    var btn = form.querySelector('button[type=submit]');
    busy(btn, true);
    try {
      var res = await state.client.from('profiles')
        .update({ display_name: display }).eq('id', meId());
      if (res.error) { toast(humanError(res.error)); return; }
      await loadProfile();
      render();
      toast('اتحفظ.');
    } finally {
      busy(btn, false);
    }
  }

  function copyCode(code, btn) {
    var done = function () {
      var old = btn.textContent;
      btn.textContent = 'اتنسخ';
      setTimeout(function () { btn.textContent = old; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done, function () { toast('انسخه بإيدك: ' + code); });
    } else {
      toast('الكود: ' + code);
    }
  }

  /* ---------------------------------------------------------
     events
     --------------------------------------------------------- */

  app.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');

    if (act === 'signin') { busy(el, true, 'بيفتح جوجل…'); signIn(); }
    else if (act === 'signout') { signOut(); }
    else if (act === 'reload') { window.location.reload(); }
    else if (act === 'tab') { state.view = el.getAttribute('data-view'); state.editing = false; render(); }
    else if (act === 'edit') { state.editing = true; render(); var t = document.getElementById('ans'); if (t) t.focus(); }
    else if (act === 'cancel-edit') { state.editing = false; render(); }
    else if (act === 'copy') { copyCode(el.getAttribute('data-code'), el); }
    else if (act === 'pick-photo') { var inp = document.getElementById('ph'); if (inp) inp.click(); }
    else if (act === 'remove-photo') { state.photo = null; keepText(); }
  });

  app.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.id === 'ph' && t.files && t.files[0]) takePhoto(t.files[0]);
  });

  app.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    var kind = form.getAttribute('data-form');
    if (kind === 'username') saveUsername(form);
    else if (kind === 'answer') saveAnswer(form);
    else if (kind === 'circle-create') createCircle(form);
    else if (kind === 'circle-join') joinCircle(form);
    else if (kind === 'profile') saveProfile(form);
  });

  /* ---------------------------------------------------------
     boot
     --------------------------------------------------------- */

  async function start() {
    if (!state.session) { renderWelcome(); return; }
    await loadProfile();
    if (!state.profile) { renderOnboarding(); return; }
    await Promise.all([loadToday(), loadCircles()]);
    render();
  }

  async function boot() {
    if (!configured()) { renderSetup(); return; }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      renderFatal('مكتبة الاتصال مش راضية تحمل. اتأكد من النت وجرّب تحدّث الصفحة.');
      return;
    }

    state.client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    var got = await state.client.auth.getSession();
    state.session = got.data ? got.data.session : null;

    state.client.auth.onAuthStateChange(function (event, session) {
      if (event === 'SIGNED_OUT') {
        state.session = null;
        state.profile = null;
        renderWelcome();
      }
    });

    await start();
  }

  boot().catch(function (err) {
    console.error(err);
    renderFatal('حصلت مشكلة وأنا بفتح الصفحة. جرّب تحدّث.');
  });
})();

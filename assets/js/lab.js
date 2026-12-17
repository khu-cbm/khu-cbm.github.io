/* =====================================================================
 *  연구실 홈페이지 스크립트
 *  - 공개 페이지: Supabase에서 바로 읽어서 표시 (실패하면 매일 백업본 사용)
 *  - 로그인/가입, 내 정보, 관리자, 갤러리·장비·논문 편집
 * ===================================================================== */
(function () {
  'use strict';

  const C = window.LAB_CONFIG || {};
  const BASE = C.baseurl || '';
  const POSITIONS = C.positions || ['교수', '박사후연구원', '박사수료', '박사과정', '석박사통합과정', '석사수료', '석사과정', '연구원', '학부연구생'];
  const POSITION_EN = {
    '교수': 'Professor', '박사후연구원': 'Postdoctoral Researcher', '박사수료': 'Ph.D. Candidate', '박사과정': 'Ph.D. Student',
    '석박사통합과정': 'Integrated M.S.–Ph.D. Student', '석사수료': 'M.S. Candidate', '석사과정': 'M.S. Student', '연구원': 'Researcher',
    '학부연구생': 'Undergraduate Intern', '졸업생': 'Alumni',
  };
  const ALL_POSITIONS = POSITIONS.concat(['졸업생']);
  // ---- 한/영 전환: 공개 페이지(홈·소개·구성원·논문·소식)만 영어로 바뀝니다. 내 정보·관리자 화면은 한국어.
  const LANG = (() => { try { return localStorage.getItem('lab.lang') === 'en' ? 'en' : 'ko'; } catch (e) { return 'ko'; } })();
  const EN = LANG === 'en';
  const tr = (ko, en) => (EN ? en : ko);
  const posLabel = (pos) => (EN ? POSITION_EN[pos] || pos : pos);
  // 이름 옆 수료 표시는 줄임말로 (전체 이름은 마우스를 올리면 보임)
  const POS_TAG_SHORT = { '박사수료': ['박사수료', 'Ph.D. Cand.'], '석사수료': ['석사수료', 'M.S. Cand.'] };
  const posTag = (pos) => (POS_TAG_SHORT[pos] ? POS_TAG_SHORT[pos][EN ? 1 : 0] : posLabel(pos));
  const nameMain = (m) => (EN ? m.name_en || m.name : m.name);
  const nameSub = (m) => (EN ? (m.name_en ? m.name : '') : m.name_en || '');
  const CAT_EN = { '모션캡처': 'Motion Capture', '힘·압력 측정': 'Force & Pressure', '근전도': 'EMG', 'IMU·웨어러블': 'IMU & Wearables', '컴퓨터·소프트웨어': 'Computers & Software', '기타': 'Other' };
  // 저장 후 자동 번역 요청 (Supabase Edge Function 'translate'). 실패해도 저장에는 영향 없음
  const HANGUL = /[\uac00-\ud7a3]/;
  function autoTranslate(table, id) {
    if (!sb || !id) return Promise.resolve(null);
    return sb.functions.invoke('translate', { body: { table, id } }).then((r) => r.data).catch(() => null);
  }
  // 영어 화면에서 쓸 값: 번역본이 있으면 번역본
  const en = (row, f) => (EN && row && row[f + '_en'] && HANGUL.test(row[f] || '') ? row[f + '_en'] : (row ? row[f] : ''));
  const STATUS_EN = { '사용 가능': 'Available', '대여 중': 'On loan', '점검·수리 중': 'Under maintenance', '사용 중지': 'Retired' };
  const DEGREES = [['박사', 'Ph.D.'], ['박사수료', 'Ph.D. Candidate'], ['석사', 'M.S.'], ['석사수료', 'M.S. Candidate'], ['박사후연구원', 'Postdoc'], ['연구원', 'Researcher'], ['학사', 'B.S.']];
  // 학위 자동 채움: 직위를 바꾸면 학위를 올려 줍니다 (내려가지는 않음, 손으로 고르면 그 값을 씀)
  const DEG_RANK = { '': 0, '학사': 1, '연구원': 1, '석사수료': 2, '석사': 3, '박사수료': 4, '박사': 5, '박사후연구원': 5 };
  // 학생 직위(과정·수료)에서 학생이 아닌 직위(연구원·졸업생 등)로 옮기면 학위를 받은 것으로 봅니다.
  function autoDegree(oldPos, newPos, cur) {
    const ms = ['석사과정', '석사수료'], phd = ['박사과정', '박사수료', '석박사통합과정'];
    const student = ms.concat(phd, ['학부연구생']);
    cur = cur || '';
    if (newPos === '졸업생' && oldPos === '박사후연구원') return '박사후연구원';
    let next = '';
    if (!student.includes(newPos)) {
      if (ms.includes(oldPos)) next = '석사';
      else if (phd.includes(oldPos)) next = '박사';
      else if (oldPos === '학부연구생') next = '학사';
      else if (newPos === '졸업생' && cur === '석사수료') next = '석사';
      else if (newPos === '졸업생' && cur === '박사수료') next = '박사';
      else if (newPos === '졸업생' && oldPos === '연구원') next = '연구원';
      if (newPos === '박사후연구원' && (DEG_RANK[next] || 0) < DEG_RANK['박사']) next = '박사';
    } else if (phd.includes(newPos) && ms.includes(oldPos)) next = '석사';
    else if (ms.includes(newPos) && oldPos === '학부연구생') next = '학사';
    return (DEG_RANK[next] || 0) > (DEG_RANK[cur] || 0) ? next : cur;
  }
  const YEARS = (() => { const y = new Date().getFullYear() + 1; return Array.from({ length: y - 1989 }, (_, i) => String(y - i)); })();
  const CATEGORIES = ['모션캡처', '힘·압력 측정', '근전도', 'IMU·웨어러블', '컴퓨터·소프트웨어', '기타'];
  const STATUSES = ['사용 가능', '대여 중', '점검·수리 중', '사용 중지'];
  const NEWS_CATEGORIES = ['공지', '논문', '수상', '학회·발표', '행사', '영상', '기타'];
  const STATUS_CLASS = { '사용 가능': 'ok', '대여 중': 'busy', '점검·수리 중': 'warn', '사용 중지': 'off' };

  const configured = !!(C.supabaseUrl && C.supabaseKey && !/YOUR-PROJECT/.test(C.supabaseUrl));
  const sb = configured && window.supabase ? window.supabase.createClient(C.supabaseUrl, C.supabaseKey) : null;

  // ------------------------------------------------------------------ utils
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = (v) => esc(v).replace(/\n/g, '<br>');
  const link = (p) => BASE + p;
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
  const PLACEHOLDER = link('/assets/img/placeholder-person.svg');
  const imgUrl = (u) => (/^https:\/\//i.test(String(u || '')) ? String(u) : '');
  const byKo = (a, b) => String(a || '').localeCompare(String(b || ''), 'ko');
  // 서열: 직위 순서 → 관리자가 정한 순서(sort_order) → 이름
  const posRank = (p) => { const i = ['교수', '박사후연구원', '박사수료', '박사과정', '석박사통합과정', '석사수료', '석사과정', '연구원', '학부연구생', '졸업생'].indexOf(p); return i < 0 ? 50 : i; };
  const rankSort = (a, b) => posRank(a.position) - posRank(b.position) || (a.sort_order || 100) - (b.sort_order || 100) || byKo(a.name, b.name);

  function toast(msg, type) {
    let box = $('#toast-box');
    if (!box) { box = document.createElement('div'); box.id = 'toast-box'; document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast ' + (type || '');
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 3500);
  }

  function errMsg(e) {
    const m = (e && (e.message || e.error_description || e.msg)) || String(e);
    if (/duplicate key.*publications_key/i.test(m)) return '이미 등록된 논문입니다.';
    if (/duplicate key.*members_user_id/i.test(m)) return '이미 구성원 카드가 있습니다.';
    if (/row-level security|permission denied/i.test(m)) return '권한이 없습니다. 승인된 계정인지 확인해 주세요.';
    if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 맞지 않습니다.';
    if (/Email not confirmed/i.test(m)) return '메일 인증을 먼저 완료해 주세요. 받은편지함(스팸함 포함)을 확인하세요.';
    if (/User already registered/i.test(m)) return '이미 가입된 이메일입니다. 로그인하거나 비밀번호 찾기를 이용하세요.';
    if (/Password should be/i.test(m)) return '비밀번호는 8자 이상으로 정해 주세요.';
    if (/same_password|should be different/i.test(m)) return '이전과 다른 비밀번호를 정해 주세요.';
    if (/rate limit/i.test(m)) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    if (/check constraint/i.test(m)) return '입력값을 확인해 주세요. (주소는 https:// 로 시작, 글자 수 제한)';
    if (/exceeded the maximum allowed size|Payload too large/i.test(m)) return '파일 용량이 너무 큽니다 (최대 50MB).';
    return m;
  }

  // ------------------------------------------------------------------ data
  let snapshotP = null;
  function snapshot() {
    if (!snapshotP) {
      snapshotP = fetch(link('/assets/data/snapshot.json'), { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    }
    return snapshotP;
  }

  async function load(table) {
    if (sb) {
      try {
        const { data, error } = await sb.from(table).select('*');
        if (!error && data) return data;
        console.warn('[lab] ' + table, error);
      } catch (e) { console.warn('[lab] ' + table, e); }
    }
    const s = await snapshot();
    return s[table] || [];
  }

  // ------------------------------------------------------------------ auth
  const Auth = { session: null, account: null, member: null };
  Auth.approved = () => !!(Auth.account && Auth.account.status === 'approved');
  Auth.admin = () => Auth.approved() && !!Auth.account.is_admin;
  Auth.uid = () => (Auth.session ? Auth.session.user.id : null);

  async function refreshAuth() {
    Auth.session = null; Auth.account = null; Auth.member = null;
    if (!sb) return Auth;
    const { data } = await sb.auth.getSession();
    Auth.session = data.session;
    if (Auth.session) {
      const uid = Auth.session.user.id;
      const acc = await sb.from('accounts').select('*').eq('user_id', uid).maybeSingle();
      Auth.account = acc.data || null;
      if (Auth.approved()) {
        const m = await sb.from('members').select('*').eq('user_id', uid).maybeSingle();
        Auth.member = m.data || null;
      }
    }
    return Auth;
  }
  const authReady = refreshAuth().catch((e) => { console.warn(e); return Auth; });

  if (sb) {
    sb.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY' && !/\/login\//.test(location.pathname + location.search)) {
        location.href = link('/login/?mode=reset');
      }
    });
  }

  async function logout() {
    if (sb) await sb.auth.signOut();
    location.href = link('/');
  }

  function renderAuthNav() {
    const el = $('#auth-nav');
    if (!el) return;
    if (!sb) { el.innerHTML = ''; return; }
    if (!Auth.session) {
      el.innerHTML = `<a href="${link('/login/')}">${tr('로그인', 'Login')}</a>`;
    } else if (!Auth.approved()) {
      el.innerHTML = `<span class="muted small">승인 대기</span><a href="#" data-logout>로그아웃</a>`;
    } else {
      el.innerHTML = `<a href="${link('/my/')}">${tr('내 정보', 'My page')}</a>` +
        (Auth.admin() ? `<a href="${link('/admin/')}">관리자<span class="nav-badge" data-pending hidden></span></a>` : '') +
        `<a href="#" data-logout>${tr('로그아웃', 'Logout')}</a>`;
      if (Auth.admin()) {
        sb.from('accounts').select('user_id', { count: 'exact', head: true }).eq('status', 'pending').then(({ count }) => {
          const b = $('[data-pending]', el); if (b && count) { b.textContent = count; b.hidden = false; b.title = `가입 승인 대기 ${count}명`; }
        });
      }
    }
    $$('[data-logout]', el).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); logout(); }));
  }

  // ------------------------------------------------------------------ images
  async function resizeImage(file, opts) {
    const max = (opts && opts.max) || 1600;
    const square = (opts && opts.square) || 0;
    let img;
    try { img = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { img = null; }
    if (!img) {
      img = await new Promise((res, rej) => {
        const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('사진을 읽을 수 없습니다.'));
        i.src = URL.createObjectURL(file);
      });
    }
    let sx = 0, sy = 0, sw = img.width, sh = img.height, dw, dh;
    if (square) {
      const s = Math.min(sw, sh);
      sx = (sw - s) / 2; sy = (sh - s) * 0.4; sw = sh = s;
      dw = dh = Math.min(square, s);
    } else {
      const r = Math.min(1, max / Math.max(sw, sh));
      dw = Math.round(sw * r); dh = Math.round(sh * r);
    }
    const cv = document.createElement('canvas');
    cv.width = dw; cv.height = dh;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    return new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.85));
  }

  async function uploadImage(file, kind, opts) {
    if (!/^image\//.test(file.type)) throw new Error('사진 파일만 올릴 수 있습니다.');
    const blob = await resizeImage(file, opts);
    const path = `${Auth.uid()}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await sb.storage.from('media').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw error;
    return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
  }

  async function uploadVideo(file) {
    if (!/^video\/(mp4|webm|quicktime)$/.test(file.type)) throw new Error('영상은 mp4, webm, mov 파일만 올릴 수 있습니다.');
    if (file.size > 50 * 1024 * 1024) throw new Error(`"${file.name}" 은(는) 50MB가 넘습니다. 긴 영상은 YouTube에 올리고 링크를 넣어 주세요.`);
    const ext = file.type === 'video/webm' ? 'webm' : file.type === 'video/quicktime' ? 'mov' : 'mp4';
    const path = `${Auth.uid()}/video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const { error } = await sb.storage.from('media').upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
  }
  function youtubeId(u) {
    const m = String(u || '').match(/^https:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : null;
  }
  // 링크의 시작 시각(t=70, t=70s, t=1m10s, start=70, t=1:10)을 초로
  function youtubeStart(u) {
    const m = String(u || '').match(/[?&#](?:t|start)=([0-9hms:]+)/i);
    if (!m) return 0;
    const v = m[1].toLowerCase();
    let sec = 0;
    if (/^\d+$/.test(v)) sec = +v;
    else if (/^\d+(?::\d{1,2}){1,2}$/.test(v)) sec = v.split(':').reduce((a, x) => a * 60 + +x, 0);
    else { const h = /(\d+)h/.exec(v), mi = /(\d+)m/.exec(v), se = /(\d+)s/.exec(v); sec = (h ? +h[1] * 3600 : 0) + (mi ? +mi[1] * 60 : 0) + (se ? +se[1] : 0); }
    return sec > 0 && sec < 86400 ? Math.floor(sec) : 0;
  }

  // ------------------------------------------------------------------ forms & modal
  function fieldHTML(f, val) {
    const id = 'f-' + f.name;
    const req = f.required ? ' required' : '';
    const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
    const help = f.help ? `<small class="help">${esc(f.help)}</small>` : '';
    let input;
    if (f.type === 'textarea') {
      input = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 4}"${ph}${req}>${esc(val)}</textarea>`;
    } else if (f.type === 'select') {
      input = `<select id="${id}" name="${f.name}"${req}>` +
        (f.empty ? `<option value="">${esc(f.empty)}</option>` : '') +
        f.options.map((o) => { const v = typeof o === 'object' ? o.value : o, l = typeof o === 'object' ? o.label : o; return `<option value="${esc(v)}"${v === val ? ' selected' : ''}>${esc(l)}</option>`; }).join('') +
        `</select>`;
    } else if (f.type === 'photo') {
      input = `<div class="photo-field">
          <img class="photo-preview${f.square ? ' round' : ''}" src="${esc(imgUrl(val) || PLACEHOLDER)}" alt="">
          <div>
            <input type="file" id="${id}" name="${f.name}" accept="image/*">
            ${val ? `<label class="check"><input type="checkbox" name="${f.name}__remove"> 사진 지우기</label>` : ''}
          </div>
        </div>`;
    } else if (f.type === 'files') {
      input = `<input type="file" id="${id}" name="${f.name}" accept="${f.accept || 'image/*'}" multiple${req}>`;
    } else if (f.type === 'authors') {
      input = `<div class="author-box">
          <div class="author-tokens" data-author-tokens></div>
          <div class="author-pick" data-author-pick></div>
          <div class="author-add"><input type="text" data-author-input placeholder="외부 저자 이름 (영문, 예: Gildong Hong)"><button type="button" class="btn btn-sm btn-ghost" data-author-add>추가</button></div>
        </div>`;
    } else if (f.type === 'members') {
      input = `<div class="check-grid">` + f.options.map((m) =>
        `<label class="check"><input type="checkbox" name="${f.name}" value="${esc(m.id)}"${(val || []).includes(m.id) ? ' checked' : ''}> ${esc(m.name)}</label>`).join('') + `</div>`;
    } else {
      input = `<input type="${f.type || 'text'}" id="${id}" name="${f.name}" value="${esc(val)}"${ph}${req}>`;
    }
    return `<div class="field${f.wide ? ' wide' : ''}${f.only ? '" data-only="' + f.only.join(' ') : ''}"><label for="${id}">${esc(f.label)}${f.required ? ' *' : ''}</label>${input}${help}</div>`;
  }

  function formHTML(fields, values) {
    return fields.map((f) => (f.section ? `<h4 class="form-section">${esc(f.section)}</h4>${f.note ? `<p class="help">${esc(f.note)}</p>` : ''}`
      : fieldHTML(f, values ? values[f.name] : ''))).join('');
  }

  function readForm(form, fields) {
    const out = {};
    fields.forEach((f) => {
      if (f.section) return;
      if (f.type === 'authors') return;
      if (f.type === 'photo' || f.type === 'files') {
        const inp = form.elements[f.name];
        out[f.name] = inp && inp.files ? Array.from(inp.files) : [];
        const rm = form.elements[f.name + '__remove'];
        out[f.name + '__remove'] = !!(rm && rm.checked);
      } else if (f.type === 'members') {
        out[f.name] = $$(`input[name="${f.name}"]:checked`, form).map((i) => i.value);
      } else {
        out[f.name] = (form.elements[f.name].value || '').trim();
      }
    });
    return out;
  }

  function bindPhotoPreview(root) {
    $$('.photo-field input[type=file]', root).forEach((inp) => {
      inp.addEventListener('change', () => {
        const img = inp.closest('.photo-field').querySelector('.photo-preview');
        if (inp.files[0]) img.src = URL.createObjectURL(inp.files[0]);
      });
    });
  }

  function openModal(title, bodyHTML, onSubmit, opts) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></div>
        <form class="modal-body form-grid" novalidate>${bodyHTML}
          <div class="form-error" hidden></div>
          <div class="form-actions wide">
            ${opts && opts.danger ? `<button type="button" class="btn btn-danger" data-danger>${esc(opts.danger.label)}</button>` : ''}
            <span class="spacer"></span>
            <button type="button" class="btn btn-ghost" data-close>취소</button>
            <button type="submit" class="btn btn-primary">${esc((opts && opts.submit) || '저장')}</button>
          </div>
        </form></div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('modal-open');
    const form = $('form', wrap);
    const close = () => { wrap.remove(); document.body.classList.remove('modal-open'); };
    $$('[data-close]', wrap).forEach((b) => b.addEventListener('click', close));
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    bindPhotoPreview(wrap);
    const errBox = $('.form-error', wrap);
    const run = async (fn, btn) => {
      errBox.hidden = true;
      const old = btn.textContent; btn.disabled = true; btn.textContent = '처리 중…';
      try { await fn(form); close(); } catch (e) {
        errBox.textContent = errMsg(e); errBox.hidden = false;
      } finally { btn.disabled = false; btn.textContent = old; }
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      run(onSubmit, $('button[type=submit]', form));
    });
    if (opts && opts.danger) {
      $('[data-danger]', wrap).addEventListener('click', (e) => {
        if (!confirm(opts.danger.confirm || '정말 삭제할까요?')) return;
        run(opts.danger.action, e.currentTarget);
      });
    }
    if (opts && opts.onOpen) opts.onOpen(form);
    const first = $('input:not([type=file]):not([type=checkbox]), textarea, select', form);
    if (first) first.focus();
    return form;
  }

  // ------------------------------------------------------------------ member form
  const memberFields = (admin) => [
    { name: 'name', label: '이름', required: true },
    { name: 'name_en', label: '영문 이름', placeholder: 'Gildong Hong' },
    { name: 'position', label: '직위', type: 'select', options: ALL_POSITIONS, required: true },
    { name: 'email', label: '연구용 이메일', type: 'email' },
    { name: 'education', label: '학력', type: 'textarea', rows: 3, wide: true, placeholder: 'M.S., 경희대학교 체육학과 (2025)\nB.S., 경희대학교 (2023)', help: '한 줄에 하나씩 적어 주세요.' },
    { name: 'bio', label: '자기소개', type: 'textarea', wide: true, help: '2~3문장을 권장합니다.' },
    { name: 'photo_url', label: '프로필 사진', type: 'photo', square: true, wide: true, help: '정사각형으로 자동으로 잘리고 크기가 줄어듭니다.' },
    { section: '논문 자동 수집' , note: '등록해 두면 매주 논문이 자동으로 추가됩니다.' },
    { name: 'orcid', label: 'ORCID', placeholder: '0000-0002-1825-0097', help: '모르면 영문 이름을 적고 "찾기"를 누르세요. 없으면 orcid.org 에서 무료로 만들 수 있습니다.' },
    { name: 'semantic_scholar', label: 'Semantic Scholar 저자 ID (선택)', placeholder: '숫자 또는 저자 페이지 주소', help: '"찾기"로 고르면 ORCID에 없는 논문까지 가져옵니다.' },
    { name: 'openalex', label: 'OpenAlex 저자 ID (선택)', placeholder: 'A5012345678 또는 openalex.org 주소', help: 'ORCID가 없어도 됩니다. 매주 영문 이름·소속으로 후보를 찾아 여기 아래에 보여 줍니다. 본인을 고르고 저장하세요.' },
    { name: 'homepage', label: '개인 홈페이지 (선택)', placeholder: 'https://' },
    { section: '학위 · 학위논문', note: '직위를 바꾸면 학위가 자동으로 채워집니다(예: 석사과정·석사수료 → 연구원·졸업생이면 석사, 박사과정·박사수료 → 연구원·졸업생이면 박사). 다르면 직접 고르세요. 학위(석사·박사)와 학위논문 제목을 넣으면 논문 페이지 Thesis와 구성원 카드에 표시됩니다.' },
    { name: 'degree', label: '학위', type: 'select', options: DEGREES.map((d) => d[0]), empty: '선택 안 함' },
    { name: 'grad_year', label: '졸업 연도', type: 'select', options: YEARS, empty: '선택 안 함' },
    { name: 'thesis', label: '학위논문 제목', wide: true },
    { name: 'current_position', label: '현재 소속', placeholder: 'OO대학교 박사과정 / OO기업 연구원', wide: true },
  ].concat(admin ? [
    { section: '관리자 전용' },
    { name: 'sort_order', label: '정렬 순서 (작을수록 앞)', type: 'number' },
    { name: 'pub_from', label: '논문 표시 시작 연도', type: 'number', placeholder: '예: 2020' },
    { name: 'pub_until', label: '논문 표시 끝 연도', type: 'number', placeholder: '예: 2026' },
  ] : []);

  function cleanMember(v) {
    const out = {};
    ['name', 'name_en', 'position', 'email', 'research', 'education', 'bio', 'degree', 'grad_year', 'thesis', 'current_position'].forEach((k) => {
      if (k in v) out[k] = v[k];
    });
    if (out.name_en) out.name_en = capWords(out.name_en);
    if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) throw new Error('이메일 형식이 올바르지 않습니다.');
    if (v.grad_year && !/^(19|20)\d{2}$/.test(v.grad_year)) throw new Error('졸업 연도를 목록에서 골라 주세요.');
    let orcid = (v.orcid || '').replace(/^https?:\/\/orcid\.org\//i, '').trim();
    if (orcid && !/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(orcid)) throw new Error('ORCID는 0000-0000-0000-0000 형식입니다.');
    out.orcid = orcid;
    let s2 = (v.semantic_scholar || '').trim().replace(/\/+$/, '');
    if (s2) { const m = s2.match(/(\d+)$/); if (!m) throw new Error('Semantic Scholar 저자 ID는 숫자입니다.'); s2 = m[1]; }
    out.semantic_scholar = s2;
    if ('openalex' in v) {
      const oa = (v.openalex || '').trim();
      const om = oa.match(/\b(A\d{5,})\b/i);
      if (oa && !om) throw new Error('OpenAlex 저자 ID는 A로 시작하는 번호입니다 (예: A5012345678).');
      out.openalex = om ? om[1].toUpperCase() : '';
    }
    for (const k of ['scholar_url', 'homepage']) {
      if (v[k] && !safeUrl(v[k])) throw new Error('주소는 http:// 또는 https:// 로 시작해야 합니다.');
      out[k] = v[k] || '';
    }
    if ('sort_order' in v) out.sort_order = v.sort_order === '' ? 100 : parseInt(v.sort_order, 10);
    if ('pub_from' in v) out.pub_from = v.pub_from ? parseInt(v.pub_from, 10) : null;
    if ('pub_until' in v) out.pub_until = v.pub_until ? parseInt(v.pub_until, 10) : null;
    return out;
  }

  async function saveMember(form, existing, admin) {
    const fields = memberFields(admin);
    const v = readForm(form, fields);
    const row = cleanMember(v);
    if (v.photo_url__remove) row.photo_url = '';
    if (v.photo_url.length) row.photo_url = await uploadImage(v.photo_url[0], 'profile', { square: 600 });
    let res;
    if (existing && existing.id) res = await sb.from('members').update(row).eq('id', existing.id).select().maybeSingle();
    else res = await sb.from('members').insert(row).select().maybeSingle();
    if (res.error) throw res.error;
    if (!res.data) throw new Error('저장되지 않았습니다. 권한을 확인해 주세요.');
    autoTranslate('members', res.data.id);
    return res.data;
  }

  // ORCID / Semantic Scholar 찾기: 영문 이름으로 검색해서 고르면 칸이 채워짐
  // 이메일이 ORCID에 공개돼 있으면 그 이메일로 ORCID를 바로 찾습니다 (정확히 한 명일 때만)
  async function orcidByEmail(email) {
    email = String(email || '').trim();
    if (!/^[^@\s"]+@[^@\s"]+\.[^@\s"]+$/.test(email)) return null;
    try {
      const r = await fetch('https://pub.orcid.org/v3.0/expanded-search/?rows=2&q=' + encodeURIComponent(`email:"${email}"`), { headers: { Accept: 'application/json' } });
      if (!r.ok) return null;
      const d = await r.json(); const x = d['expanded-result'] || [];
      return x.length === 1 && /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(x[0]['orcid-id']) ? { id: x[0]['orcid-id'], name: `${x[0]['given-names'] || ''} ${x[0]['family-names'] || ''}`.trim() } : null;
    } catch (e) { return null; }
  }

  // OpenAlex: 매주 자동 업데이트가 찾아 둔 후보를 칸 아래에 보여 줌 (고르면 칸이 채워짐)
  function oaCandidates(m) {
    const rej = new Set((m && m.openalex_rejected) || []);
    return ((m && m.openalex_candidates) || []).filter((c) => c && c.id && !rej.has(c.id));
  }
  function oaCandHTML(c) {
    const recent = (c.recent || []).map((w) => `${w.y || ''} ${w.t || ''}`.trim()).join(' / ');
    return `<strong>${esc(c.name || '')} · 논문 ${esc(c.works || 0)}편${c.note ? ` <em class="oa-note">✓ ${esc(c.note)}</em>` : ''}</strong><span>${esc(c.inst || '소속 정보 없음')}${recent ? ' — ' + esc(recent) : ''}</span>`;
  }
  function attachOpenAlex(form, member) {
    const inp = form.elements.openalex;
    const list = oaCandidates(member);
    if (!inp || !list.length || inp.value.trim()) return;
    const panel = document.createElement('div');
    panel.className = 'finder';
    panel.innerHTML = `<p class="small muted">자동으로 찾은 후보입니다. 본인이면 누르세요 (소속·논문으로 확인):</p>` +
      list.map((c, i) => `<button type="button" class="finder-item" data-i="${i}">${oaCandHTML(c)}</button>`).join('');
    inp.closest('.field').appendChild(panel);
    $$('.finder-item', panel).forEach((b) => b.addEventListener('click', () => {
      inp.value = list[+b.dataset.i].id; panel.hidden = true; toast('OpenAlex ID를 채웠습니다. 저장을 눌러 주세요.', 'ok');
    }));
  }

  function attachIdFinders(form, member) {
    attachOpenAlex(form, member);
    autoCap(form.elements.name_en);
    const add = (fieldName, label, search) => {
      const inp = form.elements[fieldName];
      if (!inp) return;
      const field = inp.closest('.field');
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn btn-ghost btn-sm'; btn.textContent = '찾기';
      field.querySelector('label').appendChild(btn);
      const panel = document.createElement('div');
      panel.className = 'finder'; panel.hidden = true;
      field.appendChild(panel);
      btn.addEventListener('click', async () => {
        const en = (form.elements.name_en && form.elements.name_en.value.trim()) || '';
        const name = en || (form.elements.name && form.elements.name.value.trim()) || '';
        if (!en) { toast('영문 이름을 먼저 적어 주세요. (예: Gildong Hong)', 'err'); if (form.elements.name_en) form.elements.name_en.focus(); return; }
        panel.hidden = false; panel.innerHTML = '<p class="muted small">찾는 중…</p>';
        try {
          const list = await search(name);
          if (!list.length) { panel.innerHTML = `<p class="muted small">"${esc(name)}"(으)로 찾은 ${label} 기록이 없습니다. 영문 이름 철자를 확인하거나 비워 두세요.</p>`; return; }
          panel.innerHTML = `<p class="small muted">본인을 고르세요 (소속·논문으로 확인):</p>` + list.map((x, i) =>
            `<button type="button" class="finder-item" data-i="${i}"><strong>${esc(x.title)}</strong><span>${esc(x.sub)}</span></button>`).join('') +
            `<button type="button" class="link-btn small" data-close-finder>닫기</button>`;
          $$('.finder-item', panel).forEach((b) => b.addEventListener('click', () => {
            inp.value = list[+b.dataset.i].id; panel.hidden = true; toast(`${label}를 채웠습니다. 저장을 눌러 주세요.`, 'ok');
          }));
          $('[data-close-finder]', panel).addEventListener('click', () => { panel.hidden = true; });
        } catch (e) { panel.innerHTML = `<p class="muted small">검색에 실패했습니다. 잠시 후 다시 시도해 주세요.</p>`; }
      });
    };
    add('orcid', 'ORCID', async (name) => {
      const parts = name.split(/\s+/);
      const q = parts.length >= 2 ? `given-names:${parts.slice(0, -1).join(' ')} AND family-name:${parts[parts.length - 1]}` : name;
      const [byMail, r] = await Promise.all([orcidByEmail(form.elements.email && form.elements.email.value),
        fetch('https://pub.orcid.org/v3.0/expanded-search/?rows=10&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } })]);
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      const mailHit = byMail ? [{ id: byMail.id, title: `${byMail.name} · ${byMail.id}`, sub: '✓ 이메일이 일치하는 ORCID', khu: true }] : [];
      return mailHit.concat((d['expanded-result'] || []).filter((x) => !byMail || x['orcid-id'] !== byMail.id).map((x) => ({
        id: x['orcid-id'], title: `${x['given-names'] || ''} ${x['family-names'] || ''} · ${x['orcid-id']}`,
        sub: (x['institution-name'] || []).slice(0, 3).join(', ') || '소속 정보 없음',
        khu: (x['institution-name'] || []).some((n) => /kyung\s*hee|경희/i.test(n)),
      })).sort((a, b) => (b.khu ? 1 : 0) - (a.khu ? 1 : 0)));
    });
    add('semantic_scholar', 'Semantic Scholar ID', async (name) => {
      const r = await fetch('https://api.semanticscholar.org/graph/v1/author/search?limit=8&fields=name,paperCount,papers.title,papers.year&query=' + encodeURIComponent(name));
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      return (d.data || []).filter((a) => a.paperCount > 0).map((a) => {
        const ps = (a.papers || []).slice().sort((x, y) => (y.year || 0) - (x.year || 0)).slice(0, 2);
        return { id: a.authorId, title: `${a.name} · 논문 ${a.paperCount}편`, sub: ps.map((p) => `${p.year || ''} ${p.title || ''}`).join(' / ') || '-' };
      });
    });
  }

  function editMemberModal(member, admin, after) {
    openModal(member && member.id ? `${member.name} 정보 수정` : '구성원 추가', formHTML(memberFields(admin), member || { position: '석사과정' }),
      async (form) => { await saveMember(form, member, admin); toast('저장했습니다.', 'ok'); if (after) after(); },
      admin && member && member.id ? {
        onOpen: (f) => { attachIdFinders(f, member); wireDegree(f); },
        danger: { label: '구성원 삭제', confirm: `${member.name} 님을 홈페이지에서 완전히 삭제할까요? (계정은 남습니다)`,
          action: async () => { const r = await sb.from('members').delete().eq('id', member.id); if (r.error) throw r.error; toast('삭제했습니다.'); if (after) after(); } },
      } : { onOpen: (f) => { attachIdFinders(f, member); wireDegree(f); } });
  }

  // 직위를 바꾸면 학위·졸업 연도를 자동으로 채움 (학위를 손으로 고른 뒤에는 건드리지 않음)
  function wireDegree(form) {
    const pos = form.elements.position, deg = form.elements.degree, yr = form.elements.grad_year;
    if (!pos || !deg) return;
    const startPos = pos.value, startDeg = deg.value, startYear = yr ? yr.value : '';
    let manual = false;
    if (yr) yr.addEventListener('change', () => { delete yr.dataset.auto; });
    deg.addEventListener('change', () => { manual = true; });
    const note = document.createElement('p'); note.className = 'help ok-note'; note.hidden = true;
    deg.closest('.field').appendChild(note);
    pos.addEventListener('change', () => {
      if (manual) return;
      const next = autoDegree(startPos, pos.value, startDeg);
      deg.value = next;
      // 졸업 연도: 학위가 새로 생기면 올해로 채우고, 직위를 되돌리면 자동으로 넣은 연도도 되돌림
      if (yr && next !== startDeg && ['석사', '박사', '학사'].includes(next)) { if (!yr.value || yr.dataset.auto) { yr.value = String(new Date().getFullYear()); yr.dataset.auto = '1'; } }
      else if (yr && yr.dataset.auto) { yr.value = startYear; delete yr.dataset.auto; }
      note.hidden = next === startDeg;
      note.textContent = next ? `직위에 맞춰 학위를 '${next}'(으)로 채웠습니다. 다르면 바꿔 주세요.` : '';
    });
  }

  // ------------------------------------------------------------------ pieces
  function memberCard(m, pubsByMember, wide) {
    const myPubs = (pubsByMember && pubsByMember[m.id]) || [];
    const links = [];
    if (m.email) links.push(`<a href="mailto:${esc(m.email)}">${esc(m.email)}</a>`);
    if (safeUrl(m.homepage)) links.push(`<a href="${esc(safeUrl(m.homepage))}" target="_blank" rel="noopener">${tr('홈페이지', 'Homepage')}</a>`);
    const editable = Auth.admin() || (Auth.approved() && m.user_id === Auth.uid());
    const n = wide ? 5 : 2;
    const kind = (p) => (p.pub_type === 'conference' ? (presLabel(p.presentation) || 'Conference') : PUB_TYPES[typeOf(p)]);
    const pubsHTML = !myPubs.length ? `<div class="member-pubs"><div class="member-pubs-head">${tr('최근 연구 실적', 'Recent work')}</div><p class="muted small">${tr('아직 등록된 실적이 없습니다.', 'Nothing listed yet.')}</p></div>` : `<div class="member-pubs">
        <div class="member-pubs-head">${tr('최근 연구 실적', 'Recent work')} <span class="count">${myPubs.length}</span></div>
        <ul>${myPubs.slice(0, n).map((p) => {
          const u = safeUrl(p.url) || (p.doi ? 'https://doi.org/' + p.doi : '');
          const when = (p.pub_type === 'conference' || p.pub_type === 'patent') && p.event_date ? String(p.event_date).slice(0, 7).replace('-', '.') : (p.year || '');
          const t = esc(en(p, 'title')) + (when ? ` <span class="muted">(${esc(when)})</span>` : '');
          return `<li title="${esc(en(p, 'title'))}"><span class="kind ${{ conference: 'conf', thesis: 'thesis', patent: 'patent' }[p.pub_type] || 'jour'}">${esc(kind(p))}</span>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t}</li>`;
        }).join('')}</ul>
        <a class="more small" href="${link('/publications/')}?member=${esc(m.slug)}">${myPubs.length > n ? tr(`전체 ${myPubs.length}건 보기 →`, `See all ${myPubs.length} →`) : tr('연구 실적 페이지에서 보기 →', 'See on publications page →')}</a>
      </div>`;
    return `<article class="card member${wide ? ' member-wide' : ''}${m.visible === false ? ' is-hidden' : ''}" id="${esc(m.slug)}">
      <div class="member-photo"><img src="${esc(imgUrl(m.photo_url) || PLACEHOLDER)}" alt="${esc(m.name)}" loading="lazy"></div>
      <div class="member-body"><div class="member-info">
        <h3>${esc(nameMain(m))}${nameSub(m) ? ` <span class="name-en">${esc(nameSub(m))}</span>` : ''}${(() => { const t = degreeTag(m); return t ? ` <span class="pos-tag" title="${esc(t[1])}">${esc(t[0])}</span>` : ''; })()}</h3>
        ${en(m, 'education') ? `<ul class="member-edu">${en(m, 'education').split('\n').map((x) => x.trim()).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${en(m, 'bio') ? (wide ? `<ul class="member-edu member-career">${String(en(m, 'bio')).split('\n').map((x) => x.trim()).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="member-bio">${nl2br(en(m, 'bio'))}</p>`) : ''}
        <div class="member-links">${links.join('')}</div>
        ${editable ? `<div class="card-actions"><button class="link-btn" data-edit-member="${esc(m.id)}">${tr('정보 수정', 'Edit')}</button><button class="link-btn" data-add-pub-for="${esc(m.id)}">+ 논문</button><button class="link-btn" data-add-conf-for="${esc(m.id)}">+ 학회 발표</button></div>` : ''}
      </div>${wide ? pubsHTML : ''}</div>${wide ? '' : pubsHTML}
    </article>`;
  }

  // 이름 옆 꼬리표: 수료 직위, 또는 직위와 따로 고른 학위(석사수료·석사·박사수료·박사)
  function degreeTag(m) {
    if (['박사수료', '석사수료'].includes(m.position)) return [posTag(m.position), posLabel(m.position)];
    const d = m.degree || '';
    if (d === '박사수료' || d === '석사수료') return [posTag(d), posLabel(d)];
    if (d === '석사' || d === '박사') {
      const y = m.grad_year ? ' ' + m.grad_year : '';
      return [(d === '석사' ? 'M.S.' : 'Ph.D.') + y, tr(d + ' 졸업', d === '석사' ? 'M.S.' : 'Ph.D.') + y];
    }
    return null;
  }

  function alumniCard(m) {
    const editable = Auth.admin() || (Auth.approved() && m.user_id === Auth.uid());
    return `<article class="alumni-card" id="${esc(m.slug)}">
      <img class="alumni-photo" src="${esc(imgUrl(m.photo_url) || PLACEHOLDER)}" alt="" loading="lazy">
      <div class="alumni-body">
        <div class="alumni-name"><strong>${esc(nameMain(m))}</strong>${nameSub(m) ? ` <span class="name-en">${esc(nameSub(m))}</span>` : ''}${m.grad_year ? ` <span class="alumni-year">${esc(m.grad_year)}</span>` : ''}</div>
        ${m.thesis ? `<div class="alumni-thesis">${esc(en(m, 'thesis'))}</div>` : ''}
        ${m.current_position ? `<div class="alumni-now">${tr('현재', 'Now')}: ${esc(en(m, 'current_position'))}</div>` : ''}
        <div class="member-links">
          ${safeUrl(m.homepage) ? `<a href="${esc(safeUrl(m.homepage))}" target="_blank" rel="noopener">${tr('홈페이지', 'Homepage')}</a>` : ''}
          <a href="${link('/publications/')}?member=${esc(m.slug)}">${tr('논문', 'Publications')}</a>
          ${editable ? `<button class="link-btn" data-edit-member="${esc(m.id)}">수정</button>` : ''}
        </div>
      </div>
    </article>`;
  }

  function pubItem(p, memberMap) {
    const slugs = (p.member_ids || []).map((id) => memberMap[id] && memberMap[id].slug).filter(Boolean);
    const u = safeUrl(p.url) || (p.doi ? 'https://doi.org/' + p.doi : '');
    const canEdit = !p.virtual && (Auth.admin() || (Auth.approved() && p.created_by && p.created_by === Auth.uid()));
    return `<li class="pub${p.hidden ? ' is-hidden' : ''}" data-members="${esc(slugs.join(' '))}">
      <div class="pub-title">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(en(p, 'title'))}</a>` : esc(en(p, 'title'))}</div>
      ${p.authors ? `<div class="pub-authors">${esc(p.authors)}</div>` : ''}
      <div class="pub-venue">${p.pub_type === 'conference'
        ? `<span class="badge conf">${esc(presLabel(p.presentation) || 'Conference')}</span> ${[p.venue ? `<em>${esc(en(p, 'venue'))}</em>` : '', esc(p.location || ''), esc(p.event_date ? String(p.event_date).replace(/-/g, '.') : (p.year || ''))].filter(Boolean).join(', ')}`
        : p.pub_type === 'patent'
        ? `<span class="badge patent">${esc(p.patent_status || 'Patent')}</span> ${[p.venue ? `<em>${esc(en(p, 'venue'))}</em>` : '', p.patent_no ? `No. ${esc(p.patent_no)}` : '', esc(p.event_date ? String(p.event_date).replace(/-/g, '.') : (p.year || ''))].filter(Boolean).join(', ')}`
        : p.pub_type === 'thesis'
        ? `<span class="badge thesis">${esc(DEGREE_LABEL[p.degree] || 'Thesis')}</span> ${[p.venue ? `<em>${esc(en(p, 'venue'))}</em>` : '', esc(p.year || '')].filter(Boolean).join(', ')}`
        : `${p.venue ? `<em>${esc(en(p, 'venue'))}</em>, ` : ''}${esc(p.year || tr('연도 미상', 'n.d.'))}`}${p.doi ? ` · <a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">DOI</a>` : ''}
        ${canEdit ? ` · <button class="link-btn" data-edit-pub="${esc(p.id)}">${tr('수정', 'Edit')}</button>` : ''}
        ${p.hidden ? ` · <span class="badge">${tr('숨김', 'Hidden')}</span>` : ''}</div>
    </li>`;
  }

  // 영문 이름: 단어 첫 글자를 대문자로 (jooho park → Jooho Park, jae-min → Jae-min)
  const capWords = (x) => String(x || '').trim().replace(/\s+/g, ' ').replace(/(^|\s)([a-z])/g, (_, a, b) => a + b.toUpperCase());
  // 가입 폼의 이름·성: 띄어쓰기 없이 붙이고 첫 글자만 대문자 (gil dong → Gildong, GIldong → Gildong)
  const oneWord = (x) => { const t = String(x || '').replace(/\s+/g, ''); return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : ''; };
  function autoCap(input, fn) { if (input) input.addEventListener('blur', () => { input.value = (fn || capWords)(input.value); }); }

  const PUB_TYPES = { journal: 'Journal', conference: 'Conference', thesis: 'Thesis', patent: 'Patent' };
  const TYPE_KEY = { Journal: 'journal', Conference: 'conference', Thesis: 'thesis', Patent: 'patent' };
  const TAB_LABEL = PUB_TYPES;
  const TYPE_NOUN = { journal: '논문', conference: '학회 발표', thesis: '학위논문', patent: '특허' };
  const PRES_EN = { 구두: 'Oral', 포스터: 'Poster', 초청: 'Invited', 기타: 'Other' };
  const presLabel = (x) => PRES_EN[x] || x || '';
  const DEGREE_LABEL = { master: "Master's Thesis", doctoral: 'Doctoral Dissertation' };
  const DEGREE_KEY = { "Master's Thesis": 'master', 'Doctoral Dissertation': 'doctoral' };
  const typeOf = (p) => (PUB_TYPES[p.pub_type] ? p.pub_type : 'journal');

  // 구성원 정보의 '학위논문 제목'(졸업 학위 석사·박사)을 Thesis 항목으로 자동 표시
  function withMemberTheses(pubs, members) {
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    const have = new Set(pubs.filter((p) => p.pub_type === 'thesis').map((p) => norm(p.title)));
    const extra = members.filter((m) => m.visible !== false && m.thesis && /^(석사|박사)$/.test(m.degree || '') && !have.has(norm(m.thesis)))
      .map((m) => ({ id: 'm-' + m.id, virtual: true, pub_type: 'thesis', title: m.thesis, authors: m.name_en || m.name, venue: 'Kyung Hee University',
        year: m.grad_year ? parseInt(m.grad_year, 10) : null, degree: m.degree === '박사' ? 'doctoral' : 'master', member_ids: [m.id], hidden: false }));
    return pubs.concat(extra);
  }

  function sortPubs(pubs) {
    return pubs.slice().sort((a, b) => (b.year || 0) - (a.year || 0) || String(b.event_date || '').localeCompare(String(a.event_date || '')) || byKo(a.title, b.title));
  }

  function sortNews(items) {
    return items.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)));
  }
  function newsRow(g) {
    const img = (g.images || []).map(imgUrl).find(Boolean);
    return `<li><a href="${link('/news/')}#g-${esc(g.id)}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}
      <span class="news-row-text"><span class="news-meta">${g.pinned ? `<span class="badge pin">${tr('고정', 'Pinned')}</span>` : ''}<span class="muted">${esc(g.date)}</span></span>
      <strong>${esc(en(g, 'title'))}</strong></span></a></li>`;
  }

  function emptyBox(msg) { return `<p class="empty">${esc(msg)}</p>`; }

  function notConfiguredNote() {
    return sb ? '' : `<p class="notice">아직 Supabase가 연결되지 않아 백업 데이터로 표시 중입니다. 관리자는 README의 설치 순서를 확인하세요.</p>`;
  }

  function showTempPassword(email, temp) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal modal-sm" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>임시 비밀번호</h3><button type="button" class="icon-btn" data-close aria-label="닫기">✕</button></div>
      <div class="modal-body">
        <p><strong>${esc(email)}</strong> 의 임시 비밀번호입니다. <strong>이 창을 닫으면 다시 볼 수 없습니다.</strong></p>
        <div class="temp-pw"><code id="temp-pw">${esc(temp)}</code><button class="btn btn-sm btn-ghost" data-copy>복사</button></div>
        <p class="help">본인에게 전달해 주세요. 임시 비밀번호로 로그인하면 바로 새 비밀번호를 정하도록 안내되며, 새 비밀번호는 관리자도 볼 수 없습니다.</p>
        <div class="form-actions"><span class="spacer"></span><button class="btn btn-primary" data-close>확인</button></div>
      </div></div>`;
    document.body.appendChild(wrap);
    $$('[data-close]', wrap).forEach((x) => x.addEventListener('click', () => wrap.remove()));
    $('[data-copy]', wrap).addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(temp); toast('복사했습니다.', 'ok'); } catch (e) { toast('직접 선택해서 복사해 주세요.', 'err'); }
    });
  }

  async function changePassword(pw, pw2) {
    if (pw.length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다.');
    if (pw !== pw2) throw new Error('비밀번호가 서로 다릅니다.');
    const { error } = await sb.auth.updateUser({ password: pw });
    if (error) throw error;
    await sb.rpc('clear_password_flag');
    if (Auth.account) Auth.account.must_change_password = false;
  }

  function renderPasswordBanner() {
    if (!Auth.account || !Auth.account.must_change_password || document.body.dataset.page === 'my') return;
    const main = $('main');
    if (main) main.insertAdjacentHTML('afterbegin', `<p class="notice">임시 비밀번호로 로그인했습니다. <a href="${link('/my/')}#pw-form">새 비밀번호를 정해 주세요 →</a></p>`);
  }

  // 소개 글 서식: 빈 줄 = 문단, "## " = 소제목, "- " = 목록 (HTML은 그대로 글자로 표시)
  function richText(src) {
    const out = [];
    let list = null;
    const flush = () => { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } };
    // 빈 줄 = 문단 나눔, 한 줄 바꿈 = 같은 문단 안에서 줄바꿈
    let para = null;
    const flushP = () => { if (para) { out.push(`<p>${para.join(' <br>')}</p>`); para = null; } };
    String(src || '').replace(/\r/g, '').split(/\n{2,}/).forEach((block) => {
      block.split('\n').forEach((line) => {
        const t = line.trim();
        if (!t) return;
        if (t.startsWith('## ')) { flushP(); flush(); out.push(`<h3>${esc(t.slice(3))}</h3>`); }
        else if (t.startsWith('- ')) { flushP(); (list = list || []).push(`<li>${esc(t.slice(2))}</li>`); }
        else { flush(); (para = para || []).push(esc(t)); }
      });
      flushP(); flush();
    });
    return out.join('');
  }

  // ------------------------------------------------------------------ pages
  const pages = {};

  // 연구실 소개 -------------------------------------------------------
  const ABOUT_SECTIONS = [
    { key: 'about_intro', label: '연구실 소개', en: 'About the Lab' },
    { key: 'about_join', label: '함께할 연구원 모집', en: 'Join Us' },
  ];
  // 연구 분야 카드 (소개 페이지에서는 뺐음 — 다시 넣으려면 ABOUT_SECTIONS에 about_research 추가)
  function researchCards(body) {
    const parts = String(body).replace(/\r/g, '').split(/^##\s+/m);
    const intro = parts.shift().trim();
    return `${intro ? `<div class="prose">${richText(intro)}</div>` : ''}<div class="grid research-cards">${parts.map((p) => {
      const [title, ...rest] = p.split('\n');
      return `<div class="card research-card"><h3>${esc(title.trim())}</h3><div class="prose">${richText(rest.join('\n'))}</div></div>`;
    }).join('')}</div>`;
  }

  // 소개: 본문 + "## 소제목" 목록들을 한 카드 안에 나란히 (컴팩트)
  function introCard(body) {
    const parts = String(body).replace(/\r/g, '').split(/^##\s+/m);
    const intro = parts.shift().trim();
    return `<div class="card prose intro-card">${intro ? richText(intro) : ''}<div class="intro-cols">${parts.map((p) => {
      const [title, ...rest] = p.split('\n');
      return `<div><h3>${esc(title.trim())}</h3>${richText(rest.join('\n'))}</div>`;
    }).join('')}</div></div>`;
  }

  pages.about = async function () {
    const root = $('#app');
    const [rows, membersAll] = await Promise.all([load('site_pages'), load('members')]);
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    const profs = membersAll.filter((m) => m.position === '교수' && m.visible !== false).sort(rankSort);
    // 지도교수: 구성원 정보(사진·학력·소개)를 그대로 보여 줍니다. 수정은 구성원 정보에서.
    const piHTML = profs.length ? `<section class="section about-section" id="pi">
        <div class="section-head"><h2 class="section-title">${tr('지도교수', 'Principal Investigator')}</h2></div>
        ${profs.map((m) => {
          const photo = imgUrl(m.photo_url);
          const edu = String(en(m, 'education') || '').split('\n').map((x) => x.trim()).filter(Boolean);
          return `<div class="card pi-card">
            ${photo ? `<img class="pi-photo" src="${esc(photo)}" alt="${esc(m.name)}" loading="lazy">` : ''}
            <div class="pi-body">
              <div class="pi-name"><strong>${esc(nameMain(m))}</strong>${nameSub(m) ? ` <span class="name-en">${esc(nameSub(m))}</span>` : ''} <span class="muted">${tr('교수', 'Professor')}</span>
                ${Auth.admin() ? `<button class="btn btn-sm btn-ghost" data-edit-pi="${esc(m.id)}">수정</button>` : ''}</div>
              ${m.email ? `<div class="small"><a href="mailto:${esc(m.email)}">${esc(m.email)}</a></div>` : ''}
              ${edu.length ? `<h4 class="pi-h">${tr('학력', 'Education')}</h4><ul class="member-edu">${edu.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : (Auth.admin() ? '<p class="muted small">학력이 비어 있습니다. 수정 → 학력 칸에 한 줄에 하나씩 적으세요.</p>' : '')}
              ${m.bio ? `<h4 class="pi-h">${tr('경력', 'Experience')}</h4><ul class="member-edu">${String(en(m, 'bio')).split('\n').map((x) => x.trim()).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
            </div></div>`;
        }).join('')}</section>` : '';
    const person = await contactPerson(rows, membersAll).catch(() => null);
    const fallbackEmail = ((rows.find((x) => x.key === 'contact_email') || {}).body || '').trim() || (($('[data-contact="email"]') || {}).textContent || '').trim();
    const joinContact = person
      ? `<p class="join-contact">${tr('문의', 'Contact')}: ${esc(EN ? person.name_en || person.name : person.name + ' 선생님')} (<a href="mailto:${esc(person.email)}">${esc(person.email)}</a>)</p>`
      : (fallbackEmail ? `<p class="join-contact">${tr('문의', 'Contact')}: <a href="mailto:${esc(fallbackEmail)}">${esc(fallbackEmail)}</a></p>` : '');
    let html = notConfiguredNote() + `<div class="page-head"><h1>${tr('연구실 소개', 'About')}</h1></div>`;
    ABOUT_SECTIONS.forEach((sec, i) => {
      if (i === 1) html += piHTML;
      const r0 = byKey[sec.key] || { title: sec.label, body: '' };
      // 영어 화면: 영어 칸이 있으면 영어, 없으면 한국어 그대로
      const r = EN ? { title: r0.title_en || sec.en, body: (r0.body_en || '').trim() || r0.body } : r0;
      if (!r.body && !Auth.admin()) return;
      html += `<section class="section about-section" id="${sec.key}">
        ${sec.key === 'about_intro' ? (Auth.admin() ? `<div class="section-head intro-head"><span></span><button class="btn btn-sm btn-ghost" data-edit-page="${sec.key}">수정</button></div>` : '') : `<div class="section-head"><h2 class="section-title">${esc(r.title || sec.label)}</h2>
          ${Auth.admin() ? `<button class="btn btn-sm btn-ghost" data-edit-page="${sec.key}">수정</button>` : ''}</div>`}
        ${sec.key === 'about_research' && /^##\s/m.test(r.body || '') ? researchCards(r.body) : sec.key === 'about_intro' && /^##\s/m.test(r.body || '') ? introCard(r.body) : `<div class="card prose">${r.body ? richText(r.body) : '<p class="muted">아직 내용이 없습니다. 수정 버튼으로 작성하세요.</p>'}${sec.key === 'about_join' ? joinContact : ''}</div>`}
      </section>`;
    });
    html += `<section class="section about-section" id="equipment"><div id="equip-root"><p class="loading">장비 불러오는 중…</p></div></section>`;
    root.innerHTML = html;
    renderEquipment($('#equip-root')).then(() => { if (location.hash === '#equipment') $('#equipment').scrollIntoView(); });
    $$('[data-edit-pi]', root).forEach((b) => b.addEventListener('click', () => editMemberModal(membersAll.find((m) => m.id === b.dataset.editPi), true, () => pages.about())));
    $$('[data-edit-page]', root).forEach((b) => b.addEventListener('click', () => {
      const sec = ABOUT_SECTIONS.find((x) => x.key === b.dataset.editPage);
      const r = byKey[sec.key] || { title: sec.label, body: '' };
      const fields = [
        { name: 'title', label: '제목', required: true, wide: true },
        { name: 'body', label: '내용', type: 'textarea', rows: 12, wide: true, help: '빈 줄로 문단을 나눕니다. "## 소제목", "- 목록" 형식을 쓸 수 있습니다.' },
        { section: 'English (EN 화면용)', note: '비워 두면 영어 화면에도 한국어가 보입니다.' },
        { name: 'title_en', label: 'Title', wide: true, placeholder: sec.en },
        { name: 'body_en', label: 'Text', type: 'textarea', rows: 12, wide: true },
      ];
      openModal(`${sec.label} 수정`, formHTML(fields, r), async (form) => {
        const v = readForm(form, fields);
        // 영어 칸을 직접 고쳤으면 '직접 쓴 영어'(tr_hash 비움)로 표시해 자동 번역이 덮어쓰지 않게
        const manualEn = (v.body_en || '') !== (r.body_en || '');
        const row = { key: sec.key, title: v.title, body: v.body, title_en: v.title_en || '', body_en: v.body_en || '' };
        if (manualEn) row.tr_hash = null;
        const res = await sb.from('site_pages').upsert(row).select().maybeSingle();
        if (res.error) throw res.error;
        if (!row.body_en || !manualEn) autoTranslate('site_pages', sec.key).then((d) => { if (d && d.updated) pages.about(); });
        toast('저장했습니다. 바로 반영됩니다.', 'ok'); pages.about();
      });
    }));
  };

  // 홈 -------------------------------------------------------------
  pages.home = async function () {
    const [pubs, members, gallery, pageRows] = await Promise.all([load('publications'), load('members'), load('gallery'), load('site_pages').catch(() => [])]);
    // 첫 화면 영상: 소리 없이 자동 재생 (브라우저는 음소거일 때만 자동 재생을 허용)
    const vurl = ((pageRows.find((x) => x.key === 'home_video') || {}).body || '').trim();
    const vid = youtubeId(vurl);
    if (vid && $('#home-video')) {
      const q = new URLSearchParams({ autoplay: '1', mute: '1', playsinline: '1', rel: '0', modestbranding: '1' });
      const st = youtubeStart(vurl);
      if (st) q.set('start', String(st));
      $('#home-video').innerHTML = `<div class="yt-wrap"><iframe src="https://www.youtube-nocookie.com/embed/${esc(vid)}?${q}" title="${esc(tr('연구실 소개 영상', 'Lab introduction video'))}" allow="autoplay; accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
      $('#home-video').hidden = false;
    }
    const mm = Object.fromEntries(members.map((m) => [m.id, m]));
    const pubBox = $('#home-pubs');
    const recent = sortPubs(pubs.filter((p) => !p.hidden)).slice(0, 5);
    pubBox.innerHTML = recent.length ? `<ol class="pub-list">${recent.map((p) => pubItem(p, mm)).join('')}</ol>`
      : emptyBox(tr('아직 등록된 논문이 없습니다.', 'No publications yet.'));
    const box = $('#home-news');
    const news = sortNews(gallery).slice(0, 5);
    if (news.length) {
      box.innerHTML = `<ul class="news-list">${news.map(newsRow).join('')}</ul>`;
      $('#home-news-section').hidden = false;
    }
  };

  // 구성원 -----------------------------------------------------------
  pages.members = async function () {
    const root = $('#app');
    const [membersAll, pubsAll] = await Promise.all([load('members'), load('publications')]);
    const members = membersAll.filter((m) => m.visible !== false || Auth.admin());
    const pubsByMember = {};
    // 학회 발표는 발표자(연구실 구성원 중 저자 순서가 가장 앞선 사람) 카드에만 표시 — 공저자인 교수님 카드에 학생 발표가 쌓이지 않게
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z가-힣]/g, '');
    const presenterOf = (p) => {
      const ids = p.member_ids || [];
      for (const a of String(p.authors || '').split(/\s*,\s*/)) {
        const m = membersAll.find((x) => ids.includes(x.id) && (norm(x.name_en) === norm(a) || norm(x.name) === norm(a)));
        if (m) return [m.id];
      }
      return ids.slice(0, 1);
    };
    // 저자 이름이 구성원 이름(영문·한글)과 같으면 연결이 빠져 있어도 그 사람 실적으로 봅니다
    const linkByName = (p) => {
      const names = String(p.authors || '').split(/\s*,\s*/).map(norm).filter(Boolean);
      const extra = membersAll.filter((m) => names.includes(norm(m.name_en)) || names.includes(norm(m.name))).map((m) => m.id);
      return Object.assign({}, p, { member_ids: [...new Set([...(p.member_ids || []), ...extra])] });
    };
    sortPubs(withMemberTheses(pubsAll, membersAll).filter((p) => !p.hidden)).map(linkByName).forEach((p) => (p.pub_type === 'conference' ? presenterOf(p) : (p.member_ids || [])).forEach((id) => { (pubsByMember[id] = pubsByMember[id] || []).push(p); }));
    const card = (m) => memberCard(m, pubsByMember, false);
    const wideCard = (m) => memberCard(m, pubsByMember, true);
    const sortCur = (a, b) => (a.sort_order || 100) - (b.sort_order || 100) || byKo(a.name, b.name);
    let html = notConfiguredNote();
    html += `<div class="page-head"><h1>${tr('구성원', 'Members')}</h1><div class="page-actions">` +
      (Auth.approved() ? `<a class="btn btn-primary" href="${link('/my/')}">${tr('내 정보 수정', 'Edit my profile')}</a>` : (sb ? `<a class="btn btn-ghost" href="${link('/login/')}">${tr('구성원 로그인', 'Member login')}</a>` : '')) +
      (Auth.admin() ? `<button class="btn btn-ghost" data-add-member>구성원 추가</button>` : '') +
      `</div></div>`;
    // 화면에 보이는 묶음: 박사수료·박사과정·석박사통합과정은 한 칸(박사과정)으로
    const GROUPS = [
      { ko: '교수', en: 'Professor', pos: ['교수'] },
      { ko: '박사후연구원', en: 'Postdoctoral Researchers', pos: ['박사후연구원'] },
      { ko: '박사수료 · 박사과정', en: 'Ph.D. Candidates & Students', pos: ['박사수료', '박사과정', '석박사통합과정'] },
      { ko: '석사수료 · 석사과정', en: 'M.S. Candidates & Students', pos: ['석사수료', '석사과정'] },
      { ko: '연구원', en: 'Researchers', pos: ['연구원'] },
      { ko: '학부연구생', en: 'Undergraduate Interns', pos: ['학부연구생'] },
    ];
    const grouped = new Set(GROUPS.flatMap((x) => x.pos));
    POSITIONS.filter((pos) => !grouped.has(pos)).forEach((pos) => GROUPS.push({ ko: pos, en: POSITION_EN[pos] || pos, pos: [pos] }));
    GROUPS.forEach((grp) => {
      const g = members.filter((m) => grp.pos.includes(m.position)).sort((a, b) => grp.pos.indexOf(a.position) - grp.pos.indexOf(b.position) || sortCur(a, b));
      const isPI = grp.pos[0] === '교수';
      if (g.length) html += `<section class="section"><h2 class="section-title">${EN ? esc(grp.en) : `${esc(grp.ko)} <span class="muted">${esc(grp.en)}</span>`}</h2><div class="grid ${isPI ? 'grid-pi' : 'grid-members'}">${g.map(isPI ? wideCard : card).join('')}</div></section>`;
    });
    const others = members.filter((m) => !ALL_POSITIONS.includes(m.position)).sort(sortCur);
    if (others.length) html += `<section class="section"><h2 class="section-title">${tr('기타', 'Others')}</h2><div class="grid grid-members">${others.map(card).join('')}</div></section>`;
    const alumni = members.filter((m) => m.position === '졸업생');
    if (alumni.length) {
      html += `<section class="section alumni"><h2 class="section-title">${EN ? 'Alumni' : '졸업생 <span class="muted">Alumni</span>'}</h2>`;
      const byYear = (a, b) => String(b.grad_year || '').localeCompare(String(a.grad_year || '')) || byKo(a.name, b.name);
      DEGREES.forEach(([d, en]) => {
        const g = alumni.filter((m) => m.degree === d).sort(byYear);
        if (g.length) html += `<h3 class="alumni-degree">${EN ? esc(en) : `${esc(d)} <span class="muted">${esc(en)}</span>`}</h3><div class="alumni-grid">${g.map(alumniCard).join('')}</div>`;
      });
      const etc = alumni.filter((m) => !DEGREES.some(([d]) => d === m.degree)).sort(byYear);
      if (etc.length) html += `<h3 class="alumni-degree">${tr('기타', 'Others')}</h3><div class="alumni-grid">${etc.map(alumniCard).join('')}</div>`;
      html += `</section>`;
    }
    if (!members.length) html += emptyBox(tr('아직 등록된 구성원이 없습니다.', 'No members yet.'));
    root.innerHTML = html;
    const reload = () => pages.members();
    $$('[data-edit-member]', root).forEach((b) => b.addEventListener('click', () => {
      const m = members.find((x) => x.id === b.dataset.editMember);
      editMemberModal(m, Auth.admin(), reload);
    }));
    const add = $('[data-add-member]', root);
    if (add) add.addEventListener('click', () => editMemberModal(null, true, reload));
    $$('[data-add-pub-for]', root).forEach((b) => b.addEventListener('click', () => pubModal(null, membersAll, reload, { member_ids: [b.dataset.addPubFor] })));
    $$('[data-add-conf-for]', root).forEach((b) => b.addEventListener('click', () => pubModal(null, membersAll, reload, { pub_type: 'Conference', member_ids: [b.dataset.addConfFor] })));
  };

  // 논문 -------------------------------------------------------------
  async function crossref(doi) {
    doi = doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
    const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi));
    if (!r.ok) throw new Error('DOI 정보를 찾지 못했습니다. DOI를 확인하거나 직접 입력해 주세요.');
    const m = (await r.json()).message || {};
    const authors = (m.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean);
    const dp = (m.issued && m.issued['date-parts'] && m.issued['date-parts'][0]) || (m.published && m.published['date-parts'] && m.published['date-parts'][0]) || [];
    return {
      doi: (m.DOI || doi).toLowerCase(),
      title: ((m.title || [])[0] || '').replace(/<[^>]+>/g, ''),
      authors: authors.length > 10 ? authors.slice(0, 10).join(', ') + ', et al.' : authors.join(', '),
      authorList: authors.slice(0, 30),
      venue: (m['container-title'] || [])[0] || (m.event && m.event.name) || '',
      year: dp[0] || '',
      url: m.URL || ('https://doi.org/' + doi),
      pub_type: /dissertation/i.test(m.type || '') ? 'Thesis' : /proceedings|conference/i.test(m.type || '') || /conference|proceedings|congress|symposium|학술대회/i.test(((m['container-title'] || [])[0] || '') + ' ' + ((m.event && m.event.name) || '')) ? 'Conference' : 'Journal',
    };
  }

  function pubModal(pub, members, after, preset) {
    const current = members.filter((m) => m.visible !== false).sort(rankSort);
    const fields = [
      { name: 'pub_type', label: '종류', type: 'select', options: ['Journal', 'Conference', 'Thesis', 'Patent'], required: true },
      { name: 'doi', label: 'DOI', placeholder: '10.xxxx/xxxxx 또는 https://doi.org/…', wide: true, help: 'DOI를 넣고 "불러오기"를 누르면 나머지가 자동으로 채워집니다. DOI가 없으면 아래를 직접 적으세요.', only: ['journal', 'conference', 'thesis'] },
      { name: 'degree', label: '학위', type: 'select', options: ["Master's Thesis", 'Doctoral Dissertation'], empty: '선택', only: ['thesis'] },
      { name: 'patent_status', label: '상태', type: 'select', options: ['Filed', 'Registered'], empty: '선택', only: ['patent'] },
      { name: 'year', label: '연도', type: 'number', required: true },
      { name: 'title', label: '제목', required: true, wide: true },
      { name: 'authors_ui', label: '저자 (순서대로)', type: 'authors', wide: true, help: '아래 연구실 구성원 이름을 누르면 영문 이름으로 추가됩니다. 다른 저자는 직접 입력해 추가하세요. ‹ › 로 순서를 바꿀 수 있습니다.' },
      { name: 'venue', label: '학술지명 / 학회명', wide: true, placeholder: '예: 한국운동역학회 추계학술대회 / ISB 2027' },
      { name: 'patent_no', label: '출원·등록 번호', placeholder: '예: 10-2027-0012345', only: ['patent'] },
      { name: 'presentation', label: '발표 형식', type: 'select', options: ['Oral', 'Poster', 'Invited', 'Other'], empty: '선택', only: ['conference'] },
      { name: 'event_date', label: '발표일', type: 'date', only: ['conference', 'patent'] },
      { name: 'location', label: '장소 (선택)', placeholder: '예: 서울, 대한민국', wide: true, only: ['conference'] },
      { name: 'url', label: '링크 (선택)', placeholder: 'https://', wide: true },
    ];
    const vals = pub ? Object.assign({}, pub, { pub_type: PUB_TYPES[typeOf(pub)], presentation: presLabel(pub.presentation), degree: DEGREE_LABEL[pub.degree] || '' })
      : Object.assign({ pub_type: 'Journal', member_ids: Auth.member ? [Auth.member.id] : [] }, preset || {});
    const danger = pub ? {
      label: '삭제', confirm: '이 항목을 삭제할까요?',
      action: async () => { const r = await sb.from('publications').delete().eq('id', pub.id); if (r.error) throw r.error; toast('삭제했습니다.'); after(); },
    } : null;
    const noun = TYPE_NOUN[TYPE_KEY[vals.pub_type]] || '논문';
    openModal(`${noun} ${pub ? '수정' : '등록'}`, formHTML(fields, vals), async (form) => {
      const v = readForm(form, fields);
      if ((v.pub_type === 'Conference' || v.pub_type === 'Patent') && v.event_date) v.year = v.event_date.slice(0, 4);
      if (v.url && !safeUrl(v.url)) throw new Error('링크는 http:// 또는 https:// 로 시작해야 합니다.');
      const tokens = form._authors || [];
      if (!tokens.length) throw new Error(v.pub_type === 'Patent' ? '발명자를 한 명 이상 추가해 주세요.' : '저자를 한 명 이상 추가해 주세요.');
      const row = { doi: v.doi, title: v.title, authors: tokens.map((t) => t.name).join(', '), venue: v.venue, year: v.year ? parseInt(v.year, 10) : null, url: v.url,
        member_ids: [...new Set(tokens.filter((t) => t.member).map((t) => t.member))],
        pub_type: TYPE_KEY[v.pub_type] || 'journal', degree: '', patent_no: '', patent_status: '' };
      row.presentation = ''; row.location = '';
      row.event_date = (row.pub_type === 'conference' || row.pub_type === 'patent') ? (v.event_date || null) : null;
      if (row.pub_type === 'conference') { row.presentation = v.presentation || ''; row.location = v.location || ''; }
      if (row.pub_type === 'patent') { row.patent_status = v.patent_status || ''; row.patent_no = v.patent_no || ''; row.doi = ''; }
      if (row.pub_type === 'thesis') row.degree = DEGREE_KEY[v.degree] || '';
      if (Auth.admin()) row.hidden = !!(form.elements.hidden && form.elements.hidden.checked);
      const res = pub ? await sb.from('publications').update(row).eq('id', pub.id).select().maybeSingle()
        : await sb.from('publications').insert(row).select().maybeSingle();
      if (res.error) throw res.error;
      if (!res.data) throw new Error('저장되지 않았습니다. 권한을 확인해 주세요.');
      if (HANGUL.test(res.data.title + res.data.venue)) autoTranslate('publications', res.data.id);
      toast('저장했습니다.', 'ok'); after(res.data);
    }, {
      danger,
      onOpen(form) {
        // ---- 저자 편집기
        const box = $('.author-box', form);
        const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z가-힣]/g, '');
        const findMember = (name) => current.find((m) => (m.name_en && norm(m.name_en) === norm(name)) || norm(m.name) === norm(name));
        form._authors = [];
        const render = () => {
          $('[data-author-tokens]', box).innerHTML = form._authors.length ? form._authors.map((t, i) => `<span class="author-token${t.member ? ' lab' : ''}">
              <button type="button" class="tok-move" data-move-left="${i}" title="앞으로"${i === 0 ? ' disabled' : ''}>‹</button>
              ${esc(t.name)}
              <button type="button" class="tok-move" data-move-right="${i}" title="뒤로"${i === form._authors.length - 1 ? ' disabled' : ''}>›</button>
              <button type="button" class="tok-x" data-remove="${i}" title="빼기">×</button></span>`).join('') : '<span class="muted small">아직 저자가 없습니다.</span>';
          $('[data-author-pick]', box).innerHTML = `<span class="small muted">연구실:</span>` + current.map((m) => {
            const on = form._authors.some((t) => t.member === m.id);
            return `<button type="button" class="chip${on ? ' active' : ''}" data-pick="${esc(m.id)}" title="${esc(m.name_en || '영문 이름 없음')}">${esc(m.name)}</button>`;
          }).join('');
          $$('[data-remove]', box).forEach((b) => b.addEventListener('click', () => { form._authors.splice(+b.dataset.remove, 1); render(); }));
          $$('[data-move-left]', box).forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.moveLeft; [form._authors[i - 1], form._authors[i]] = [form._authors[i], form._authors[i - 1]]; render(); }));
          $$('[data-move-right]', box).forEach((b) => b.addEventListener('click', () => { const i = +b.dataset.moveRight; [form._authors[i + 1], form._authors[i]] = [form._authors[i], form._authors[i + 1]]; render(); }));
          $$('[data-pick]', box).forEach((b) => b.addEventListener('click', () => {
            const m = current.find((x) => x.id === b.dataset.pick);
            const idx = form._authors.findIndex((t) => t.member === m.id);
            if (idx >= 0) form._authors.splice(idx, 1);
            else {
              if (!m.name_en) toast(`${m.name} 님의 영문 이름이 없어 한글로 넣었습니다. 내 정보에서 영문 이름을 적어 두세요.`);
              form._authors.push({ name: m.name_en || m.name, member: m.id });
            }
            render();
          }));
        };
        form._setAuthors = (names) => {
          form._authors = names.map((n) => String(n).trim()).filter(Boolean).map((n) => { const m = findMember(n); return { name: m && m.name_en ? m.name_en : n, member: m ? m.id : null }; });
          render();
        };
        const addExternal = () => {
          const inp = $('[data-author-input]', box); const v = inp.value.trim();
          if (!v) return;
          v.split(/\s*[,;]\s*/).map(capWords).filter(Boolean).forEach((n) => { const m = findMember(n); form._authors.push({ name: m && m.name_en ? m.name_en : n, member: m ? m.id : null }); });
          inp.value = ''; render(); inp.focus();
        };
        $('[data-author-add]', box).addEventListener('click', addExternal);
        $('[data-author-input]', box).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addExternal(); } });
        if (pub) {
          const names = String(pub.authors || '').replace(/,\s*et al\.?$/i, '').split(/\s*,\s*/).filter(Boolean);
          form._setAuthors(names);
          (pub.member_ids || []).forEach((id) => { if (!form._authors.some((t) => t.member === id)) { const m = current.find((x) => x.id === id) || members.find((x) => x.id === id); if (m) form._authors.push({ name: m.name_en || m.name, member: m.id }); } });
          render();
        } else {
          const ids = (vals.member_ids && vals.member_ids.length) ? vals.member_ids : (Auth.member ? [Auth.member.id] : []);
          form._authors = ids.map((id) => members.find((x) => x.id === id)).filter(Boolean).map((m) => ({ name: m.name_en || m.name, member: m.id }));
          render();
        }
        const sync = () => {
          const k = TYPE_KEY[form.elements.pub_type.value] || 'journal';
          const conf = k === 'conference', thesis = k === 'thesis', patent = k === 'patent';
          $$('[data-only]', form).forEach((f) => { f.hidden = !f.dataset.only.split(' ').includes(k); });
          form.elements.degree.required = thesis;
          form.elements.patent_status.required = patent;
          const vl = form.elements.venue.closest('.field').querySelector('label');
          vl.textContent = { thesis: '학위 수여 기관', conference: '학회명', patent: '국가 / 특허청', journal: '학술지명' }[k];
          form.elements.venue.placeholder = { thesis: '예: Kyung Hee University', conference: '예: 한국운동역학회 추계학술대회 / ISB 2027', patent: '예: Republic of Korea (KIPO)', journal: '예: Gait & Posture' }[k];
          $('.author-box', form).closest('.field').querySelector('label').textContent = patent ? '발명자 (순서대로)' : '저자 (순서대로)';
          $('[name=event_date]', form).closest('.field').querySelector('label').textContent = patent ? '출원일 / 등록일' : '발표일';
          form.elements.year.closest('.field').hidden = conf || patent;
          form.elements.year.required = !(conf || patent);
          form.elements.event_date.required = conf || patent;
          form.elements.doi.closest('.field').querySelector('label').firstChild.textContent = (conf || thesis) ? 'DOI (있으면)' : 'DOI';
        };
        form.elements.pub_type.addEventListener('change', sync); sync();
        const doiField = form.elements.doi.closest('.field');
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn btn-ghost btn-sm'; btn.textContent = '불러오기';
        doiField.querySelector('label').appendChild(btn);
        btn.addEventListener('click', async () => {
          if (!form.elements.doi.value.trim()) return;
          btn.disabled = true; btn.textContent = '불러오는 중…';
          try {
            const d = await crossref(form.elements.doi.value);
            ['doi', 'title', 'venue', 'year', 'url', 'pub_type'].forEach((k) => { if (d[k] && form.elements[k]) form.elements[k].value = d[k]; });
            if (d.authorList && d.authorList.length) form._setAuthors(d.authorList);
            form.elements.pub_type.dispatchEvent(new Event('change'));
            toast('논문 정보를 불러왔습니다.', 'ok');
          } catch (e) { toast(errMsg(e), 'err'); } finally { btn.disabled = false; btn.textContent = '불러오기'; }
        });
        if (Auth.admin()) {
          const f = document.createElement('div');
          f.className = 'field wide';
          f.innerHTML = `<label class="check"><input type="checkbox" name="hidden"${pub && pub.hidden ? ' checked' : ''}> 숨기기 (자동 수집된 동명이인 논문 등)</label>`;
          form.querySelector('.form-error').before(f);
        }
      },
    });
  }

  pages.publications = async function () {
    const root = $('#app');
    const [pubsRaw, members] = await Promise.all([load('publications'), load('members')]);
    const pubsAll = withMemberTheses(pubsRaw, members);
    const mm = Object.fromEntries(members.map((m) => [m.id, m]));
    let pubs = sortPubs(pubsAll.filter((p) => !p.hidden || Auth.admin()));
    const q = new URLSearchParams(location.search);
    const focus = q.get('member') && members.find((m) => m.slug === q.get('member'));
    if (focus) pubs = pubs.filter((p) => (p.member_ids || []).includes(focus.id));
    const groups = Object.fromEntries(Object.keys(PUB_TYPES).map((k) => [k, []]));
    pubs.forEach((p) => groups[typeOf(p)].push(p));
    let tab = PUB_TYPES[q.get('type')] ? q.get('type') : 'journal';
    if (!groups[tab].length && !q.get('type')) tab = Object.keys(groups).find((k) => groups[k].length) || tab;
    const byYear = (list, k) => {
      if (!list.length) return emptyBox(EN ? 'Nothing listed yet.' : k === 'thesis' ? '아직 등록된 학위논문이 없습니다. 구성원은 로그인 후 "+ 등록"에서 종류를 Thesis로 골라 등록할 수 있고, ORCID에 올린 학위논문은 매주 자동으로 들어옵니다.' : '아직 등록된 항목이 없습니다.');
      const years = [];
      const ND = tr('연도 미상', 'n.d.');
      list.forEach((p) => { const y = p.year || ND; if (!years.includes(y)) years.push(y); });
      return years.map((y) => `<section class="pub-year"><h2 class="year-title">${esc(y)}</h2><ol class="pub-list">${list.filter((p) => (p.year || ND) === y).map((p) => pubItem(p, mm)).join('')}</ol></section>`).join('');
    };
    root.innerHTML = notConfiguredNote() + `<div class="page-head"><h1>${tr('논문', 'Publications')}</h1><div class="page-actions">` +
      (Auth.approved() ? `<button class="btn btn-primary" data-add-pub>+ 등록</button>` : '') + `</div></div>
      ${focus ? `<p class="notice">${EN ? `Showing work by ${esc(nameMain(focus))}.` : `${esc(focus.name)}의 논문만 보는 중입니다.`} <a href="${link('/publications/')}">${tr('연구실 전체 보기 →', 'Show all →')}</a></p>` : ''}
      <div class="tabs pub-tabs">
        ${Object.keys(PUB_TYPES).filter((k) => k !== 'patent' || groups[k].length || k === tab).map((k) => `<button class="tab${tab === k ? ' active' : ''}" data-tab="${k}">${TAB_LABEL[k]} <span class="tab-count">${groups[k].length}</span></button>`).join('')}
      </div>
      ${Object.keys(PUB_TYPES).map((k) => `<div data-pane="${k}"${tab === k ? '' : ' hidden'}>${k === 'thesis' && Auth.approved() ? thesisTools(members) : ''}${byYear(groups[k], k)}</div>`).join('')}`;
    $$('.pub-tabs .tab', root).forEach((b) => b.addEventListener('click', () => {
      $$('.pub-tabs .tab', root).forEach((x) => x.classList.toggle('active', x === b));
      $$('[data-pane]', root).forEach((pn) => { pn.hidden = pn.dataset.pane !== b.dataset.tab; });
      const u = new URL(location.href); if (b.dataset.tab !== 'journal') u.searchParams.set('type', b.dataset.tab); else u.searchParams.delete('type'); history.replaceState(null, '', u);
    }));
    const reload = () => pages.publications();
    const add = $('[data-add-pub]', root);
    if (add) add.addEventListener('click', () => {
      const cur = ($('.pub-tabs .tab.active', root) || {}).dataset;
      pubModal(null, members, (saved) => {
        const u = new URL(location.href);
        if (saved && saved.pub_type && saved.pub_type !== 'journal') u.searchParams.set('type', saved.pub_type); else u.searchParams.delete('type');
        history.replaceState(null, '', u); reload();
      }, { pub_type: PUB_TYPES[(cur && cur.tab) || 'journal'] });
    });
    $$('[data-edit-pub]', root).forEach((b) => b.addEventListener('click', () => pubModal(pubs.find((p) => p.id === b.dataset.editPub), members, reload)));
    const openLibImport = (prefill) => {
      const found = prefill ? parseLibraryList(prefill) : [];
      const f = (found.length ? [{ section: `도서관 화면에서 학위논문 ${found.length}편을 찾았습니다`, note: found.map((x) => `${x.year || ''} ${x.authors[0] || ''} – ${x.title}`).join(' / ') + ' — 이미 있는 것은 건너뜁니다.' }] : [])
        .concat([{ name: 'text', label: '도서관 화면 (전체 복사한 내용)', type: 'textarea', rows: found.length ? 3 : 8, wide: true, required: true, placeholder: '도서관 검색 결과(또는 상세정보) 화면에서 Ctrl+A → Ctrl+C 한 내용을 여기에 Ctrl+V' }]);
      openModal('경희대 도서관 학위논문 가져오기', formHTML(f, { text: prefill || '' }), async (form) => {
        const text = form.elements.text.value;
        if (text.length > 500000) throw new Error('내용이 너무 깁니다.');
        const n = await importLibraryTheses(text, pubsAll, members);
        toast(n.added ? `학위논문 ${n.added}편을 추가했습니다.${n.skipped ? ` (이미 있는 ${n.skipped}편은 건너뜀)` : ''}` : `새로 추가할 학위논문이 없습니다.${n.skipped ? ` (이미 있는 ${n.skipped}편)` : ''}`, n.added ? 'ok' : '');
        if (n.added) { const u = new URL(location.href); u.searchParams.set('type', 'thesis'); history.replaceState(null, '', u); reload(); }
      }, {
        submit: '가져오기',
        onOpen(form) {
          const box = document.createElement('div'); box.className = 'lib-preview';
          form.elements.text.closest('.field').after(box);
          const upd = () => {
            const v = form.elements.text.value;
            const items = v.trim() ? (parseCitations(v).length ? parseCitations(v) : parseLibraryList(v)) : [];
            const key = (t) => String(t || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
            const have = new Set(pubsAll.map((p) => key(p.title)));
            box.innerHTML = !v.trim() ? '' : items.length
              ? `<p class="small"><strong>학위논문 ${items.length}편</strong>을 찾았습니다 (새로 추가 ${items.filter((x) => !have.has(key(x.title))).length}편)</p><ul class="plain-list small">${items.map((x) => `<li>${have.has(key(x.title)) ? '<span class="muted">이미 있음 · </span>' : '<span class="badge thesis">새로</span> '}${esc(String(x.year || ''))} ${esc(x.authors[0] || '')} – ${esc(x.title)}${x.degree ? ` <span class="muted">(${x.degree === 'doctoral' ? '박사' : '석사'})</span>` : ''}</li>`).join('')}</ul>`
              : '<p class="small muted">아직 학위논문을 찾지 못했습니다. 도서관 화면 전체를 복사했는지 확인해 주세요.</p>';
          };
          form.elements.text.addEventListener('input', upd); upd();
          if (!prefill) setTimeout(() => form.elements.text.focus(), 50);
        },
      });
    };
    const libPaste = $('[data-lib-paste]', root);
    if (libPaste) libPaste.addEventListener('click', () => openLibImport(''));
    if (/^#lib=/.test(location.hash)) {
      let text = '';
      try { text = decodeURIComponent(location.hash.slice(5)); } catch (e) { text = ''; }
      history.replaceState(null, '', location.pathname + location.search);
      if (!Auth.approved()) toast('로그인한 뒤 도서관 화면에서 다시 눌러 주세요.', 'err');
      else if (text) {
        const n = parseLibraryList(text).length;
        if (!n) toast('도서관 화면에서 학위논문을 찾지 못했습니다. 검색 결과 화면에서 눌러 주세요.', 'err');
        else openLibImport(text);
      }
    }
  };

  // ---- 경희대 도서관 학위논문: 사람이 도서관에서 검색 → EndNote/RefWorks로 내보낸 파일을 올리면 한꺼번에 등록
  function thesisTools(members) {
    const profs = members.filter((m) => m.position === '교수' && m.visible !== false).map((m) => m.name);
    const links = (profs.length ? profs : ['']).filter(Boolean).map((n) => `<a href="https://lib.khu.ac.kr/search/tot/result?st=KWRD&si=TOTAL&cpp=100&q=${encodeURIComponent('지도교수: ' + n)}" target="_blank" rel="noopener">① 경희대 도서관에서 '${esc(n)}' 지도 학위논문 찾기 ↗</a>`).join(' · ');
    return `<div class="thesis-tools">${links}
      <button type="button" class="btn btn-sm btn-primary" data-lib-paste>② 붙여넣기로 가져오기</button>
      <p class="help">①로 도서관 검색 결과를 열고 → 그 화면에서 <strong>Ctrl+A</strong>(전체 선택) → <strong>Ctrl+C</strong>(복사) → ②에 <strong>Ctrl+V</strong>. 메뉴·안내 글 같은 다른 글씨가 섞여도 학위논문만 골라 넣고, 이미 있는 것은 건너뜁니다. (휴대폰: 화면을 길게 눌러 전체 선택 → 복사)</p></div>`;
  }

  function parseCitations(text) {
    const recs = []; let cur = null;
    const push = () => { if (cur && Object.keys(cur).length) recs.push(cur); cur = null; };
    String(text).replace(/\r/g, '').split('\n').forEach((line) => {
      let m = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);           // RIS
      if (m) { if (m[1] === 'TY') { push(); cur = {}; } if (m[1] === 'ER') { push(); return; } }
      else if ((m = line.match(/^%(\S)\s(.*)$/))) { if (m[1] === '0') { push(); cur = {}; } } // EndNote
      else if ((m = line.match(/^([A-Z0-9]{2})\s(.*)$/))) { if (m[1] === 'RT') { push(); cur = {}; } } // RefWorks
      else { if (!line.trim() && cur && cur._tagged) push(); return; }
      cur = cur || {}; cur._tagged = true;
      (cur[m[1]] = cur[m[1]] || []).push(m[2].trim());
    });
    push();
    return recs.map((r) => {
      const g = (...ks) => ks.map((k) => (r[k] || [])).flat().filter(Boolean);
      const all = Object.values(r).flat().join(' ');
      const title = (g('TI', 'T1', 'T', 'BT')[0] || '').replace(/\s*\[전자자료\]\s*/g, ' ').replace(/\s*\/\s*[^/]*저\.?$/, '').trim();
      const year = ((g('PY', 'Y1', 'DA', 'D', 'YR').join(' ').match(/(19|20)\d{2}/) || [])[0]) || ((all.match(/(19|20)\d{2}/) || [])[0]);
      return { title, authors: g('AU', 'A1', 'A', 'A2').filter((a) => !/지도/.test(a)), year: year ? parseInt(year, 10) : null,
        thesis: /THES|Thesis|학위논문/i.test(g('TY', '0', 'RT').join(' ') + ' ' + all),
        degree: /박사|doctor|ph\.?\s?d/i.test(all) ? 'doctoral' : /석사|master/i.test(all) ? 'master' : '',
        url: (g('UR', 'U', 'LK', 'L2').find((u) => /^https:\/\//.test(u)) || '') };
    }).filter((x) => x.title && x.thesis);
  }

  // 도서관 검색 결과 화면을 그대로 복사한 글: "제목 상세보기 / 저자 / 발행처 / 연도 / 학위논문" 순서
  function parseLibraryList(text) {
    const L = String(text).replace(/\r/g, '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const out = [];
    L.forEach((line, i) => {
      if (!/상세보기$/.test(line)) return;
      const title = line.replace(/\s*상세보기$/, '').replace(/\s*\[전자자료\]\s*/g, ' ').replace(/^\(The\)\s*/i, 'The ').replace(/^\(A\)\s*/i, 'A ').trim();
      const win = L.slice(i + 1, i + 7);
      const end = win.findIndex((x) => /상세보기$/.test(x));
      const w = end >= 0 ? win.slice(0, end) : win;
      if (!w.some((x) => /학위논문/.test(x))) return;
      const year = (w.find((x) => /^(19|20)\d{2}(\.\d+)?$/.test(x)) || '').slice(0, 4);
      out.push({ title, authors: w[0] && !/대학교|학위논문|^(19|20)\d{2}/.test(w[0]) ? [w[0]] : [], year: year ? parseInt(year, 10) : null,
        thesis: true, degree: w.some((x) => /박사/.test(x)) ? 'doctoral' : w.some((x) => /석사/.test(x)) ? 'master' : '', url: '' });
    });
    // "상세보기" 글자가 빠진 복사본: "제목 / 저자 / ○○대학교 대학원 / 연도 / 학위논문" 모양을 찾아냄
    if (!out.length) {
      const noise = /표지이미지|바구니|내서재|원문보기|대출|소장|^\d+\.$|^선택$|미리보기/;
      L.forEach((line, i) => {
        if (!/대학원$/.test(line) || i < 2) return;
        const win = L.slice(i + 1, i + 4);
        const y = win.find((x) => /^(19|20)\d{2}/.test(x));
        if (!y || !win.some((x) => /학위논문/.test(x))) return;
        const author = L[i - 1];
        let k = i - 2; while (k >= 0 && noise.test(L[k])) k--;
        if (k < 0) return;
        const title = L[k].replace(/^\d+\.\s*/, '').replace(/\s*상세보기$/, '').replace(/\s*\[전자자료\]\s*/g, ' ').replace(/^\(The\)\s*/i, 'The ').replace(/^\(A\)\s*/i, 'A ').trim();
        if (title.length < 4) return;
        out.push({ title, authors: [author], year: parseInt(y.slice(0, 4), 10), thesis: true, degree: '', url: '' });
      });
    }
    // 상세정보 화면을 복사한 경우: "서명/저자사항 제목 / 저자 저", "발행사항 … 2024", "학위논문주기 학위논문(석사)"
    if (!out.length) {
      const T = String(text).replace(/\r/g, '');
      const g = (k) => { const m = T.match(new RegExp(k + '\\s*[\\t:]?\\s*([^\\n]+)')); return m ? m[1].trim() : ''; };
      const sa = g('서명/저자사항');
      if (sa && /학위논문/.test(T)) {
        const [t, a] = sa.split(/\s+\/\s+/);
        const note = g('학위논문주기');
        const y = (g('발행사항').match(/(19|20)\d{2}/) || note.match(/(19|20)\d{2}/) || [])[0];
        out.push({ title: (t || '').replace(/\s*\[전자자료\]\s*/g, ' ').replace(/^\(The\)\s*/i, 'The ').trim(), authors: [(g('개인저자') || (a || '').replace(/\s*저\.?$/, '')).replace(/[,;\s]+$/, '')].filter(Boolean),
          year: y ? parseInt(y, 10) : null, thesis: true, degree: /박사/.test(note) ? 'doctoral' : /석사/.test(note) ? 'master' : '', url: '' });
      }
    }
    return out;
  }

  async function importLibraryTheses(text, existing, members) {
    let items = parseCitations(text);
    if (!items.length) items = parseLibraryList(text);
    if (!items.length) throw new Error('학위논문을 찾지 못했습니다. 도서관 검색 결과 페이지 전체를 복사해 붙여넣었는지 확인해 주세요.');
    const key = (t) => String(t || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
    const have = new Set(existing.map((p) => key(p.title)));
    const findM = (n) => members.find((m) => m.name === n || (m.name_en && key(m.name_en) === key(n)));
    let added = 0, skipped = 0;
    for (const it of items) {
      if (have.has(key(it.title))) { skipped++; continue; }
      const people = it.authors.map((a) => a.replace(/[,;\s]+$/, '').trim()).filter(Boolean);
      const ms = people.map(findM).filter(Boolean);
      const row = { pub_type: 'thesis', degree: it.degree, title: it.title.slice(0, 500), venue: 'Kyung Hee University', year: it.year,
        authors: people.map((a) => { const m = findM(a); return m && m.name_en ? m.name_en : a; }).join(', ') || '-',
        url: it.url, member_ids: ms.map((m) => m.id) };
      const r = await sb.from('publications').insert(row);
      if (r.error) { if (/duplicate|unique/i.test(r.error.message || '')) skipped++; else throw r.error; } else { added++; have.add(key(it.title)); }
    }
    return { added, skipped };
  }

  // 소식 -------------------------------------------------------------
  pages.news = async function () {
    const root = $('#app');
    const items = sortNews(await load('gallery'));
    let html = notConfiguredNote() + `<div class="page-head"><h1>${tr('소식', 'News')}</h1><div class="page-actions">` +
      (Auth.approved() ? `<button class="btn btn-primary" data-add-news>${tr('소식 올리기', 'Post news')}</button>` : '') + `</div></div>
      <p class="hint">${tr('논문 게재, 수상, 학회 발표, 연구실 행사와 공지(연구생 모집 등)를 전합니다.', 'Publications, awards, presentations, lab events and announcements.')}</p>`;
    if (!items.length) html += emptyBox(tr('아직 소식이 없습니다.', 'No news yet.'));
    html += '<div class="news-board">';
    items.forEach((g) => {
      const mine = Auth.admin() || (Auth.approved() && g.created_by === Auth.uid());
      const imgs = (g.images || []).map(imgUrl).filter(Boolean);
      const hasVideo = (g.videos || []).length || (g.youtube || []).length;
      const hasBody = g.description || imgs.length || hasVideo || mine;
      html += `<details class="news-item${g.pinned ? ' pinned' : ''}" id="g-${esc(g.id)}" data-cat="${esc(g.category || '행사')}"${hasBody ? '' : ' data-empty'}>
        <summary>${g.pinned ? `<span class="badge pin">${tr('고정', 'Pinned')}</span>` : ''}
          <span class="news-title">${esc(en(g, 'title'))}${imgs.length ? ' <span class="news-ico" title="사진">📷</span>' : ''}${hasVideo ? ' <span class="news-ico" title="영상">▶</span>' : ''}</span>
          <span class="news-date muted">${esc(g.date)}</span></summary>
        <div class="news-body">
        ${mine ? `<div class="news-tools"><button class="link-btn" data-edit-news="${esc(g.id)}">${tr('수정', 'Edit')}</button></div>` : ''}
        ${g.description ? `<div class="prose-inline">${richText(en(g, 'description'))}</div>` : ''}
        ${imgs.length ? `<div class="gallery-grid">${imgs.map((src) => `<a href="${esc(src)}" target="_blank" rel="noopener"><img src="${esc(src)}" alt="${esc(g.title)}" loading="lazy"></a>`).join('')}</div>` : ''}
        ${(g.videos || []).map(imgUrl).filter(Boolean).map((src) => `<video class="news-video" src="${esc(src)}" controls preload="metadata" playsinline></video>`).join('')}
        ${(g.youtube || []).filter(youtubeId).map((u) => `<div class="yt-wrap"><iframe data-src="https://www.youtube-nocookie.com/embed/${esc(youtubeId(u))}${youtubeStart(u) ? '?start=' + youtubeStart(u) : ''}" title="YouTube" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`).join('')}
        </div>
      </details>`;
    });
    html += '</div>';
    root.innerHTML = html;
    $$('details.news-item', root).forEach((d) => d.addEventListener('toggle', () => {
      if (d.open) $$('iframe[data-src]', d).forEach((f) => { if (!f.src) f.src = f.dataset.src; });
      else $$('video', d).forEach((v) => v.pause());
    }));
    if (location.hash) { const t = document.getElementById(location.hash.slice(1)); if (t && t.tagName === 'DETAILS') { t.open = true; t.scrollIntoView(); } }
    const reload = () => pages.news();
    const add = $('[data-add-news]', root);
    if (add) add.addEventListener('click', () => newsModal(null, reload));
    $$('[data-edit-news]', root).forEach((b) => b.addEventListener('click', () => newsModal(items.find((g) => g.id === b.dataset.editNews), reload)));
  };

  function newsModal(g, after) {
    const cats = NEWS_CATEGORIES;
    const fields = [
      { name: 'date', label: '게재 날짜', type: 'date', required: true, help: '이 날짜 순서(최신이 위)로 목록이 정렬됩니다.' },
      { name: 'title', label: '제목', required: true, wide: true, placeholder: '예: 박주호 연구원 논문 Gait & Posture 게재 승인' },
      { name: 'description', label: '내용 (선택)', type: 'textarea', wide: true, rows: 6, help: '빈 줄로 문단을 나눕니다. "- 목록" 형식을 쓸 수 있습니다.' },
      { name: 'photos', label: g && (g.images || []).length ? `사진 추가 (현재 ${(g.images || []).length}장)` : '사진 (선택, 여러 장 가능)', type: 'files', wide: true },
      { name: 'videos', label: g && (g.videos || []).length ? `영상 추가 (현재 ${(g.videos || []).length}개)` : '영상 파일 (선택, 50MB 이하)', type: 'files', accept: 'video/mp4,video/webm,video/quicktime', wide: true, help: '긴 영상은 YouTube에 올리고 아래에 링크를 넣는 것을 권장합니다 (저장 공간 절약).' },
      { name: 'youtube', label: 'YouTube 링크 (선택, 한 줄에 하나)', type: 'textarea', rows: 2, wide: true, placeholder: 'https://youtu.be/...', help: '특정 시점부터 재생하려면 링크 끝에 ?t=1m10s 를 붙이세요 (YouTube 공유 → "시작 시간" 체크로 만든 링크도 됩니다).' },
    ];
    const vals = g ? Object.assign({}, g, { youtube: (g.youtube || []).join('\n') }) : { category: '논문', date: new Date().toISOString().slice(0, 10) };
    const danger = g ? {
      label: '삭제', confirm: '이 소식을 삭제할까요?',
      action: async () => { const r = await sb.from('gallery').delete().eq('id', g.id); if (r.error) throw r.error; toast('삭제했습니다.'); after(); },
    } : null;
    openModal(g ? '소식 수정' : '소식 올리기', formHTML(fields, vals), async (form) => {
      const v = readForm(form, fields);
      const btn = $('button[type=submit]', form);
      const yt = v.youtube.split(/\s+/).map((x) => x.trim()).filter(Boolean);
      const badYt = yt.filter((u) => !youtubeId(u));
      if (badYt.length) throw new Error('YouTube 링크 형식이 아닙니다: ' + badYt[0]);
      v.videos.forEach((f) => { if (f.size > 50 * 1024 * 1024) throw new Error(`"${f.name}" 은(는) 50MB가 넘습니다. YouTube 링크를 이용해 주세요.`); });
      let images = g ? (g.images || []).slice() : [];
      let videos = g ? (g.videos || []).slice() : [];
      if (form.elements.clear_images && form.elements.clear_images.checked) { images = []; videos = []; }
      for (let i = 0; i < v.photos.length; i++) {
        btn.textContent = `사진 업로드 ${i + 1}/${v.photos.length}`;
        images.push(await uploadImage(v.photos[i], 'news', { max: 1600 }));
      }
      for (let i = 0; i < v.videos.length; i++) {
        btn.textContent = `영상 업로드 ${i + 1}/${v.videos.length} (시간이 걸릴 수 있어요)`;
        videos.push(await uploadVideo(v.videos[i]));
      }
      const row = { category: (g && g.category) || '기타', date: v.date, title: v.title, description: v.description, images, videos, youtube: yt };
      if (Auth.admin()) row.pinned = !!(form.elements.pinned && form.elements.pinned.checked);
      const res = g ? await sb.from('gallery').update(row).eq('id', g.id).select().maybeSingle()
        : await sb.from('gallery').insert(row).select().maybeSingle();
      if (res.error) throw res.error;
      if (!res.data) throw new Error('저장되지 않았습니다. 권한을 확인해 주세요.');
      autoTranslate('gallery', res.data.id).then((d) => { if (d && d.updated) after(); });
      toast('게시했습니다.', 'ok'); after();
    }, {
      danger, submit: g ? '저장' : '게시',
      onOpen(form) {
        const extra = document.createElement('div');
        extra.className = 'field wide';
        extra.innerHTML = (g && ((g.images || []).length || (g.videos || []).length) ? `<label class="check"><input type="checkbox" name="clear_images"> 기존 사진·영상 모두 지우기</label>` : '') +
          (Auth.admin() ? `<label class="check"><input type="checkbox" name="pinned"${g && g.pinned ? ' checked' : ''}> 맨 위에 고정 (공지 등)</label>` : '');
        if (extra.innerHTML) form.querySelector('.form-error').before(extra);
      },
    });
  }

  // 장비 -------------------------------------------------------------
  function equipModal(e, after) {
    const fields = [
      { name: 'name', label: '장비명', required: true, wide: true },
      { name: 'category', label: '분류', type: 'select', options: CATEGORIES, required: true },
      { name: 'status', label: '상태', type: 'select', options: STATUSES, required: true },
      { name: 'model', label: '모델명' },
      { name: 'maker', label: '제조사' },
      { name: 'quantity', label: '수량', placeholder: '카메라 12대' },
      { name: 'year', label: '도입 연도' },
      { name: 'description', label: '주요 용도·설명', type: 'textarea', wide: true, rows: 3 },
      { name: 'link', label: '제품 사양 링크', placeholder: 'https://', wide: true },
      { name: 'photo_url', label: '사진', type: 'photo', wide: true },
    ];
    const danger = e && Auth.admin() ? {
      label: '장비 삭제', confirm: `${e.name} 을(를) 삭제할까요?`,
      action: async () => { const r = await sb.from('equipment').delete().eq('id', e.id); if (r.error) throw r.error; toast('삭제했습니다.'); after(); },
    } : null;
    openModal(e ? '장비 수정' : '장비 등록', formHTML(fields, e || { category: '기타', status: '사용 가능' }), async (form) => {
      const v = readForm(form, fields);
      if (v.link && !safeUrl(v.link)) throw new Error('링크는 http:// 또는 https:// 로 시작해야 합니다.');
      const row = {};
      ['name', 'category', 'status', 'model', 'maker', 'quantity', 'year', 'description', 'link'].forEach((k) => { row[k] = v[k]; });
      if (v.photo_url__remove) row.photo_url = '';
      if (v.photo_url.length) row.photo_url = await uploadImage(v.photo_url[0], 'equipment', { max: 1200 });
      const res = e ? await sb.from('equipment').update(row).eq('id', e.id).select().maybeSingle()
        : await sb.from('equipment').insert(row).select().maybeSingle();
      if (res.error) throw res.error;
      if (!res.data) throw new Error('저장되지 않았습니다. 권한을 확인해 주세요.');
      toast('저장했습니다.', 'ok'); after();
    }, { danger });
  }

  async function renderEquipment(root) {
    const items = (await load('equipment')).sort((a, b) => byKo(a.name, b.name));
    let html = `<div class="section-head"><h2 class="section-title">${tr('보유 장비', 'Equipment')}</h2><div class="page-actions">` +
      (Auth.approved() ? `<button class="btn btn-sm btn-primary" data-add-equip>${tr('장비 등록', 'Add equipment')}</button>` : '') + `</div></div>`;
    if (!items.length) html += emptyBox(tr('아직 등록된 장비가 없습니다.', 'No equipment listed yet.'));
    const cats = CATEGORIES.filter((c) => items.some((e) => e.category === c));
    items.forEach((e) => { if (!CATEGORIES.includes(e.category) && !cats.includes(e.category)) cats.push(e.category); });
    cats.forEach((c) => {
      html += `<div class="equip-cat"><h3 class="equip-cat-title">${esc(EN ? CAT_EN[c] || c || 'Other' : c || '기타')}</h3><div class="grid grid-equip">`;
      items.filter((e) => e.category === c).forEach((e) => {
        const spec = [[tr('모델', 'Model'), e.model], [tr('제조사', 'Maker'), e.maker], [tr('수량', 'Qty'), e.quantity], [tr('도입', 'Since'), e.year]].filter((x) => x[1]);
        html += `<article class="card equip">
          ${imgUrl(e.photo_url) ? `<div class="equip-photo"><img src="${esc(imgUrl(e.photo_url))}" alt="${esc(e.name)}" loading="lazy"></div>` : ''}
          <div class="equip-body">
            <div class="equip-top"><h3>${esc(e.name)}</h3><span class="status ${STATUS_CLASS[e.status] || 'off'}">${esc(EN ? STATUS_EN[e.status] || e.status : e.status)}</span></div>
            ${spec.length ? `<dl class="equip-spec">${spec.map((s) => `<dt>${s[0]}</dt><dd>${esc(s[1])}</dd>`).join('')}</dl>` : ''}
            ${e.description ? `<p class="equip-desc">${nl2br(e.description)}</p>` : ''}
            <div class="equip-foot">
              ${safeUrl(e.link) ? `<a href="${esc(safeUrl(e.link))}" target="_blank" rel="noopener">${tr('사양 보기', 'Specs')}</a>` : ''}
              ${Auth.approved() ? `<button class="link-btn" data-edit-equip="${esc(e.id)}">수정</button>` : ''}
              <span class="muted equip-id">${e.updated_at ? tr('업데이트 ', 'Updated ') + esc(String(e.updated_at).slice(0, 10)) : ''}</span>
            </div>
          </div></article>`;
      });
      html += `</div></div>`;
    });
    root.innerHTML = html;
    const reload = () => renderEquipment(root);
    const add = $('[data-add-equip]', root);
    if (add) add.addEventListener('click', () => equipModal(null, reload));
    $$('[data-edit-equip]', root).forEach((b) => b.addEventListener('click', () => equipModal(items.find((e) => e.id === b.dataset.editEquip), reload)));
  }
  pages.equipment = function () { location.replace(link('/about/') + '#equipment'); };

  // 로그인 / 가입 -------------------------------------------------------
  pages.login = async function () {
    const root = $('#app');
    if (!sb) { root.innerHTML = notConfiguredNote(); return; }
    const mode = new URLSearchParams(location.search).get('mode');
    if (mode === 'reset') {
      root.innerHTML = `<div class="auth-box card"><h1>새 비밀번호 설정</h1>
        <form id="reset-form" class="form-grid single">
          ${fieldHTML({ name: 'password', label: '새 비밀번호 (8자 이상)', type: 'password', required: true })}
          ${fieldHTML({ name: 'password2', label: '새 비밀번호 확인', type: 'password', required: true })}
          <div class="form-error" hidden></div>
          <button class="btn btn-primary wide" type="submit">변경</button></form></div>`;
      const f = $('#reset-form');
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('.form-error', f);
        try { await changePassword(f.password.value, f.password2.value); } catch (x) { err.textContent = errMsg(x); err.hidden = false; return; }
        toast('비밀번호를 바꿨습니다.', 'ok');
        setTimeout(() => { location.href = link('/my/'); }, 800);
      });
      return;
    }
    if (Auth.session) {
      if (Auth.approved()) { location.href = link('/my/'); return; }
      root.innerHTML = `<div class="auth-box card"><h1>승인 대기 중</h1>
        <p>${esc(Auth.session.user.email)} 계정은 관리자 승인을 기다리고 있습니다. 승인되면 다시 로그인해 주세요.</p>
        <button class="btn btn-ghost" data-logout-btn>로그아웃</button></div>`;
      $('[data-logout-btn]').addEventListener('click', logout);
      return;
    }
    root.innerHTML = `<div class="auth-box card">
      <div class="tabs"><button class="tab active" data-tab="login">로그인</button><button class="tab" data-tab="signup">회원가입</button><button class="tab" data-tab="forgot">비밀번호 찾기</button></div>
      <form data-pane="login" class="form-grid single">
        ${fieldHTML({ name: 'email', label: '이메일', type: 'email', required: true })}
        ${fieldHTML({ name: 'password', label: '비밀번호', type: 'password', required: true })}
        <div class="form-error" hidden></div>
        <button class="btn btn-primary wide" type="submit">로그인</button>
      </form>
      <form data-pane="signup" class="form-grid single" hidden>
        <p class="help">연구실 구성원만 가입할 수 있습니다. 관리자가 승인하면 바로 사용할 수 있습니다.</p>
        ${fieldHTML({ name: 'name', label: '이름 (한글)', placeholder: '홍길동', required: true })}
        <div class="name-en-row">
          ${fieldHTML({ name: 'first_en', label: '영문 이름 (First)', placeholder: 'Gildong', required: true })}
          ${fieldHTML({ name: 'last_en', label: '영문 성 (Last)', placeholder: 'Hong', required: true })}
        </div>
        <p class="help">논문 저자 이름으로 쓰입니다. 이름은 띄어 쓰지 않고 붙여 적습니다(Gildong). 첫 글자는 자동으로 대문자가 됩니다.</p>
        ${fieldHTML({ name: 'position', label: '직위', type: 'select', options: ALL_POSITIONS, required: true }, '석사과정')}
        ${fieldHTML({ name: 'email', label: '이메일 (아이디로 사용)', type: 'email', required: true })}
        ${fieldHTML({ name: 'password', label: '비밀번호 (8자 이상)', type: 'password', required: true })}
        ${fieldHTML({ name: 'password2', label: '비밀번호 확인', type: 'password', required: true })}
        <div class="form-error" hidden></div>
        <button class="btn btn-primary wide" type="submit">가입 신청</button>
      </form>
      <form data-pane="forgot" class="form-grid single" hidden>
        <p class="help">가입한 이메일로 비밀번호 재설정 링크를 보내 드립니다.</p>
        ${fieldHTML({ name: 'email', label: '이메일', type: 'email', required: true })}
        <div class="form-error" hidden></div>
        <button class="btn btn-primary wide" type="submit">재설정 메일 보내기</button>
      </form></div>`;
    autoCap($('[name=first_en]', root), oneWord); autoCap($('[name=last_en]', root), oneWord);
    const tabs = $$('.tab', root);
    const show = (t) => { tabs.forEach((b) => b.classList.toggle('active', b.dataset.tab === t)); $$('[data-pane]', root).forEach((p) => { p.hidden = p.dataset.pane !== t; }); };
    tabs.forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
    const handle = (pane, fn) => {
      const f = $(`[data-pane="${pane}"]`, root);
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!f.reportValidity()) return;
        const err = $('.form-error', f); err.hidden = true;
        const btn = $('button[type=submit]', f); const old = btn.textContent; btn.disabled = true; btn.textContent = '처리 중…';
        try { await fn(f); } catch (x) { err.textContent = errMsg(x); err.hidden = false; } finally { btn.disabled = false; btn.textContent = old; }
      });
    };
    const redirect = location.origin + link('/login/');
    handle('login', async (f) => {
      const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (error) throw error;
      await refreshAuth();
      location.href = !Auth.approved() ? link('/login/') : (Auth.account.must_change_password ? link('/my/#pw-form') : link('/my/'));
    });
    handle('signup', async (f) => {
      if (f.password.value.length < 8) throw new Error('비밀번호는 8자 이상이어야 합니다.');
      if (f.password.value !== f.password2.value) throw new Error('비밀번호가 서로 다릅니다.');
      const first = oneWord(f.first_en.value), last = oneWord(f.last_en.value);
      if (!/^[A-Za-z][A-Za-z .'-]*$/.test(first) || !/^[A-Za-z][A-Za-z .'-]*$/.test(last)) throw new Error('영문 이름과 성은 영어 알파벳으로 적어 주세요.');
      f.first_en.value = first; f.last_en.value = last;
      const { data, error } = await sb.auth.signUp({
        email: f.email.value.trim(), password: f.password.value,
        options: { data: { name: f.name.value.trim(), name_en: `${first} ${last}`, position: f.position.value }, emailRedirectTo: redirect },
      });
      if (error) throw error;
      if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw new Error('이미 가입된 이메일입니다. 로그인하거나 비밀번호 찾기를 이용하세요.');
      }
      const mailSent = !(data && data.session);
      if (!mailSent) await refreshAuth();
      root.innerHTML = `<div class="auth-box card"><h1>가입 신청 완료</h1>
        <p><strong>${esc(f.email.value.trim())}</strong> 로 가입 신청했습니다.</p>
        <ol class="steps">${mailSent ? '<li>메일의 링크를 눌러 인증합니다. (스팸함도 확인)</li>' : ''}<li>관리자가 승인하면 이 이메일과 비밀번호로 로그인해 사용할 수 있습니다.</li></ol>
        <a class="btn btn-ghost" href="${link('/')}">홈으로</a></div>`;
    });
    handle('forgot', async (f) => {
      const { error } = await sb.auth.resetPasswordForEmail(f.email.value.trim(), { redirectTo: location.origin + link('/login/?mode=reset') });
      if (error) throw error;
      toast('재설정 메일을 보냈습니다. 메일함을 확인하세요.', 'ok');
    });
  };

  // 내 정보 ----------------------------------------------------------
  pages.my = async function () {
    const root = $('#app');
    if (!sb) { root.innerHTML = notConfiguredNote(); return; }
    if (!Auth.session) { location.href = link('/login/'); return; }
    if (!Auth.approved()) { location.href = link('/login/'); return; }
    const m = Auth.member;
    const fields = memberFields(false);
    const [pubs, members] = await Promise.all([load('publications'), load('members')]);
    const mm = Object.fromEntries(members.map((x) => [x.id, x]));
    const myPubs = m ? sortPubs(pubs.filter((p) => (p.member_ids || []).includes(m.id))) : [];
    root.innerHTML = `<div class="page-head"><h1>내 정보</h1><div class="page-actions">
        ${m ? `<a class="btn btn-ghost" href="${link('/members/')}#${esc(m.slug)}">내 카드 보기</a>` : ''}</div></div>
      <p class="hint">${esc(Auth.session.user.email)} · ${Auth.admin() ? '관리자' : '구성원'} 계정 · 저장하면 홈페이지에 바로 반영됩니다.</p>
      <form id="my-form" class="card form-card form-grid">${formHTML(fields, m || { name: Auth.account.display_name, name_en: Auth.account.name_en || '', position: Auth.account.requested_position || '석사과정', email: Auth.session.user.email })}
        <div class="form-error" hidden></div>
        <div class="form-actions wide"><span class="spacer"></span><button class="btn btn-primary" type="submit">저장</button></div>
      </form>
      <section class="section"><div class="section-head"><h2 class="section-title">내 연구 실적</h2><div class="page-actions"><button class="btn btn-sm btn-ghost" data-my-conf>학회 발표 등록</button><button class="btn btn-sm btn-primary" data-my-pub>+ 등록</button></div></div>
        ${myPubs.length ? `<ol class="pub-list">${myPubs.map((p) => pubItem(p, mm)).join('')}</ol>` : emptyBox('아직 연결된 논문이 없습니다. ORCID를 등록하거나 논문 페이지에서 직접 등록하세요.')}
      </section>
      <section class="section"><h2 class="section-title">바로가기</h2>
        <div class="quick-links"><a class="card quick" href="${link('/news/')}">📰 소식 올리기 (논문 게재·수상·학회)</a><a class="card quick" href="${link("/about/")}#equipment">🔧 장비 등록·상태 변경</a><a class="card quick" href="${link('/publications/')}?type=conference">🎤 학회 발표 보기</a></div>
      </section>
      <section class="section"><h2 class="section-title">계정 · 비밀번호 변경</h2>
        ${Auth.account.must_change_password ? '<p class="notice">임시 비밀번호로 로그인했습니다. 지금 새 비밀번호를 정해 주세요.</p>' : ''}
        <form id="pw-form" class="card form-card form-grid">
          ${fieldHTML({ name: 'password', label: '새 비밀번호 (8자 이상)', type: 'password' })}
          ${fieldHTML({ name: 'password2', label: '새 비밀번호 확인', type: 'password' })}
          <div class="form-actions wide"><span class="spacer"></span><button class="btn btn-ghost" type="submit">비밀번호 변경</button></div>
        </form></section>`;
    bindPhotoPreview(root);
    const f = $('#my-form');
    attachIdFinders(f, m);
    wireDegree(f);
    if (f.elements.orcid && !f.elements.orcid.value.trim()) {
      orcidByEmail(Auth.session.user.email).then((hit) => {
        if (!hit || f.elements.orcid.value.trim()) return;
        f.elements.orcid.value = hit.id;
        const note = document.createElement('p'); note.className = 'help ok-note';
        note.textContent = `가입 이메일로 ORCID(${hit.id}, ${hit.name})를 찾아 채웠습니다. 본인이 맞으면 저장을 누르세요.`;
        f.elements.orcid.closest('.field').appendChild(note);
      });
    }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!f.reportValidity()) return;
      const err = $('.form-error', f); err.hidden = true;
      const btn = $('button[type=submit]', f); btn.disabled = true; btn.textContent = '저장 중…';
      try {
        const saved = await saveMember(f, Auth.member, false);
        Auth.member = saved;
        toast('저장했습니다. 홈페이지에 바로 반영됩니다.', 'ok');
        pages.my();
      } catch (x) { err.textContent = errMsg(x); err.hidden = false; } finally { btn.disabled = false; btn.textContent = '저장'; }
    });
    $('#pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = e.target;
      try { await changePassword(p.password.value, p.password2.value); toast('비밀번호를 바꿨습니다.', 'ok'); pages.my(); }
      catch (x) { toast(errMsg(x), 'err'); }
    });
    if (location.hash === '#pw-form' || Auth.account.must_change_password) {
      const pf = $('#pw-form'); pf.scrollIntoView({ block: 'center' }); pf.password.focus();
    }
    $$('[data-edit-pub]', root).forEach((b) => b.addEventListener('click', () => pubModal(pubs.find((p) => p.id === b.dataset.editPub), members, () => pages.my())));
    $('[data-my-pub]', root).addEventListener('click', () => pubModal(null, members, () => pages.my()));
    $('[data-my-conf]', root).addEventListener('click', () => pubModal(null, members, () => pages.my(), { pub_type: 'Conference' }));
  };

  // 관리자 -----------------------------------------------------------
  pages.admin = async function () {
    const root = $('#app');
    if (!sb) { root.innerHTML = notConfiguredNote(); return; }
    if (!Auth.admin()) { root.innerHTML = emptyBox('관리자만 볼 수 있는 페이지입니다.'); return; }
    const [accRes, members, pubs] = await Promise.all([
      sb.from('accounts').select('*').order('created_at', { ascending: false }),
      load('members'), load('publications'),
    ]);
    const accounts = accRes.data || [];
    const pageRows = await load('site_pages');
    const pv = (k, fb) => { const r = pageRows.find((x) => x.key === k); return r ? r.body : fb; };
    const contact = {
      email: pv('contact_email', ($('[data-contact="email"]') || {}).textContent || ''),
      phone: pv('contact_phone', ($('[data-contact="phone"]') || {}).textContent || ''),
      address: pv('contact_address', ($('[data-contact="address"]') || {}).textContent || ''),
      address_en: pv('contact_address_en', ''),
      person: pv('contact_person', ''),
    };
    const pending = accounts.filter((a) => a.status === 'pending');
    const others = accounts.filter((a) => a.status !== 'pending');
    const memberOf = (uid) => members.find((m) => m.user_id === uid);
    const hiddenPubs = pubs.filter((p) => p.hidden);
    const row = (a) => `<tr>
        <td><strong>${esc(a.display_name || '-')}</strong>${a.name_en ? ` <span class="muted small">${esc(a.name_en)}</span>` : ''}<br><span class="small">아이디: ${esc(a.email)}</span></td>
        <td>${esc(a.requested_position || '')}</td>
        <td><span class="badge ${a.status}">${{ pending: '대기', approved: '승인', rejected: '거절' }[a.status]}</span>${a.is_admin ? ' <span class="badge admin">관리자</span>' : ''}</td>
        <td class="small muted">${esc(String(a.created_at).slice(0, 10))}</td>
        <td class="actions">${a.status !== 'approved' ? `<button class="btn btn-sm btn-primary" data-acc="${a.user_id}" data-set="approve">승인</button>` : ''}
          ${a.status === 'pending' ? `<button class="btn btn-sm btn-ghost" data-acc="${a.user_id}" data-set="reject">거절</button>` : ''}
          ${a.status === 'approved' && a.user_id !== Auth.uid() ? `<button class="btn btn-sm btn-ghost" data-acc="${a.user_id}" data-set="reject">사용 중지</button>` : ''}
          ${a.status === 'approved' ? `<button class="btn btn-sm btn-ghost" data-acc="${a.user_id}" data-set="${a.is_admin ? 'unadmin' : 'admin'}">${a.is_admin ? '관리자 해제' : '관리자 지정'}</button>` : ''}
          ${a.status === 'approved' ? `<button class="btn btn-sm btn-ghost" data-reset="${a.user_id}" data-email="${esc(a.email)}">비밀번호 초기화</button>` : ''}
          ${a.status === 'approved' && memberOf(a.user_id) ? `<button class="btn btn-sm btn-ghost" data-edit-member="${memberOf(a.user_id).id}">정보 수정</button>` : ''}
        </td></tr>`;
    root.innerHTML = `<div class="page-head"><h1>관리자</h1></div>
      <section class="section"><h2 class="section-title">가입 신청 <span class="count">${pending.length}</span></h2>
        ${pending.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>신청 직위</th><th>상태</th><th>신청일</th><th></th></tr></thead><tbody>${pending.map(row).join('')}</tbody></table></div>` : emptyBox('대기 중인 신청이 없습니다.')}
      </section>
      <section class="section"><h2 class="section-title">계정 목록</h2>
        <div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>신청 직위</th><th>상태</th><th>가입일</th><th></th></tr></thead><tbody>${others.map(row).join('')}</tbody></table></div>
      </section>
      <section class="section"><div class="section-head"><h2 class="section-title">구성원 정보 수정</h2><button class="btn btn-sm btn-primary" data-add-member>계정 없는 구성원 추가</button></div>
        <p class="hint">줄을 누르면 바로 수정할 수 있습니다. 교수님·예전 졸업생처럼 계정이 없는 분도 추가할 수 있고, 공개를 끄면 홈페이지에서 숨겨집니다.</p>
        <input class="search" type="search" id="member-search" placeholder="이름·아이디·직위로 찾기">
        <p class="hint">▲▼ 로 같은 직위 안의 순서(서열)를 정합니다. 구성원 페이지와 논문 페이지에 이 순서로 나옵니다.</p>
        <div class="table-wrap"><table class="table clickable" id="member-table"><thead><tr><th>순서</th><th>이름</th><th>직위</th><th>아이디(계정)</th><th>공개</th><th></th></tr></thead><tbody>
        ${members.slice().sort(rankSort).map((m) => {
          const acc = accounts.find((x) => x.user_id === m.user_id);
          return `<tr data-row-member="${m.id}" data-search="${esc([m.name, m.name_en, m.position, acc ? acc.email : ''].join(' ').toLowerCase())}">
          <td class="order-cell"><button class="icon-btn order-btn" data-move="${m.id}" data-dir="-1" title="위로">▲</button><button class="icon-btn order-btn" data-move="${m.id}" data-dir="1" title="아래로">▼</button></td>
          <td><strong>${esc(m.name)}</strong> <span class="muted small">${esc(m.name_en || '')}</span></td><td>${esc(m.position)}</td>
          <td class="small">${acc ? esc(acc.email) : '<span class="muted">계정 없음</span>'}</td>
          <td><label class="switch"><input type="checkbox" data-visible="${m.id}"${m.visible !== false ? ' checked' : ''}><span></span></label></td>
          <td class="actions"><button class="btn btn-sm btn-ghost" data-edit-member="${m.id}">수정</button></td></tr>`; }).join('')}
        </tbody></table></div>
      </section>
      ${(() => {
        const need = members.filter((m) => !m.openalex && oaCandidates(m).length).sort(rankSort);
        if (!need.length) return '';
        return `<section class="section"><h2 class="section-title">OpenAlex 연결 확인 <span class="count">${need.length}</span></h2>
        <p class="hint">ORCID가 없는 구성원을 영문 이름·소속으로 찾은 후보입니다. 맞는 사람을 고르면 다음 자동 업데이트(매주 월요일)부터 논문이 들어옵니다. 동명이인이면 "아님"을 누르세요.</p>
        ${need.map((m) => `<div class="card oa-card"><div class="oa-head"><strong>${esc(m.name)}</strong> <span class="muted small">${esc(m.name_en || '')} · ${esc(posLabel(m.position))}</span></div>
          ${oaCandidates(m).map((c) => `<div class="oa-cand"><div class="oa-info">${oaCandHTML(c)} <a class="small" href="https://openalex.org/authors/${esc(c.id)}" target="_blank" rel="noopener">OpenAlex에서 보기</a></div>
            <div class="oa-btns"><button class="btn btn-sm btn-primary" data-oa-ok="${esc(m.id)}" data-oa="${esc(c.id)}">맞음</button><button class="btn btn-sm btn-ghost" data-oa-no="${esc(m.id)}" data-oa="${esc(c.id)}">아님</button></div></div>`).join('')}
        </div>`).join('')}</section>`;
      })()}
      <section class="section"><h2 class="section-title">연구실 연락처</h2>
        <p class="hint">홈 화면과 맨 아래에 표시되는 연락처입니다. 저장하면 바로 바뀝니다.</p>
        <form id="contact-form" class="card form-card form-grid">
          ${fieldHTML({ name: 'contact_person', label: '총괄 관리자 (연락 담당)', type: 'select', wide: true, empty: '지정 안 함 — 아래 대표 이메일 사용',
            options: members.filter((m) => m.position !== '졸업생' && m.email).sort(rankSort).map((m) => ({ value: m.id, label: `${m.name} (${posLabel(m.position)}) · ${m.email}` })),
            help: '지정하면 사이트 아래쪽·첫 화면 연락처·연구원 모집의 문의처가 모두 이 사람의 이름과 이메일로 바뀝니다. 담당이 바뀌면 여기만 바꾸세요.' }, contact.person || '')}
          ${fieldHTML({ name: 'contact_email', label: '대표 이메일 (총괄 관리자를 지정하지 않을 때)', type: 'email' }, contact.email || '')}
          ${fieldHTML({ name: 'contact_phone', label: '전화 (선택)' }, contact.phone || '')}
          ${fieldHTML({ name: 'contact_address', label: '주소', wide: true }, contact.address || '')}
          ${fieldHTML({ name: 'contact_address_en', label: '주소 (영어 화면용)', wide: true, placeholder: 'Kyung Hee University, 1732 Deogyeong-daero, Giheung-gu, Yongin-si, Gyeonggi-do, Korea' }, contact.address_en || '')}
          <div class="form-actions wide"><span class="spacer"></span><button class="btn btn-primary" type="submit">연락처 저장</button></div>
        </form>
      </section>
      <section class="section"><h2 class="section-title">첫 화면 영상</h2>
        <form id="home-video-form" class="card form-card form-grid">
          ${fieldHTML({ name: 'home_video', label: 'YouTube 링크', wide: true, placeholder: 'https://youtu.be/… (시작 시각은 ?t=70 처럼)', help: '홈 화면 맨 위에 소리 없이 자동 재생됩니다(브라우저 정책상 자동 재생은 음소거만 가능 — 방문자가 소리를 켤 수 있음). 비우고 저장하면 영상이 사라집니다.' }, pv('home_video', ''))}
          <div class="form-actions wide"><span class="spacer"></span><button class="btn btn-primary" type="submit">영상 저장</button></div>
        </form>
      </section>
      <section class="section"><h2 class="section-title">영어 자동 번역</h2>
        <div class="card form-card"><p class="help">글을 저장하면 자동으로 영어 번역이 만들어집니다(EN 화면용). 예전 글이나 번역이 빠진 글을 한꺼번에 번역하려면 누르세요. 이미 번역된 글과 직접 쓴 영어는 건너뜁니다.</p>
          <button class="btn btn-ghost" data-translate-all>빠진 번역 모두 채우기</button> <span class="small muted" data-translate-status></span></div>
      </section>
      <section class="section"><h2 class="section-title">숨긴 논문 <span class="count">${hiddenPubs.length}</span></h2>
        ${hiddenPubs.length ? `<ul class="plain-list">${hiddenPubs.map((p) => `<li>${esc(p.title)} <span class="muted small">(${esc(p.year || '')})</span> <button class="btn btn-sm btn-ghost" data-unhide="${p.id}">다시 보이기</button></li>`).join('')}</ul>` : emptyBox('숨긴 논문이 없습니다. 논문 페이지에서 각 논문의 "수정"으로 숨길 수 있습니다.')}
      </section>`;
    const reload = () => pages.admin();
    const trBtn = $('[data-translate-all]', root);
    if (trBtn) trBtn.addEventListener('click', async () => {
      const st = $('[data-translate-status]', root);
      trBtn.disabled = true; st.textContent = '번역 중… (글이 많으면 1분 정도 걸립니다)';
      try {
        const { data, error } = await sb.functions.invoke('translate', { body: { all: true } });
        if (error) throw error;
        st.textContent = data && data.error === 'no_key' ? '번역 키가 아직 설정되지 않았습니다 (ADMIN_GUIDE 참고).' : `완료: ${data.updated}건 번역, ${data.skipped}건은 이미 되어 있음`;
      } catch (e) { st.textContent = '번역 실패: ' + errMsg(e) + ' — 번역 기능 설정을 확인해 주세요.'; }
      trBtn.disabled = false;
    });
    $$('[data-acc]', root).forEach((b) => b.addEventListener('click', async () => {
      const act = b.dataset.set; const id = b.dataset.acc;
      const patch = { approve: { status: 'approved' }, reject: { status: 'rejected', is_admin: false }, admin: { is_admin: true }, unadmin: { is_admin: false } }[act];
      if (act === 'unadmin' && id === Auth.uid() && !confirm('본인의 관리자 권한을 해제할까요?')) return;
      if (act === 'reject' && !confirm('이 계정을 거절/사용 중지할까요? (구성원 카드는 남습니다)')) return;
      const r = await sb.from('accounts').update(patch).eq('user_id', id);
      if (r.error) { toast(errMsg(r.error), 'err'); return; }
      toast('변경했습니다.', 'ok');
      if (act === 'approve') {
        const acc = accounts.find((a) => a.user_id === id);
        const hit = acc && await orcidByEmail(acc.email);
        if (hit) {
          const u = await sb.from('members').update({ orcid: hit.id }).eq('user_id', id).eq('orcid', '').select('id');
          if (!u.error && u.data && u.data.length) toast(`가입 이메일로 ORCID(${hit.id})를 찾아 연결했습니다.`, 'ok');
        }
      }
      if (id === Auth.uid()) { await refreshAuth(); renderAuthNav(); }
      reload();
    }));
    $$('[data-oa-ok], [data-oa-no]', root).forEach((b) => b.addEventListener('click', async () => {
      const ok = 'oaOk' in b.dataset;
      const m = members.find((x) => x.id === (b.dataset.oaOk || b.dataset.oaNo));
      const patch = ok ? { openalex: b.dataset.oa } : { openalex_rejected: [...new Set([...(m.openalex_rejected || []), b.dataset.oa])] };
      const r = await sb.from('members').update(patch).eq('id', m.id);
      if (r.error) { toast(errMsg(r.error), 'err'); return; }
      toast(ok ? `${m.name} 님을 연결했습니다. 다음 자동 업데이트부터 논문이 들어옵니다.` : '후보에서 뺐습니다.', 'ok');
      reload();
    }));
    $$('[data-visible]', root).forEach((c) => c.addEventListener('change', async () => {
      const r = await sb.from('members').update({ visible: c.checked }).eq('id', c.dataset.visible);
      if (r.error) { toast(errMsg(r.error), 'err'); c.checked = !c.checked; } else toast(c.checked ? '공개했습니다.' : '숨겼습니다.');
    }));
    $$('[data-edit-member]', root).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); editMemberModal(members.find((m) => m.id === b.dataset.editMember), true, reload); }));
    $$('[data-row-member]', root).forEach((tr) => tr.addEventListener('click', (e) => {
      if (e.target.closest('input, label, button, a')) return;
      editMemberModal(members.find((m) => m.id === tr.dataset.rowMember), true, reload);
    }));
    $$('[data-move]', root).forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const me = members.find((m) => m.id === b.dataset.move);
      const group = members.filter((m) => m.position === me.position).sort(rankSort);
      const i = group.indexOf(me); const j = i + parseInt(b.dataset.dir, 10);
      if (j < 0 || j >= group.length) return toast('같은 직위 안에서만 움직일 수 있습니다.');
      [group[i], group[j]] = [group[j], group[i]];
      b.disabled = true;
      for (let k = 0; k < group.length; k++) {
        const want = (k + 1) * 10;
        if (group[k].sort_order !== want) {
          const r = await sb.from('members').update({ sort_order: want }).eq('id', group[k].id);
          if (r.error) { toast(errMsg(r.error), 'err'); return reload(); }
        }
      }
      reload();
    }));
    $('#member-search').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      $$('#member-table tbody tr', root).forEach((tr) => { tr.style.display = !q || tr.dataset.search.includes(q) ? '' : 'none'; });
    });
    $$('[data-reset]', root).forEach((b) => b.addEventListener('click', async () => {
      const email = b.dataset.email;
      if (!confirm(`${email} 의 비밀번호를 초기화할까요?\n임시 비밀번호가 만들어지고, 기존 로그인은 끊깁니다.`)) return;
      const { data, error } = await sb.rpc('admin_reset_password', { target: b.dataset.reset });
      if (error) return toast(errMsg(error), 'err');
      showTempPassword(email, data);
    }));
    $('[data-add-member]', root).addEventListener('click', () => editMemberModal(null, true, reload));
    $('#contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const email = f.contact_email.value.trim();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('이메일 형식이 올바르지 않습니다.', 'err');
      const rows = [
        { key: 'contact_email', title: '대표 이메일', body: email },
        { key: 'contact_phone', title: '전화', body: f.contact_phone.value.trim() },
        { key: 'contact_address', title: '주소', body: f.contact_address.value.trim() },
        { key: 'contact_address_en', title: 'Address (EN)', body: f.contact_address_en.value.trim() },
        { key: 'contact_person', title: '총괄 관리자', body: f.contact_person.value },
      ];
      const r = await sb.from('site_pages').upsert(rows);
      if (r.error) return toast(errMsg(r.error), 'err');
      toast('연락처를 저장했습니다.', 'ok'); applyContact();
    });
    $('#home-video-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = e.target.home_video.value.trim();
      if (url && !youtubeId(url)) return toast('YouTube 링크(youtu.be/… 또는 youtube.com/watch?v=…)를 넣어 주세요.', 'err');
      const r = await sb.from('site_pages').upsert([{ key: 'home_video', title: '첫 화면 영상', body: url }]);
      if (r.error) return toast(errMsg(r.error), 'err');
      toast(url ? '첫 화면 영상을 저장했습니다.' : '첫 화면 영상을 뺐습니다.', 'ok');
    });
    $$('[data-unhide]', root).forEach((b) => b.addEventListener('click', async () => {
      const r = await sb.from('publications').update({ hidden: false }).eq('id', b.dataset.unhide);
      if (r.error) toast(errMsg(r.error), 'err'); else { toast('다시 보이게 했습니다.'); reload(); }
    }));
  };

  // ------------------------------------------------------------------ boot
  // 연락처: 관리자 페이지에서 저장한 값이 있으면 그것으로 표시
  // 총괄 관리자(연락 담당)를 지정하면 그 사람의 이름·이메일이 사이트 전체 문의처가 됩니다
  async function contactPerson(rows, members) {
    const r = rows.find((x) => x.key === 'contact_person');
    const id = r && r.body ? r.body.trim() : '';
    if (!id) return null;
    const ms = members || await load('members');
    const m = ms.find((x) => x.id === id && x.email);
    return m || null;
  }

  async function applyContact() {
    const rows = await load('site_pages');
    const get = (k) => { const r = rows.find((x) => x.key === k); return r ? r.body.trim() : null; };
    const person = await contactPerson(rows).catch(() => null);
    const vals = { email: (person && person.email) || get('contact_email'), address: (EN && get('contact_address_en')) || get('contact_address'), phone: get('contact_phone') };
    Object.entries(vals).forEach(([k, v]) => {
      if (v === null) return;
      $$(`[data-contact="${k}"]`).forEach((el) => {
        el.textContent = v;
        if (k === 'email' && el.tagName === 'A') el.href = 'mailto:' + v;
      });
      $$(`[data-contact-row="${k}"]`).forEach((row) => { row.hidden = !v; });
    });
    return vals;
  }

  function applyLang() {
    const btn = $('[data-lang-toggle]');
    if (btn) {
      btn.textContent = EN ? '한국어' : 'EN';
      btn.setAttribute('aria-label', EN ? '한국어로 보기' : 'View in English');
      btn.addEventListener('click', () => { try { localStorage.setItem('lab.lang', EN ? 'ko' : 'en'); } catch (e) { /* 저장 안 되면 무시 */ } location.reload(); });
    }
    if (!EN) return;
    document.documentElement.lang = 'en';
    $$('[data-en]').forEach((el) => { el.textContent = el.dataset.en; });
    // 상단 소속: 넓은 화면에서는 학과까지 한 줄, 좁으면 대학 이름만
    const be = $('.brand-en');
    if (be && / · /.test(be.textContent)) { const [u, d] = be.textContent.split(' · '); be.innerHTML = `${esc(u)}<span class="brand-dept">${esc(d)}</span>`; }
    $$('[data-en-html]').forEach((el) => { el.innerHTML = esc(el.dataset.enHtml).replace(/\|/g, '<br>'); });
    const t = document.body.dataset.titleEn;
    document.title = (t ? t + ' | ' : '') + 'Clinical Biomechanics Lab';
  }

  // 학력·경력 한 줄 맞춤: 좁은 화면에서 넘치면 글자를 조금 줄이고, 그래도 넘치면 긴 학교 이름을 약자로(전체 이름은 길게 누르면 보임)
  const FIT_SEL = '.pi-body .member-edu li, .member-wide .member-edu li';
  const initials = (words) => words.filter((w) => /^[A-Z]/.test(w)).map((w) => w[0]).join('');
  const SHORTEN = [
    (s) => s.replace(/\bDepartment of\b/g, 'Dept. of'),
    (s) => s.replace(/\bUniversity of [A-Z][A-Za-z]*(?:\s+(?:of|for|and|&|[A-Z][A-Za-z]*))*/g, (m) => { const a = 'U' + initials(m.split(/\s+/).slice(2)); return a.length >= 3 ? a : m.replace('University', 'Univ.'); }),
    (s) => s.replace(/\b(?:[A-Z][A-Za-z]+\s+){1,3}University\b/g, (m) => initials(m.split(/\s+/))),
  ];
  function fitLines() {
    const narrow = matchMedia('(max-width: 760px)').matches;
    const lists = new Set($$(FIT_SEL).map((li) => li.parentElement));
    lists.forEach((ul) => {
      const items = [...ul.children];
      items.forEach((li) => {
        if (li.dataset.full == null) li.dataset.full = li.textContent;
        li.textContent = li.dataset.full; li.style.fontSize = ''; li.classList.remove('fit-wrap'); li.removeAttribute('title');
      });
      if (!narrow) return;
      const base = parseFloat(getComputedStyle(ul.children[0] || ul).fontSize);
      const over = (li) => li.scrollWidth > li.clientWidth + 1;
      // 한 목록 안에서는 글자 크기를 똑같이: 각 줄이 들어가는 가장 큰 크기를 구해 그중 가장 작은 값으로
      let size = base;
      items.forEach((li) => {
        for (let lvl = 0; lvl <= SHORTEN.length; lvl++) {
          li.textContent = SHORTEN.slice(0, lvl).reduce((t, f) => f(t), li.dataset.full);
          let fs = base; li.style.fontSize = fs + 'px';
          while (over(li) && fs > 12) { fs -= 0.25; li.style.fontSize = fs + 'px'; }
          if (!over(li)) { size = Math.min(size, fs); if (lvl) li.title = li.dataset.full; return; }
        }
        li.textContent = li.dataset.full; li.classList.add('fit-wrap');
      });
      items.forEach((li) => { li.style.fontSize = size < base ? size + 'px' : ''; });
    });
  }
  let fitTimer;
  const fitSoon = () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitLines, 60); };
  addEventListener('resize', fitSoon);

  async function boot() {
    applyLang();
    applyContact().catch(() => {});
    $$('img[data-hide-on-error]').forEach((img) => {
      const hide = () => img.remove();
      if (img.complete && img.naturalWidth === 0) hide(); else img.addEventListener('error', hide);
    });
    await authReady;
    renderAuthNav();
    renderPasswordBanner();
    const page = document.body.dataset.page;
    const app0 = $('#app');
    if (app0) new MutationObserver(fitSoon).observe(app0, { childList: true, subtree: true });
    if (pages[page]) {
      try { await pages[page](); } catch (e) {
        console.error(e);
        const app = $('#app'); if (app) app.insertAdjacentHTML('afterbegin', `<p class="notice">불러오는 중 오류가 발생했습니다: ${esc(errMsg(e))}</p>`);
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.Lab = { sb, Auth, load };
})();

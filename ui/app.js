/* HLK Viewer 1.3.0 web UI（ui-kit 4.0）— 對接 hlk_web.py。
 * 畫面：還沒開檔（拖放／路徑／最近開過）、.hlkx 結果檔（指標＋清單＋細節）、.hlkp 專案檔（執行紀錄／錯誤／Log 串流）、單一 .wtl。 */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var ic = function (n, s) { return window.TbIcons ? TbIcons.svg(n, { size: s || 16 }) : ''; };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var OPEN_EXTS = ['.hlkx', '.hlk', '.hlkp', '.wtl'];
  var UPLOAD_MAX = 4 * 1024 * 1024 * 1024;

  var S = {
    pkg: null,          // /api/pkg result（state=ready）
    seq: 0,             // 換檔世代：丟掉舊檔的慢回應
    failSeq: 0,         // 已提示過的開檔失敗序號
    loading: false, loadToast: null, uploading: false,
    f: '*', q: '', mach: '', sort: { key: 'name', dir: 1 },
    sel: {}, cur: null,
    run: { f: '*', q: '', sort: { key: 'time', dir: -1 } },
    err: { q: '', cur: 0 },
    ch: { f: '*', data: null, loading: false, error: '' },
    exporting: false
  };

  /* ---------------------------------------------------------------- 通訊 */
  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); });
  }
  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Toolbox-Request': '1' },
      body: JSON.stringify(body || {})
    }).then(function (r) { return r.json(); });
  }
  function errMsg(res, fallback) {
    return (res && res.error && (res.error.message || res.error.code)) || fallback || '發生錯誤';
  }
  function download(url) {
    var a = document.createElement('a');
    a.href = url; a.download = ''; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  }
  function openTab(url) { window.open(url, '_blank', 'noopener'); }

  /* ---------------------------------------------------------------- 格式 */
  function size(n) {
    n = +n || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function parseT(s) {
    var m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s || '');
    return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
  }
  function durSec(sec) {
    if (!(sec >= 0) || isNaN(sec)) return '—';
    if (sec < 60) return Math.round(sec) + ' 秒';
    var m = Math.round(sec / 60);
    return m >= 60 ? Math.floor(m / 60) + ' 小時 ' + (m % 60) + ' 分' : m + ' 分';
  }
  function testDur(t) { var a = parseT(t.start), b = parseT(t.end); return (isNaN(a) || isNaN(b) || b < a) ? NaN : (b - a) / 1000; }
  function dateOf(ms) {
    if (!ms) return '';
    var d = new Date(ms * 1000), now = new Date();
    var p = function (x) { return (x < 10 ? '0' : '') + x; };
    var hm = p(d.getHours()) + ':' + p(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
    var y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
    return d.getFullYear() === now.getFullYear() ? (d.getMonth() + 1) + '/' + d.getDate() : d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }
  function baseName(p) { return String(p || '').replace(/.*[\\/]/, ''); }
  function extOf(n) { var m = /\.[^.\\/]+$/.exec(n || ''); return m ? m[0].toLowerCase() : ''; }
  var LBL = { 1: ['PASS', 'ok'], 2: ['FAIL', 'danger'], 0: ['未執行', ''] };
  function stOf(t) { return t.run ? (t.status === 1 ? 1 : (t.status === 2 ? 2 : 0)) : 0; }
  function badge(st) { var l = LBL[st] || ['—', '']; return '<span class="tb-badge' + (l[1] ? ' tb-badge--' + l[1] : '') + '">' + l[0] + '</span>'; }

  /* ---------------------------------------------------------------- 畫面切換 */
  var VIEWS = ['v-empty', 'v-results', 'v-project', 'v-wtl'];
  var KIND_LABEL = { results: null, project: '.hlkp', wtl: '.wtl' };
  function show(v) {
    VIEWS.forEach(function (id) { $('#' + id).hidden = id !== v; });
    $('#prjTabs').hidden = v !== 'v-project';
    var p = S.pkg;
    $('#fileBtn').hidden = v === 'v-empty' || !p;
    if (p) {
      $('#fileKind').textContent = KIND_LABEL[p.kind] || (extOf(p.name) || '.hlkx');
      $('#fileName').textContent = p.name;
      $('#fileBtn').title = (p.upload ? '拖進來的檔案（暫存副本）' : p.path) + '\n點一下換檔';
    }
    document.title = p ? p.name + ' — HLK Viewer' : 'HLK Viewer';
  }

  /* ---------------------------------------------------------------- 開檔 */
  function setLoading(on, name) {
    S.loading = on;
    $('#openBtn').disabled = on; $('#pathOpen').disabled = on;
    if (drop) drop.setBusy(on || S.uploading);
    if (on) {
      if (S.loadToast) S.loadToast.update('正在開啟 ' + name + '…（大檔要解壓縮，約需數秒）', { kind: 'load', ttl: 0, closable: false });
      else S.loadToast = tbToast('正在開啟 ' + name + '…（大檔要解壓縮，約需數秒）', { kind: 'load', ttl: 0, closable: false });
    } else if (S.loadToast) { S.loadToast.close(); S.loadToast = null; }
  }
  function openPath(path) {
    path = String(path || '').trim().replace(/^"|"$/g, '');
    if (!path) { tbToast('請輸入檔案路徑，或按資料夾按鈕選檔', { kind: 'warn' }); $('#pathIn').focus(); return; }
    if (OPEN_EXTS.indexOf(extOf(path)) < 0) { tbToast('只能開 .hlkx／.hlk／.hlkp／.wtl 檔案', { kind: 'warn' }); return; }
    if (S.loading || S.exporting) { tbToast(S.exporting ? '匯出進行中，完成後再換檔' : '正在開啟其他檔案，請稍候', { kind: 'warn' }); return; }
    setLoading(true, baseName(path));
    post('/api/open', { path: path }).then(function (res) {
      if (!res.ok) { setLoading(false); tbToast('開不了 ' + baseName(path) + '：' + errMsg(res), { kind: 'danger', ttl: 10000 }); return; }
      if (res.result && res.result.state === 'ready') { setLoading(false); refreshPkg(true); return; }
      pollLoad();
    }, function () { setLoading(false); tbToast('連不上本機服務，請確認 HLK Viewer 還開著', { kind: 'danger' }); });
  }
  function pollLoad() {
    setTimeout(function () {
      getJson('/api/pkg').then(function (res) {
        var r = res.result || {};
        if (r.state === 'loading') { pollLoad(); return; }
        setLoading(false);
        applyPkg(r, true);
      }, function () { setLoading(false); tbToast('連線中斷，無法確認開檔結果', { kind: 'danger' }); });
    }, 300);
  }
  function refreshPkg(fresh) {
    return getJson('/api/pkg').then(function (res) {
      var r = res.result || {};
      if (r.state === 'loading') { setLoading(true, r.loadingName || ''); pollLoad(); return; }
      applyPkg(r, fresh);
    });
  }
  function applyPkg(r, fresh) {
    if (r.failed && r.failed.seq > S.failSeq) {
      S.failSeq = r.failed.seq;
      if (fresh) tbToast('開不了 ' + baseName(r.failed.path) + '：' + r.failed.message + (r.state === 'ready' ? '（原本的檔案仍開著）' : ''), { kind: 'danger', ttl: 12000 });
    }
    if (r.state !== 'ready') {
      S.pkg = null; S.seq++;
      show('v-empty'); loadRecent();
      return;
    }
    var same = S.pkg && S.pkg.path === r.path && S.pkg.kind === r.kind && !fresh;
    if (S.pkg && S.pkg.path === r.path && S.pkg.kind === r.kind && S.pkg.mtime === r.mtime && !fresh) return;
    var changed = !S.pkg || S.pkg.path !== r.path;
    S.pkg = r; S.seq++;
    if (changed && !same) {
      S.sel = {}; S.cur = null; S.f = '*'; S.q = ''; S.mach = '';
      S.err.cur = 0; S.err.q = ''; S.run.f = '*'; S.run.q = ''; S.ch = { f: '*', data: null, loading: false, error: '' };
      $('#q').value = ''; $('#errQ').value = ''; $('#runQ').value = '';
      if (fresh) tbToast('已開啟 ' + r.name, { kind: 'ok', ttl: 2500 });
    }
    if (r.kind === 'results') { renderResultsShell(); show('v-results'); }
    else if (r.kind === 'project') { renderProject(); show('v-project'); }
    else { renderWtl(); show('v-wtl'); }
    loadRecent();
  }
  function closeFile() {
    if (S.exporting) { tbToast('匯出進行中，完成後再關閉', { kind: 'warn' }); return; }
    post('/api/close', {}).then(function (res) {
      if (!res.ok) { tbToast(errMsg(res, '無法關閉檔案'), { kind: 'danger' }); return; }
      S.pkg = null; S.seq++; show('v-empty'); loadRecent();
    });
  }

  /* 選檔（/api/browse）*/
  function fetchDir(dirsOnly) {
    return function (path) {
      return getJson('/api/browse?path=' + encodeURIComponent(path || '') + (dirsOnly ? '&dirs=1' : '')).then(function (res) {
        if (!res.ok) return { error: errMsg(res, '無法讀取這個資料夾') };
        return res.result || {};
      }, function () { return { error: '連不上本機服務' }; });
    };
  }
  function startDir(p) { p = String(p || '').trim().replace(/^"|"$/g, ''); return /\.[^\\/]+$/.test(p) ? p.replace(/[\\/][^\\/]*$/, '') : p; }
  function pickFile() {
    var start = startDir($('#pathIn').value || (S.pkg && !S.pkg.upload ? S.pkg.path : ''));
    TbDirPicker.open({ title: '開啟 HLK 檔案', mode: 'file', extensions: OPEN_EXTS, start: start, fetchDir: fetchDir(false) })
      .then(function (p) { if (p) { $('#pathIn').value = p; openPath(p); } });
  }

  /* 拖放上傳（/api/upload）*/
  var drop = null;
  function uploadFile(f) {
    if (OPEN_EXTS.indexOf(extOf(f.name)) < 0) { tbToast('只能開 .hlkx／.hlk／.hlkp／.wtl 檔案（拖進來的是 ' + f.name + '）', { kind: 'warn' }); return; }
    if (!(f.size > 0) || f.size > UPLOAD_MAX) { tbToast('檔案大小不對（要大於 0、小於 4 GB）：' + f.name, { kind: 'warn' }); return; }
    if (S.loading || S.uploading || S.exporting) { tbToast('目前正在處理其他工作，請稍候', { kind: 'warn' }); return; }
    S.uploading = true; drop.setBusy(true);
    var t = tbToast('正在讀入 ' + f.name + '（0 / ' + size(f.size) + '）', { kind: 'load', ttl: 0, closable: false });
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-Toolbox-Request', '1');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(f.name));
    xhr.upload.onprogress = function (ev) {
      if (ev.lengthComputable) t.update('正在讀入 ' + f.name + '（' + size(ev.loaded) + ' / ' + size(ev.total) + '）');
    };
    function done() { S.uploading = false; drop.setBusy(S.loading); t.close(); }
    xhr.onload = function () {
      done();
      var res = {}; try { res = JSON.parse(xhr.responseText); } catch (e) { /* 非 JSON */ }
      if (xhr.status === 200 && res.ok && res.result) openPath(res.result.path);
      else tbToast('讀入失敗：' + errMsg(res, 'HTTP ' + xhr.status), { kind: 'danger' });
    };
    xhr.onerror = function () { done(); tbToast('讀入失敗：連線中斷', { kind: 'danger' }); };
    xhr.send(f);
  }

  /* 最近開過 */
  var recent = [];
  function loadRecent() {
    return getJson('/api/recent').then(function (res) {
      recent = (res.result && res.result.items) || [];
      renderRecent();
    }, function () { /* 服務斷線時保留舊清單 */ });
  }
  function kindBadge(ext) { return '<span class="tb-badge tb-badge--accent hv-kindbadge">' + esc(ext || '?') + '</span>'; }
  function renderRecent() {
    $('#recentCard').hidden = !recent.length;
    $('#recentList').innerHTML = recent.map(function (r, k) {
      var sub = [r.dir, r.exists ? size(r.size) : '', dateOf(r.opened)].filter(Boolean).join(' · ');
      return '<div class="tb-list__item' + (r.exists ? '' : ' is-missing') + '" data-k="' + k + '"' + (r.exists ? ' tabindex="0" role="button"' : '') + ' title="' + esc(r.path) + '">' + kindBadge(r.ext) +
        '<div class="tb-list__main"><div class="tb-list__title tb-mono">' + esc(r.name) + '</div><div class="tb-list__sub">' + esc(sub) + '</div></div>' +
        '<div class="tb-list__actions"><button type="button" class="tb-btn tb-btn--ghost tb-btn--icon tb-btn--sm" data-rm="' + k + '" title="從清單移除" aria-label="從清單移除">' + ic('x', 14) + '</button></div></div>';
    }).join('');
    menu.setItems(menuItems());
  }
  function removeRecent(path) { post('/api/recent', { action: 'remove', path: path }).then(function (res) { if (res.ok) { recent = res.result.items; renderRecent(); } }); }

  /* 頁首選單 */
  function menuItems() {
    var items = [];
    var others = recent.filter(function (r) { return r.exists && !(S.pkg && S.pkg.path === r.path); }).slice(0, 5);
    if (others.length) {
      items.push({ group: '最近開過' });
      others.forEach(function (r) { items.push({ label: r.name, icon: r.ext === '.hlkp' ? 'package' : (r.ext === '.wtl' ? 'file-code' : 'file-text'), onClick: function () { openPath(r.path); } }); });
      items.push('-');
    }
    items.push({ label: '開啟其他檔案…', icon: 'folder-open', onClick: pickFile });
    items.push({ label: '重新讀取目前檔案', icon: 'refresh-cw', disabled: !S.pkg || S.pkg.upload, onClick: function () { if (S.pkg) openPath(S.pkg.path); } });
    items.push({ label: '關閉檔案', icon: 'x', disabled: !S.pkg, onClick: closeFile });
    items.push('-');
    items.push({ label: '清除暫存（解壓縮快取、拖進來的副本）', icon: 'trash-2', onClick: clearCache });
    return items;
  }
  function clearCache() {
    post('/api/cache/clear', {}).then(function (res) {
      if (!res.ok) { tbToast(errMsg(res, '清除失敗'), { kind: 'danger' }); return; }
      var r = res.result || {};
      tbToast(r.freed ? '已清除暫存，釋放 ' + size(r.freed) + (S.pkg ? '（目前開著的檔案保留）' : '') : '沒有可以清除的暫存' + (S.pkg ? '（目前開著的檔案保留）' : ''), { kind: 'ok' });
    });
  }
  var menu = tbMenu('#fileMenu', [], { align: 'end' });

  /* ================================================================ .hlkx 結果檔 */
  $('#stChips').innerHTML = [['*', '全部'], ['fail', 'FAIL'], ['pass', 'PASS'], ['notrun', '未執行']].map(function (c) {
    return '<button type="button" class="tb-chip" data-value="' + c[0] + '" aria-pressed="' + (c[0] === '*') + '">' + c[1] + '<span class="tb-chip__n">0</span></button>';
  }).join('');
  var stChips = tbChips('#stChips', { mode: 'single', onChange: function (v) { S.f = v[0] || '*'; syncMetric(); renderRes(); } });
  function tests() { return (S.pkg && S.pkg.tests) || []; }
  function renderResultsShell() {
    var p = S.pkg, s = p.summary || {}, ts = tests();
    $('#rTitle').textContent = p.project || p.name;
    var starts = ts.map(function (t) { return t.start; }).filter(Boolean).sort();
    $('#rSub').textContent = [p.upload ? p.name + '（拖進來的副本）' : p.path, p.size ? size(p.size) : '', starts.length ? '執行於 ' + starts[0].slice(0, 10) : ''].filter(Boolean).join(' · ');
    $('#rSub').title = p.path;
    var nTe = ts.filter(function (t) { return t.te != null; }).length;
    var rate = s.run ? Math.round(100 * s.pass / s.run) + '%' : '—';
    $('#metrics').innerHTML =
      '<button type="button" class="tb-metric" data-f="*"><span class="tb-metric__label">測試項</span><span class="tb-metric__value">' + s.total + '</span><span class="tb-metric__sub">已執行 ' + s.run + '</span></button>' +
      '<button type="button" class="tb-metric tb-metric--ok" data-f="pass"><span class="tb-metric__label">PASS</span><span class="tb-metric__value">' + s.pass + '</span><span class="tb-metric__sub">通過率 ' + rate + '</span></button>' +
      '<button type="button" class="tb-metric' + (s.fail ? ' tb-metric--danger' : '') + '" data-f="fail"><span class="tb-metric__label">FAIL</span><span class="tb-metric__value">' + s.fail + '</span><span class="tb-metric__sub">' + (s.fail ? '點一下只看 FAIL' : '沒有失敗') + '</span></button>' +
      '<button type="button" class="tb-metric" data-f="notrun"><span class="tb-metric__label">未執行</span><span class="tb-metric__value">' + s.notrun + '</span><span class="tb-metric__sub">沒有 Log</span></button>' +
      '<div class="tb-metric"><span class="tb-metric__label">Log</span><span class="tb-metric__value">' + s.nlogs + '</span><span class="tb-metric__sub">Te.wtl ' + nTe + ' 份</span></div>';
    var cn = { '*': s.total, fail: s.fail, pass: s.pass, notrun: s.notrun };
    $$('#stChips .tb-chip').forEach(function (c) { c.querySelector('.tb-chip__n').textContent = cn[c.dataset.value]; });
    stChips.set(S.f === '*' ? [] : [S.f]);
    var ms = {};
    ts.forEach(function (t) { if (t.machine) ms[t.machine] = 1; });
    $('#machSel').innerHTML = '<option value="">所有機器</option>' + Object.keys(ms).sort().map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('');
    $('#machSel').value = S.mach; $('#machSel').hidden = Object.keys(ms).length < 2;
    $('#exportBtn').disabled = !s.nlogs;
    if (S.cur == null || !ts[S.cur]) {
      var firstFail = ts.filter(function (t) { return stOf(t) === 2; })[0];
      S.cur = firstFail ? firstFail.i : (ts.length ? ts[0].i : null);
    }
    syncMetric(); renderRes(); renderDetail();
  }
  function syncMetric() { $$('#metrics button.tb-metric').forEach(function (b) { b.classList.toggle('is-on', S.f !== '*' && b.dataset.f === S.f); }); }
  $('#metrics').addEventListener('click', function (e) {
    var b = e.target.closest('button.tb-metric'); if (!b) return;
    S.f = (S.f === b.dataset.f) ? '*' : b.dataset.f;
    stChips.set(S.f === '*' ? [] : [S.f]);
    syncMetric(); renderRes();
  });
  $('#q').addEventListener('input', function () { S.q = this.value.trim().toLowerCase(); renderRes(); });
  $('#machSel').addEventListener('change', function () { S.mach = this.value; renderRes(); });
  function rows() {
    var out = tests().filter(function (t) {
      var st = stOf(t);
      if (S.f === 'fail' && st !== 2) return false;
      if (S.f === 'pass' && st !== 1) return false;
      if (S.f === 'notrun' && st !== 0) return false;
      if (S.mach && t.machine !== S.mach) return false;
      if (S.q && (t.name + ' ' + (t.features || []).join(' ') + ' ' + t.machine).toLowerCase().indexOf(S.q) < 0) return false;
      return true;
    });
    var k = S.sort.key, d = S.sort.dir, ORDER = { 2: 0, 1: 1, 0: 2 };
    out.sort(function (a, b) {
      var x, y;
      if (k === 'st') { x = ORDER[stOf(a)]; y = ORDER[stOf(b)]; }
      else if (k === 'm') { x = (a.machine || '\uffff').toLowerCase(); y = (b.machine || '\uffff').toLowerCase(); }
      else if (k === 'd') { x = testDur(a); y = testDur(b); x = isNaN(x) ? -1 : x; y = isNaN(y) ? -1 : y; }
      else { x = (a.name || '').toLowerCase(); y = (b.name || '').toLowerCase(); }
      if (x < y) return -d; if (x > y) return d;
      return (a.name || '').toLowerCase() < (b.name || '').toLowerCase() ? -1 : 1;
    });
    return out;
  }
  function syncSortHead(table, sort) {
    $$(table + ' th[data-sort]').forEach(function (th) {
      var on = th.dataset.sort === sort.key;
      th.classList.toggle('is-sorted', on);
      th.setAttribute('aria-sort', on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
      var old = th.querySelector('.hv-sorti'); if (old) old.remove();
      if (on) th.insertAdjacentHTML('beforeend', '<span class="hv-sorti"> ' + ic(sort.dir > 0 ? 'arrow-up' : 'arrow-down', 12) + '</span>');
    });
  }
  function renderRes() {
    var rs = rows(), all = tests();
    $('#resBody').innerHTML = rs.map(function (t) {
      var st = stOf(t), d = testDur(t);
      return '<tr data-i="' + t.i + '" class="' + (t.i === S.cur ? 'is-cur' : '') + (st ? '' : ' is-notrun') + '">' +
        '<td class="hv-ck">' + (t.run && t.logs.length ? '<input type="checkbox" data-ck="' + t.i + '"' + (S.sel[t.i] ? ' checked' : '') + ' aria-label="選取 ' + esc(t.name) + '">' : '') + '</td>' +
        '<td>' + badge(st) + '</td>' +
        '<td class="hv-name" title="' + esc(t.name) + '">' + esc(t.name) + '</td><td class="hv-feat" title="' + esc((t.features || []).join('\n')) + '">' + esc((t.features || []).join(', ') || '—') + '</td>' +
        '<td class="tb-mono tb-small">' + esc(t.machine || '—') + '</td><td class="hv-num tb-small">' + durSec(d) + '</td><td class="hv-num">' + (t.logs.length || '—') + '</td></tr>';
    }).join('') || '<tr class="is-static"><td colspan="7" class="hv-empty-cell"><div class="tb-empty">' + emptyReason() + '</div></td></tr>';
    $('#cnt').textContent = rs.length + ' 項' + (rs.length !== all.length ? '（共 ' + all.length + '）' : '');
    syncSortHead('#resTable', S.sort);
    syncSel(rs);
  }
  function emptyReason() {
    if (!tests().length) return '這個檔案裡沒有測試項';
    var parts = [];
    if (S.f !== '*') parts.push({ fail: 'FAIL', pass: 'PASS', notrun: '未執行' }[S.f]);
    if (S.mach) parts.push('機器 ' + S.mach);
    if (S.q) parts.push('「' + S.q + '」');
    return '沒有符合 ' + parts.join('＋') + ' 的測試項';
  }
  function selectable(t) { return t.run && t.logs.length; }
  function syncSel(rs) {
    rs = rs || rows();
    var ok = rs.filter(selectable);
    var ck = $('#ckAll');
    ck.disabled = !ok.length;
    ck.checked = ok.length > 0 && ok.every(function (t) { return S.sel[t.i]; });
    ck.indeterminate = !ck.checked && ok.some(function (t) { return S.sel[t.i]; });
    var n = Object.keys(S.sel).length;
    $('#selN').textContent = n; $('#selBar').hidden = !n;
  }
  $('#resBody').addEventListener('click', function (e) {
    var ck = e.target.closest('[data-ck]');
    if (ck) { if (ck.checked) S.sel[ck.dataset.ck] = 1; else delete S.sel[ck.dataset.ck]; syncSel(); return; }
    var tr = e.target.closest('tr[data-i]'); if (!tr) return;
    S.cur = +tr.dataset.i;
    $$('#resBody tr.is-cur').forEach(function (x) { x.classList.remove('is-cur'); });
    tr.classList.add('is-cur');
    renderDetail();
  });
  $('#resBody').addEventListener('dblclick', function (e) {
    var tr = e.target.closest('tr[data-i]'); if (!tr || e.target.closest('[data-ck]')) return;
    var t = tests()[+tr.dataset.i]; if (t) previewTest(t, t.te);
  });
  $('#ckAll').addEventListener('change', function () {
    var on = this.checked;
    rows().forEach(function (t) { if (!selectable(t)) return; if (on) S.sel[t.i] = 1; else delete S.sel[t.i]; });
    renderRes();
  });
  $('#selFail').addEventListener('click', function () { S.sel = {}; tests().forEach(function (t) { if (stOf(t) === 2 && selectable(t)) S.sel[t.i] = 1; }); renderRes(); });
  $('#selNone').addEventListener('click', function () { S.sel = {}; renderRes(); });
  $('#resTable thead').addEventListener('click', function (e) {
    var th = e.target.closest('th[data-sort]'); if (!th) return;
    var k = th.dataset.sort;
    S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === 'd' ? -1 : 1) };
    renderRes();
  });

  /* 細節 */
  function logIcon(g, te) { return g.l === te ? 'file-code' : (g.pv ? 'file-text' : 'file'); }
  function renderDetail() {
    var t = tests()[S.cur];
    $('#detail').hidden = !t;
    if (!t) return;
    var st = stOf(t), l = LBL[st];
    $('#dSt').className = 'tb-badge' + (l[1] ? ' tb-badge--' + l[1] : ''); $('#dSt').textContent = l[0];
    $('#dName').textContent = t.name;
    $('#dKv').innerHTML = '<dt>機器</dt><dd class="tb-mono">' + esc(t.machine || '—') + '</dd><dt>開始</dt><dd class="tb-mono">' + esc(t.start || '—') + '</dd>' +
      '<dt>耗時</dt><dd>' + durSec(testDur(t)) + '</dd><dt>功能</dt><dd>' + (esc((t.features || []).join('、')) || '—') + '</dd>';
    $('#dFail').hidden = st !== 2;
    $('#dNotRun').hidden = t.run;
    $('#dPreview').hidden = t.te == null;
    $('#dLogN').textContent = t.logs.length;
    $('#dLogs').innerHTML = t.logs.map(function (g, k) {
      return '<li class="tb-file' + (g.l === t.te ? ' is-te' : '') + '" data-k="' + k + '"' + (g.pv ? ' title="點一下預覽"' : '') + '><span class="tb-file__icon">' + ic(logIcon(g, t.te), 15) + '</span>' +
        '<span class="tb-file__path" title="' + esc(g.name) + '">' + esc(g.name) + (g.task ? ' <span class="tb-file__src">' + esc(g.task) + '</span>' : '') + '</span>' +
        '<span class="tb-file__size">' + size(g.size) + '</span><span class="hv-file__acts">' +
        (g.pv ? '<button type="button" class="tb-btn tb-btn--ghost tb-btn--icon tb-btn--sm" data-pv="' + k + '" title="預覽" aria-label="預覽 ' + esc(g.name) + '">' + ic('eye', 14) + '</button>' +
                '<button type="button" class="tb-btn tb-btn--ghost tb-btn--icon tb-btn--sm" data-dl="' + k + '" title="下載轉換後的 .htm" aria-label="下載 ' + esc(g.name) + '">' + ic('download', 14) + '</button>'
              : '<button type="button" class="tb-btn tb-btn--ghost tb-btn--icon tb-btn--sm" data-raw="' + k + '" title="無法預覽，下載原始檔" aria-label="下載 ' + esc(g.name) + '">' + ic('download', 14) + '</button>') +
        '</span></li>';
    }).join('') || '<li class="tb-empty">沒有 Log</li>';
  }
  function logUrl(t, g, dl) { return '/api/log?i=' + t.i + '&l=' + g.l + (dl ? '&dl=' + dl : ''); }
  $('#dLogs').addEventListener('click', function (e) {
    var t = tests()[S.cur]; if (!t) return;
    var b = e.target.closest('button');
    if (b && b.dataset.dl != null) { download(logUrl(t, t.logs[+b.dataset.dl], '1')); return; }
    if (b && b.dataset.raw != null) { download(logUrl(t, t.logs[+b.dataset.raw], 'raw')); return; }
    var it = (b && b.dataset.pv != null) ? b : e.target.closest('.tb-file');
    if (!it) return;
    var g = t.logs[+(it.dataset.pv != null ? it.dataset.pv : it.dataset.k)];
    if (g && g.pv) previewTest(t, g.l);
  });
  $('#dPreview').addEventListener('click', function () { var t = tests()[S.cur]; if (t) previewTest(t, t.te); });
  tbSplit('#resSplit', { key: 'hlk.res', min: 280 });

  /* ---------------------------------------------------------------- 預覽 */
  var pv = tbDialog('#pvDlg'), PV = null;   // {title, badge, list:[{sub, src, dl, raw}], k}
  function previewTest(t, lid) {
    var list = t.logs.filter(function (g) { return g.pv; });
    if (!list.length) { tbToast('這個測試項沒有可以預覽的 Log', { kind: 'info' }); return; }
    var k = Math.max(0, list.map(function (g) { return g.l; }).indexOf(lid));
    var st = stOf(t), l = LBL[st];
    openPreview({
      title: t.name, badge: l[0], badgeKind: l[1], k: k,
      list: list.map(function (g) {
        return { sub: g.name + (g.task ? ' · ' + g.task : '') + ' · ' + size(g.size), src: logUrl(t, g), dl: logUrl(t, g, '1'), raw: null };
      })
    });
  }
  function openPreview(ctx) { PV = ctx; renderPreview(); if (!pv.isOpen()) pv.open(); }
  function renderPreview() {
    var it = PV.list[PV.k];
    $('#pvBadge').className = 'tb-badge' + (PV.badgeKind ? ' tb-badge--' + PV.badgeKind : ''); $('#pvBadge').textContent = PV.badge || '';
    $('#pvTitle').textContent = PV.title; $('#pvSub').textContent = it.sub;
    $('#pvFrame').src = it.src;
    var n = PV.list.length;
    $('#pvPos').textContent = n > 1 ? n + ' 份中的第 ' + (PV.k + 1) + ' 份' : '';
    $('#pvPrev').hidden = $('#pvNext').hidden = n < 2;
    $('#pvPrev').disabled = PV.k === 0; $('#pvNext').disabled = PV.k >= n - 1;
    $('#pvRaw').hidden = !it.raw;
  }
  $('#pvPrev').addEventListener('click', function () { if (PV && PV.k > 0) { PV.k--; renderPreview(); } });
  $('#pvNext').addEventListener('click', function () { if (PV && PV.k < PV.list.length - 1) { PV.k++; renderPreview(); } });
  $('#pvTab').addEventListener('click', function () { if (PV) openTab(PV.list[PV.k].src); });
  $('#pvDl').addEventListener('click', function () { if (PV) download(PV.list[PV.k].dl); });
  $('#pvRaw').addEventListener('click', function () { if (PV && PV.list[PV.k].raw) download(PV.list[PV.k].raw); });
  $('#pvDlg').addEventListener('keydown', function (e) {
    if (e.target.closest('input,select,textarea')) return;
    if (e.key === 'ArrowLeft') $('#pvPrev').click();
    if (e.key === 'ArrowRight') $('#pvNext').click();
  });
  $('#pvDlg').addEventListener('close', function () { $('#pvFrame').src = 'about:blank'; });

  /* ---------------------------------------------------------------- 匯出 Log */
  var ex = tbDialog('#exDlg'), EX = { scope: 'list', what: 'te' };
  $('#exTypes').innerHTML = [['wtl', '.wtl', 1], ['text', '文字（.log／.txt…）', 1], ['xml', '.xml／.html', 1], ['bin', '其他（原樣複製）', 0]].map(function (d) {
    return '<button type="button" class="tb-chip" data-value="' + d[0] + '" aria-pressed="' + (d[2] ? 'true' : 'false') + '">' + d[1] + '<span class="tb-chip__n">0</span></button>';
  }).join('');
  var exTypes = tbChips('#exTypes', { mode: 'multi', onChange: function () { upSum(); } });
  function typeOf(g) {
    if (/\.wtl$/i.test(g.name)) return 'wtl';
    if (/\.(xml|html?)$/i.test(g.name)) return 'xml';
    return g.pv ? 'text' : 'bin';
  }
  function scopeTests(sc) {
    var src = sc === 'sel' ? tests().filter(function (t) { return S.sel[t.i]; })
      : sc === 'fail' ? tests().filter(function (t) { return stOf(t) === 2; }) : rows();
    return src.filter(selectable);
  }
  function exItems() {
    var ts = scopeTests(EX.scope), out = [], bytes = 0;
    var types = exTypes.values().filter(function (v) { var c = $('#exTypes [data-value="' + v + '"]'); return c && !c.hidden; });
    ts.forEach(function (t) {
      if (EX.what === 'te') {
        if (t.te == null) return;
        var g = t.logs.filter(function (x) { return x.l === t.te; })[0];
        out.push({ i: t.i, l: t.te }); bytes += g ? g.size : 0;
      } else {
        t.logs.forEach(function (g) { if (types.indexOf(typeOf(g)) >= 0) { out.push({ i: t.i, l: g.l }); bytes += g.size; } });
      }
    });
    return { items: out, bytes: bytes, tests: ts.length };
  }
  function openExport(scope) {
    if (S.exporting) { tbToast('匯出進行中', { kind: 'info' }); return; }
    var nSel = scopeTests('sel').length, nList = scopeTests('list').length, nFail = scopeTests('fail').length;
    $('#exNSel').textContent = nSel; $('#exNList').textContent = nList; $('#exNFail').textContent = nFail;
    $('#exScope [data-v=sel]').disabled = !nSel; $('#exScope [data-v=fail]').disabled = !nFail;
    EX.scope = scope === 'sel' && nSel ? 'sel' : 'list';
    var counts = { wtl: 0, text: 0, xml: 0, bin: 0 };
    tests().forEach(function (t) { if (t.run) t.logs.forEach(function (g) { counts[typeOf(g)]++; }); });
    $$('#exTypes .tb-chip').forEach(function (c) { var n = counts[c.dataset.value]; c.hidden = !n; c.querySelector('.tb-chip__n').textContent = n; });
    syncEx();
    getJson('/api/export').then(function (res) {
      var r = res.result || {};
      var saved = ''; try { saved = localStorage.getItem('hlk.exportDir') || ''; } catch (e) { /* 無痕 */ }
      if (!$('#exDir').value) $('#exDir').value = saved || r.defaultOutdir || '';
      $('#exFolder').textContent = r.folderHint || '';
    });
    ex.open();
  }
  function syncEx() {
    $$('#exScope .tb-seg__btn').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.v === EX.scope ? 'true' : 'false'); });
    $$('input[name=exWhat]').forEach(function (r) { r.checked = r.value === EX.what; });
    $('#exTypes').hidden = EX.what !== 'all';
    upSum();
  }
  function upSum() {
    var x = exItems();
    var box = $('#exSum');
    box.classList.toggle('is-empty', !x.items.length);
    box.innerHTML = ic(x.items.length ? 'file-text' : 'triangle-alert', 16) + (x.items.length
      ? '會匯出 <b>' + x.items.length + '</b> 份（' + x.tests + ' 個測試項），約 <b>' + size(x.bytes) + '</b>（原始大小）'
      : (EX.what === 'te' ? '這個範圍沒有 Te.wtl 可以匯出' : '這個範圍沒有符合類型的 Log'));
    $('#exGo').disabled = !x.items.length || x.items.length > 2000;
    if (x.items.length > 2000) box.innerHTML = ic('triangle-alert', 16) + '一次最多匯出 2000 份（這次 ' + x.items.length + ' 份），請縮小範圍';
  }
  $('#exScope').addEventListener('click', function (e) { var b = e.target.closest('.tb-seg__btn'); if (!b || b.disabled) return; EX.scope = b.dataset.v; syncEx(); });
  $$('input[name=exWhat]').forEach(function (r) { r.addEventListener('change', function () { EX.what = this.value; syncEx(); }); });
  $('#exPick').addEventListener('click', function () {
    TbDirPicker.open({ title: '選擇輸出位置', mode: 'dir', start: $('#exDir').value.trim(), fetchDir: fetchDir(true) })
      .then(function (p) { if (p) $('#exDir').value = p; });
  });
  $('#exportBtn').addEventListener('click', function () { openExport(Object.keys(S.sel).length ? 'sel' : 'list'); });
  $('#selExport').addEventListener('click', function () { openExport('sel'); });
  $('#exGo').addEventListener('click', function () {
    var x = exItems(); if (!x.items.length) return;
    var dir = $('#exDir').value.trim().replace(/^"|"$/g, '');
    $('#exGo').disabled = true;
    post('/api/export', { mode: EX.what, items: x.items, outdir: dir || undefined }).then(function (res) {
      $('#exGo').disabled = false;
      if (!res.ok) { tbToast('無法匯出：' + errMsg(res), { kind: 'danger' }); return; }
      try { if (dir) localStorage.setItem('hlk.exportDir', dir); } catch (e) { /* 無痕 */ }
      ex.close();
      trackExport(x.items.length);
    }, function () { $('#exGo').disabled = false; tbToast('連不上本機服務', { kind: 'danger' }); });
  });
  function trackExport(n) {
    S.exporting = true;
    var cancelled = false;
    var t = tbToast('匯出中 0 / ' + n + '：準備中…', { kind: 'load', ttl: 0, closable: false,
      action: { label: '取消', onClick: function () { cancelled = true; post('/api/export/cancel', {}); } } });
    var seq = S.seq;
    (function poll() {
      getJson('/api/export').then(function (res) {
        var r = res.result || {};
        if (r.state === 'running') {
          if (!cancelled) t.update('匯出中 ' + (r.i || 0) + ' / ' + (r.n || n) + '：' + (r.current || '…'));
          else t.update('正在停止匯出…', { action: null });
          setTimeout(poll, 400); return;
        }
        S.exporting = false; t.close();
        if (seq !== S.seq) return;
        var x = r.result || {};
        var open = { label: '開啟索引', onClick: function () { openTab(x.indexUrl || '/export/index.html'); } };
        if (r.state === 'error') tbToast('匯出失敗：' + (r.error || '不明原因'), { kind: 'danger', ttl: 12000 });
        else if (r.state === 'cancelled') tbToast('已取消，完成的 ' + x.count + ' 份留在 ' + x.folder, { kind: 'warn', ttl: 10000, action: x.count ? open : null });
        else if (x.failed) tbToast('匯出 ' + x.count + ' 份到 ' + x.folder + '，' + x.failed + ' 份失敗（索引頁有列出）', { kind: 'warn', ttl: 12000, action: open });
        else tbToast('已匯出 ' + x.count + ' 份到 ' + x.folder, { kind: 'ok', ttl: 10000, action: open });
      }, function () { setTimeout(poll, 1500); });
    })();
  }

  /* 匯出 Excel */
  $('#xlsxBtn').addEventListener('click', function () {
    var rs = rows();
    if (!rs.length) { tbToast('目前清單沒有測試項', { kind: 'warn' }); return; }
    var b = this; b.disabled = true;
    post('/api/export-xlsx', { tests: rs.map(function (t) { return t.i; }) }).then(function (res) {
      b.disabled = false;
      if (!res.ok) { tbToast('無法匯出 Excel：' + errMsg(res), { kind: 'danger' }); return; }
      var r = res.result;
      tbToast('已產生 ' + r.file + '（' + r.count + ' 列，依目前清單）', { kind: 'ok', ttl: 10000, action: { label: '下載', onClick: function () { download(r.url); } } });
    }, function () { b.disabled = false; tbToast('連不上本機服務', { kind: 'danger' }); });
  });

  /* ================================================================ .hlkp 專案檔 */
  var ptabs = tbTabs('#prjTabs', { key: 'hlk.ptab', onChange: function (id) { if (id === 'pv-chunks') loadChunks(); } });
  var runChips = tbChips('#runChips', { mode: 'single', onChange: function (v) { S.run.f = v[0] || '*'; renderRuns(); } });
  function isFail(r) { return r.status === 'Failed' || r.status === 'Fail'; }
  function renderProject() {
    var p = S.pkg, s = p.summary || {}, info = p.info || {}, pk = info.package || {};
    $('#pTitle').textContent = p.project || p.name;
    $('#pSub').textContent = [p.upload ? p.name + '（拖進來的副本）' : p.path, 'HLK Studio 專案檔', pk.kit ? 'Kit ' + pk.kit : ''].filter(Boolean).join(' · ');
    $('#pSub').title = p.path;
    $('#pMetrics').innerHTML =
      '<div class="tb-metric"><span class="tb-metric__label">執行次數</span><span class="tb-metric__value">' + s.total + '</span><span class="tb-metric__sub">' + (s.targets || 0) + ' 台 Target</span></div>' +
      '<div class="tb-metric tb-metric--ok"><span class="tb-metric__label">Passed</span><span class="tb-metric__value">' + s.pass + '</span>' + (s.other ? '<span class="tb-metric__sub">其他結果 ' + s.other + '</span>' : '') + '</div>' +
      '<div class="tb-metric' + (s.fail ? ' tb-metric--danger' : '') + '"><span class="tb-metric__label">Failed</span><span class="tb-metric__value">' + s.fail + '</span>' + (s.bugcheck ? '<span class="tb-metric__sub">' + s.bugcheck + ' 次藍屏</span>' : '') + '</div>' +
      '<div class="tb-metric' + (s.errors ? ' tb-metric--warn' : '') + '"><span class="tb-metric__label">錯誤</span><span class="tb-metric__value">' + s.errors + '</span></div>';
    $('#pTrunc').hidden = !s.truncated;
    $('#pTruncText').textContent = s.truncated ? '紀錄太多，清單只列最新的 ' + s.shownRuns + ' 筆執行紀錄和 ' + s.shownErrors + ' 筆錯誤；上面的統計數字是全部。' : '';
    $('#errTabN').textContent = s.errors; $('#errTabN').hidden = !s.errors;
    var runs = p.runs || [];
    $('#rcAll').textContent = runs.length;
    $('#rcF').textContent = runs.filter(isFail).length;
    $('#rcP').textContent = runs.filter(function (r) { return r.status === 'Passed'; }).length;
    runChips.set(S.run.f === '*' ? [] : [S.run.f]);
    renderRuns(); renderErrors();
    var cur = ptabs.current ? ptabs.current() : null;
    if (cur === 'pv-chunks') loadChunks();
  }
  function renderRuns() {
    var q = S.run.q, f = S.run.f, srt = S.run.sort;
    var rs = ((S.pkg && S.pkg.runs) || []).filter(function (r) {
      if (f === 'f' && !isFail(r)) return false;
      if (f === 'p' && r.status !== 'Passed') return false;
      if (q && (r.job + ' ' + r.target + ' ' + r.bugcheck + ' ' + r.status).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    rs.sort(function (a, b) { var x = a[srt.key], y = b[srt.key]; if (x < y) return -srt.dir; if (x > y) return srt.dir; return 0; });
    var all = ((S.pkg && S.pkg.runs) || []).length;
    $('#runBody').innerHTML = rs.map(function (r) {
      var kind = isFail(r) ? 'danger' : (r.status === 'Passed' ? 'ok' : '');
      return '<tr class="is-static"><td class="tb-mono tb-small">' + esc(r.time || '—') + '</td><td><span class="tb-badge' + (kind ? ' tb-badge--' + kind : '') + '">' + esc(r.status || '—') + '</span></td>' +
        '<td>' + esc(r.job || '—') + '</td><td class="tb-mono tb-small">' + esc(r.target || '—') + '</td><td class="hv-num tb-small">' + durSec(r.duration) + '</td>' +
        '<td>' + (r.bugcheck ? '<span class="tb-badge tb-badge--danger tb-mono">' + esc(r.bugcheck) + '</span>' : '<span class="tb-muted">—</span>') + '</td></tr>';
    }).join('') || '<tr class="is-static"><td colspan="6" class="hv-empty-cell"><div class="tb-empty">' + (all ? '沒有符合條件的執行紀錄' : '這個專案檔沒有執行紀錄') + '</div></td></tr>';
    $('#runCnt').textContent = rs.length + ' 筆' + (rs.length !== all ? '（共 ' + all + '）' : '');
    syncSortHead('#pv-runs table', srt);
  }
  $('#runQ').addEventListener('input', function () { S.run.q = this.value.trim().toLowerCase(); renderRuns(); });
  $('#pv-runs thead').addEventListener('click', function (e) {
    var th = e.target.closest('th[data-sort]'); if (!th) return;
    var k = th.dataset.sort;
    S.run.sort = { key: k, dir: S.run.sort.key === k ? -S.run.sort.dir : (k === 'time' || k === 'duration' ? -1 : 1) };
    renderRuns();
  });
  function errRows() {
    var q = S.err.q;
    return ((S.pkg && S.pkg.errors) || []).map(function (e, k) { e._k = k; return e; }).filter(function (e) {
      return !q || (e.message + ' ' + e.machine + ' ' + e.job + ' ' + e.source + ' ' + e.type).toLowerCase().indexOf(q) >= 0;
    });
  }
  function errKind(e) { return /error/i.test(e.type) ? 'danger' : 'warn'; }
  function renderErrors() {
    var rs = errRows(), all = ((S.pkg && S.pkg.errors) || []).length;
    if (rs.length && !rs.some(function (e) { return e._k === S.err.cur; })) S.err.cur = rs[0]._k;
    $('#errList').innerHTML = rs.map(function (e) {
      return '<div class="tb-list__item hv-err' + (e._k === S.err.cur ? ' is-cur' : '') + '" data-k="' + e._k + '" tabindex="0" role="button"><div class="tb-list__main"><div class="hv-err__meta"><span class="tb-badge tb-badge--' + errKind(e) + '">' + esc(e.type) + '</span>' +
        (e.source ? '<span class="tb-badge">' + esc(e.source) + '</span>' : '') + '<span class="tb-mono">' + esc(e.time) + '</span>' + (e.machine ? '<span class="tb-mono">' + esc(e.machine) + '</span>' : '') + '</div>' +
        '<div class="tb-list__title">' + esc(e.job || '（沒有對應的測試）') + '</div><div class="tb-list__sub">' + esc(String(e.message || '').split(/\r?\n/)[0]) + '</div></div></div>';
    }).join('') || '<div class="tb-empty">' + (all ? '沒有符合「' + esc(S.err.q) + '」的錯誤' : '這個專案檔沒有錯誤紀錄') + '</div>';
    $('#errCnt').textContent = rs.length + ' 筆' + (rs.length !== all ? '（共 ' + all + '）' : '');
    showErr();
  }
  function showErr() {
    var e = ((S.pkg && S.pkg.errors) || [])[S.err.cur];
    var vis = e && errRows().some(function (x) { return x._k === S.err.cur; });
    $('#errDetail').hidden = !vis;
    if (!vis) return;
    $('#errType').className = 'tb-badge tb-badge--' + errKind(e); $('#errType').textContent = e.type;
    $('#errTime').textContent = e.time;
    $('#errKv').innerHTML = '<dt>來源</dt><dd>' + esc(e.source || '—') + '</dd><dt>機器</dt><dd class="tb-mono">' + esc(e.machine || '—') + '</dd><dt>工作</dt><dd>' + esc(e.job || '—') + '</dd>';
    $('#errMsg').textContent = e.message || '';
    $$('.hv-err').forEach(function (x) { x.classList.toggle('is-cur', +x.dataset.k === S.err.cur); });
  }
  $('#errQ').addEventListener('input', function () { S.err.q = this.value.trim().toLowerCase(); renderErrors(); });
  $('#errList').addEventListener('click', function (e) { var it = e.target.closest('.hv-err'); if (it) { S.err.cur = +it.dataset.k; showErr(); } });
  $('#errList').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { var it = e.target.closest('.hv-err'); if (it) { e.preventDefault(); S.err.cur = +it.dataset.k; showErr(); } } });
  $('#errCopy').addEventListener('click', function () { TbKit.copy($('#errMsg').textContent, '已複製錯誤訊息'); });
  tbSplit('#errSplit', { key: 'hlk.err', min: 300 });

  /* Log 串流（lazy）*/
  var CH_LABEL = { wtl: ['測試 Log', 'accent'], comm: ['通訊訊息', 'warn'], other: ['其他', ''] };
  $('#chChips').innerHTML = '<button type="button" class="tb-chip" data-value="*" aria-pressed="true">全部<span class="tb-chip__n">0</span></button>' +
    ['wtl', 'comm', 'other'].map(function (k) { return '<button type="button" class="tb-chip" data-value="' + k + '" hidden>' + CH_LABEL[k][0] + '<span class="tb-chip__n">0</span></button>'; }).join('');
  var chChips = tbChips('#chChips', { mode: 'single', onChange: function (v) { S.ch.f = v[0] || '*'; renderChunks(); } });
  function loadChunks() {
    if (!S.pkg || S.pkg.kind !== 'project' || S.ch.loading || S.ch.data) { renderChunks(); return; }
    S.ch.loading = true; S.ch.error = ''; renderChunks();
    var seq = S.seq;
    getJson('/api/chunks').then(function (res) {
      if (seq !== S.seq) return;
      S.ch.loading = false;
      if (!res.ok) { S.ch.error = errMsg(res, '無法讀取 Log 串流'); renderChunks(); return; }
      S.ch.data = res.result.chunks || [];
      var c = { '*': S.ch.data.length, wtl: 0, comm: 0, other: 0 };
      S.ch.data.forEach(function (x) { c[x.kind in c ? x.kind : 'other']++; });
      $$('#chChips .tb-chip').forEach(function (b) { b.querySelector('.tb-chip__n').textContent = c[b.dataset.value]; b.hidden = b.dataset.value !== '*' && !c[b.dataset.value]; });
      S.ch.f = '*'; chChips.set([]);
      renderChunks();
    }, function () { if (seq !== S.seq) return; S.ch.loading = false; S.ch.error = '連不上本機服務'; renderChunks(); });
  }
  function chRows() { return (S.ch.data || []).filter(function (c) { return S.ch.f === '*' || c.kind === S.ch.f; }); }
  function renderChunks() {
    var body = $('#chBody');
    if (S.ch.loading) { body.innerHTML = '<tr class="is-static"><td colspan="6" class="hv-empty-cell"><div class="tb-empty">正在讀取 Log 串流…（第一次要解壓縮）</div></td></tr>'; $('#chCnt').textContent = ''; return; }
    if (S.ch.error) { body.innerHTML = '<tr class="is-static"><td colspan="6" class="hv-empty-cell"><div class="tb-empty">' + esc(S.ch.error) + '　<button type="button" class="tb-btn tb-btn--sm" id="chRetry">重試</button></div></td></tr>'; $('#chCnt').textContent = ''; return; }
    var rs = chRows(), all = (S.ch.data || []).length;
    body.innerHTML = rs.map(function (c) {
      var l = CH_LABEL[c.kind] || CH_LABEL.other, src = [c.exe, c.machine].filter(Boolean).join(' @ ');
      return '<tr class="is-static" data-c="' + c.id + '"><td class="hv-num tb-mono tb-small">' + c.id + '</td><td><span class="tb-badge' + (l[1] ? ' tb-badge--' + l[1] : '') + '">' + l[0] + '</span></td>' +
        '<td class="tb-mono tb-small">' + esc(src || '—') + '</td><td class="tb-mono tb-small">' + esc(c.time || '—') + '</td><td class="hv-num tb-small">' + size(c.size) + '</td>' +
        '<td class="hv-acts"><button type="button" class="tb-btn tb-btn--ghost tb-btn--sm" data-pc="' + c.id + '">' + ic('eye', 14) + '預覽</button></td></tr>';
    }).join('') || '<tr class="is-static"><td colspan="6" class="hv-empty-cell"><div class="tb-empty">' + (all ? '沒有這個類型的 Log' : '這個專案檔沒有 Log 串流') + '</div></td></tr>';
    $('#chCnt').textContent = rs.length + ' 段' + (rs.length !== all ? '（共 ' + all + '）' : '');
  }
  $('#chBody').addEventListener('click', function (e) {
    if (e.target.closest('#chRetry')) { S.ch.error = ''; loadChunks(); return; }
    var b = e.target.closest('[data-pc]'); if (!b) return;
    var rs = chRows(), ids = rs.map(function (c) { return c.id; });
    openPreview({
      title: 'Log 串流', badge: '', badgeKind: '', k: Math.max(0, ids.indexOf(+b.dataset.pc)),
      list: rs.map(function (c) {
        var l = CH_LABEL[c.kind] || CH_LABEL.other;
        return { sub: '#' + c.id + ' · ' + l[0] + (c.machine ? ' · ' + c.machine : '') + ' · ' + size(c.size), src: '/api/pchunk?c=' + c.id, dl: '/api/pchunk?c=' + c.id + '&dl=1', raw: '/api/pchunk?c=' + c.id + '&dl=raw' };
      })
    });
  });

  /* ================================================================ 單一 .wtl */
  function renderWtl() {
    var p = S.pkg;
    $('#wTitle').textContent = p.name;
    $('#wSub').textContent = [p.upload ? '拖進來的副本' : p.path, size(p.size), '單一 Log，沒有測試項資訊'].filter(Boolean).join(' · ');
    $('#wtlFrame').src = '/api/wtl?v=' + S.seq;
  }
  $('#wTab').addEventListener('click', function () { openTab('/api/wtl'); });
  $('#wDl').addEventListener('click', function () { download('/api/wtl?dl=1'); });

  /* ================================================================ 開檔頁、頁首 */
  drop = tbDrop('#drop', { accept: [], page: true, pageText: '放開以開啟 HLK 檔案', isBusy: function () { return S.loading || S.uploading; },
    onFiles: function (f) { uploadFile(f[0]); } });
  var fileInput = $('#drop input[type=file]'); if (fileInput) fileInput.accept = OPEN_EXTS.join(',');
  $('#pathOpen').addEventListener('click', function () { openPath($('#pathIn').value); });
  $('#pathIn').addEventListener('keydown', function (e) { if (e.key === 'Enter') openPath(this.value); });
  $('#pathPick').addEventListener('click', pickFile);
  $('#openBtn').addEventListener('click', pickFile);
  $('#fileBtn').addEventListener('click', pickFile);
  $('#recentList').addEventListener('click', function (e) {
    var rm = e.target.closest('[data-rm]');
    if (rm) { removeRecent(recent[+rm.dataset.rm].path); return; }
    var it = e.target.closest('.tb-list__item'); if (!it || it.classList.contains('is-missing')) return;
    openPath(recent[+it.dataset.k].path);
  });
  $('#recentList').addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('tb-list__item')) { e.preventDefault(); e.target.click(); }
  });
  $('#recentClear').addEventListener('click', function () {
    post('/api/recent', { action: 'clear' }).then(function (res) { if (res.ok) { recent = []; renderRecent(); tbToast('已清除最近開過的清單', { kind: 'ok' }); } });
  });

  /* 深淺色 */
  function syncMode() { var dark = TbTheme.get().resolved === 'dark'; $('#modeBtn').innerHTML = ic(dark ? 'sun' : 'moon'); $('#modeBtn').title = dark ? '切換成淺色' : '切換成深色'; }
  $('#modeBtn').addEventListener('click', function () { TbTheme.set(TbTheme.get().resolved === 'dark' ? 'light' : 'dark'); syncMode(); });
  document.addEventListener('tb-theme-change', syncMode);
  syncMode();

  /* 服務狀態 */
  var svcOk = null;
  function pollServer() {
    getJson('/api/health').then(function (res) {
      var ok = !!(res && res.ok);
      $('#svcDot').className = 'tb-dot ' + (ok ? 'tb-dot--ok' : 'tb-dot--danger');
      $('#svcText').textContent = ok ? '服務正常' : '服務異常';
      $('#svc').title = ok ? '本機服務 127.0.0.1:' + res.port + '（v' + res.version + '）' : '';
      if (ok && res.version) $('#ver').textContent = res.version;
      if (ok && svcOk === false) refreshPkg(false);
      svcOk = ok;
    }, function () {
      $('#svcDot').className = 'tb-dot tb-dot--danger'; $('#svcText').textContent = '服務已停止';
      $('#svc').title = 'HLK Viewer 的本機服務沒有回應，請重新啟動';
      svcOk = false;
    });
  }
  pollServer(); setInterval(pollServer, 5000);

  /* 啟動 */
  show('v-empty');
  loadRecent();
  refreshPkg(false).catch(function () { /* pollServer 會顯示斷線 */ });
  TbIcons.render(document);
})();

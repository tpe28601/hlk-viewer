# -*- coding: utf-8 -*-
"""HLK Viewer 單元與 API 測試（只用標準函式庫）。

    py -3 -m unittest discover -s tests -v

測試樣本由 make_fixture.py 產生到暫存資料夾，不會動到 tests/ 底下的檔案；
解壓縮快取也改到暫存資料夾，不會碰到真的 %TEMP%\\HLK_Viewer_Cache。
"""

import io
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
import zipfile
from contextlib import redirect_stderr, redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

import hlk_core      # noqa: E402
import hlk_wtl       # noqa: E402
import hlk_cli       # noqa: E402
import make_fixture  # noqa: E402

TMP = None
FIX = {}
_OLD_TEMPDIR = None


def setUpModule():
    global TMP, _OLD_TEMPDIR
    TMP = tempfile.mkdtemp(prefix='hlkv-test-')
    _OLD_TEMPDIR = tempfile.tempdir
    tempfile.tempdir = os.path.join(TMP, 'temp')          # 快取改到這裡
    os.makedirs(tempfile.tempdir)
    fx = os.path.join(TMP, 'fx')
    os.makedirs(fx)
    with redirect_stdout(io.StringIO()):
        make_fixture.main([os.path.join(fx, 'sample.hlkx')])
    for ext in ('hlkx', 'hlkp', 'wtl'):
        FIX[ext] = os.path.join(fx, 'sample.' + ext)


def tearDownModule():
    tempfile.tempdir = _OLD_TEMPDIR
    shutil.rmtree(TMP, ignore_errors=True)


def bad_file(name='bad.hlkx', data=b'not a zip'):
    p = os.path.join(TMP, name)
    with open(p, 'wb') as f:
        f.write(data)
    return p


class CoreTests(unittest.TestCase):
    def test_package_loads_and_reads_log(self):
        pkg = hlk_core.HlkPackage(FIX['hlkx'])
        try:
            s = pkg.summary()
            self.assertEqual((s['total'], s['pass'], s['fail'], s['notrun']), (4, 2, 1, 1))
            t = next(t for t in pkg.tests if t['logs'])
            data = pkg.read_log(t['logs'][0]['log_id'])
            self.assertIsInstance(data, bytes)
            self.assertGreater(len(data), 0)
        finally:
            pkg.close()

    def test_ticks_both_epochs(self):
        # .NET DateTime.Ticks（0001 起算）與 FILETIME（1601 起算）都要算出 2026 年
        import datetime
        dt = datetime.datetime(2026, 11, 10, 10, 25, 40)
        net = int((dt - datetime.datetime(1, 1, 1)).total_seconds() * 10 ** 7)
        ft = int((dt - datetime.datetime(1601, 1, 1)).total_seconds() * 10 ** 7)
        self.assertEqual(hlk_core._ticks_to_time(net), '2026-11-10 10:25:40')
        self.assertEqual(hlk_core._ticks_to_time(ft), '2026-11-10 10:25:40')
        self.assertEqual(hlk_core._ticks_to_time('x'), '')

    def test_project_times_and_uncapped_summary(self):
        prj = hlk_core.HlkProject(FIX['hlkp'])
        old = hlk_core.HlkProject.CAP_RUNS
        try:
            hlk_core.HlkProject.CAP_RUNS = 1
            runs, truncated = prj.runs()
            self.assertTrue(truncated)
            self.assertEqual(len(runs), 1)
            self.assertTrue(runs[0]['time'].startswith('2026-'), runs[0]['time'])
            s = prj.summary()
            self.assertEqual(s['total'], 2)                   # 統計不受截斷影響
            self.assertEqual(s['pass'] + s['fail'] + s['other'], 2)
            self.assertTrue(s['truncated'])
        finally:
            hlk_core.HlkProject.CAP_RUNS = old
            prj.close()

    def test_friendly_errors(self):
        with self.assertRaises(Exception) as cm:
            hlk_core.HlkPackage(bad_file())
        msg = hlk_core.friendly_error(cm.exception)
        self.assertIn('不是有效的 HLK 檔', msg)
        self.assertNotIn('Traceback', msg)
        p = bad_file('norels.hlkx')
        with zipfile.ZipFile(p, 'w') as z:
            z.writestr('x.txt', 'x')
        with self.assertRaises(Exception) as cm:
            hlk_core.HlkPackage(p)
        self.assertIn('_rels/.rels', hlk_core.friendly_error(cm.exception))

    def test_concurrent_open_same_file(self):
        # 兩邊同時開同一個檔：各用自己的暫存檔，不會互相寫壞
        shutil.rmtree(hlk_core.cache_root(), ignore_errors=True)
        errs, pkgs = [], []

        def run():
            try:
                pkgs.append(hlk_core.HlkPackage(FIX['hlkx']))
            except Exception as e:     # pragma: no cover - 失敗時看訊息
                errs.append(e)
        ts = [threading.Thread(target=run) for _ in range(4)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        for p in pkgs:
            self.assertEqual(p.summary()['total'], 4)
            p.close()
        self.assertEqual(errs, [])
        left = [f for _, _, fs in os.walk(hlk_core.cache_root()) for f in fs if f.endswith('.tmp')]
        self.assertEqual(left, [])

    def test_prune_cache_keeps_recent_and_protected(self):
        root = hlk_core.cache_root()
        shutil.rmtree(root, ignore_errors=True)
        os.makedirs(root)
        now = time.time()
        for k in range(8):
            d = os.path.join(root, 'c%d' % k)
            os.makedirs(d)
            with open(os.path.join(d, 'coredata.db'), 'wb') as f:
                f.write(b'x' * 10)
            os.utime(d, (now - 1000 + k, now - 1000 + k))     # c7 最新
        removed, freed = hlk_core.prune_cache(keep=5, protect=[os.path.join(root, 'c0')])
        self.assertEqual(removed, 2)
        self.assertEqual(freed, 20)
        self.assertEqual(sorted(os.listdir(root)), ['c0', 'c3', 'c4', 'c5', 'c6', 'c7'])
        removed, _ = hlk_core.prune_cache(protect=[os.path.join(root, 'c7')], remove_all=True)
        self.assertEqual(os.listdir(root), ['c7'])


class ExportTests(unittest.TestCase):
    def test_new_export_dir_never_reuses(self):
        parent = os.path.join(TMP, 'exp-parent')
        a = hlk_wtl.new_export_dir(parent, 'Run')
        b = hlk_wtl.new_export_dir(parent, 'Run')
        self.assertNotEqual(a, b)
        self.assertTrue(os.path.isdir(a) and os.path.isdir(b))

    def test_export_case_collisions_and_links(self):
        pkg = hlk_core.HlkPackage(FIX['hlkx'])
        try:
            t = next(t for t in pkg.tests if t['logs'])
            lg = t['logs'][0]
            base = {'test_status': 1, 'log_name': lg['name'], 'log_id': lg['log_id'], 'task': ''}
            items = [dict(base, test_name='A', out_name='Case Name', out_ext='.htm'),
                     dict(base, test_name='B', out_name='case name', out_ext='.htm'),
                     dict(base, test_name='C', out_name='index', out_ext='.html'),
                     dict(base, test_name='D', out_name='a#b', out_ext='.htm')]
            out = os.path.join(TMP, 'exp-case')
            os.makedirs(out)
            with open(os.path.join(out, 'keep.htm'), 'w') as f:
                f.write('mine')
            n, errs, idx = hlk_wtl.export_logs(pkg, items, out, mode='te')
            self.assertEqual((n, errs), (4, []))
            names = sorted(os.listdir(out))
            self.assertEqual(len(set(x.lower() for x in names)), len(names))   # 不分大小寫也不撞名
            self.assertIn('keep.htm', names)
            with open(os.path.join(out, 'keep.htm')) as f:
                self.assertEqual(f.read(), 'mine')
            with open(idx, encoding='utf-8') as f:
                html = f.read()
            self.assertIn('href="a%23b.htm"', html)        # 連結有 URL 編碼
            self.assertIn('Te.wtl → .htm', html)
        finally:
            pkg.close()

    def test_export_cancel(self):
        pkg = hlk_core.HlkPackage(FIX['hlkx'])
        try:
            t = next(t for t in pkg.tests if t['logs'])
            lg = t['logs'][0]
            items = [{'test_name': 'T%d' % k, 'test_status': 1, 'log_name': lg['name'],
                      'log_id': lg['log_id'], 'task': ''} for k in range(5)]
            ev = threading.Event()

            def prog(i, n, nm):
                if i == 2:
                    ev.set()
            out = os.path.join(TMP, 'exp-cancel')
            n, errs, idx = hlk_wtl.export_logs(pkg, items, out, progress=prog, cancel=ev, mode='all')
            self.assertEqual(n, 2)
            with open(idx, encoding='utf-8') as f:
                self.assertIn('取消', f.read())
        finally:
            pkg.close()


class CliTests(unittest.TestCase):
    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            rc = hlk_cli.main(list(args))
        return rc, out.getvalue(), err.getvalue()

    def test_usage_and_errors(self):
        self.assertEqual(self.run_cli('--cli-export-all')[0], 2)
        rc, _, err = self.run_cli('--cli-export-all', FIX['hlkp'], os.path.join(TMP, 'x'))
        self.assertEqual(rc, 2)
        self.assertIn('.hlkp', err)
        rc, _, err = self.run_cli('--cli-export-all', bad_file(), os.path.join(TMP, 'x'))
        self.assertEqual(rc, 2)
        self.assertNotIn('Traceback', err)

    def test_export_into_nonempty_dir_makes_subfolder(self):
        out = os.path.join(TMP, 'cli-out')
        rc, so, _ = self.run_cli('--cli-export-all', FIX['hlkx'], out)
        self.assertEqual(rc, 0, so)
        first = set(os.listdir(out))
        self.assertIn('index.html', first)
        rc, so, _ = self.run_cli('--cli-export-all-logs', FIX['hlkx'], out)
        self.assertEqual(rc, 0, so)
        added = set(os.listdir(out)) - first
        self.assertEqual(len(added), 1)                   # 第二次建子資料夾，不覆蓋第一次的
        self.assertTrue(os.path.isfile(os.path.join(out, added.pop(), 'index.html')))


class WebApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import hlk_web
        from http.server import ThreadingHTTPServer
        cls.web = hlk_web
        hlk_web.DATA_DIR = os.path.join(TMP, 'data')
        os.makedirs(hlk_web.DATA_DIR, exist_ok=True)
        cls.httpd = ThreadingHTTPServer(('127.0.0.1', 0), hlk_web.Handler)
        hlk_web.Handler.port = cls.httpd.server_address[1]
        hlk_web.HTTPD = cls.httpd
        cls.base = 'http://127.0.0.1:%d' % hlk_web.Handler.port
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, path, raw=False):
        with urllib.request.urlopen(self.base + path) as r:
            data = r.read()
            return (data, r.headers) if raw else json.loads(data.decode('utf-8'))

    def post(self, path, body):
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode('utf-8'), method='POST',
                                     headers={'Content-Type': 'application/json', 'X-Toolbox-Request': '1'})
        try:
            with urllib.request.urlopen(req) as r:
                return json.loads(r.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            return json.loads(e.read().decode('utf-8'))

    def open_wait(self, path):
        res = self.post('/api/open', {'path': path})
        self.assertTrue(res['ok'], res)
        for _ in range(100):
            r = self.get('/api/pkg')['result']
            if r['state'] != 'loading':
                return r
            time.sleep(0.05)
        self.fail('open timeout')

    def test_1_failed_open_keeps_current(self):
        r = self.open_wait(FIX['hlkx'])
        self.assertEqual((r['state'], r['kind']), ('ready', 'results'))
        r = self.open_wait(bad_file())
        self.assertEqual(r['state'], 'ready')                 # 原本的檔案還開著
        self.assertEqual(r['path'], FIX['hlkx'])
        self.assertIn('不是有效的 HLK 檔', r['failed']['message'])
        self.assertNotIn('Traceback', r['failed']['message'])
        items = self.get('/api/recent')['result']['items']
        self.assertEqual(items[0]['path'], FIX['hlkx'])
        self.assertFalse(any(x['path'].endswith('bad.hlkx') for x in items))

    def test_2_export_to_new_folder(self):
        r = self.open_wait(FIX['hlkx'])
        t = next(t for t in r['tests'] if t['te'] is not None)
        parent = os.path.join(TMP, 'web-exp')
        os.makedirs(parent, exist_ok=True)
        with open(os.path.join(parent, 'index.html'), 'w') as f:
            f.write('mine')
        res = self.post('/api/export', {'mode': 'te', 'items': [{'i': t['i'], 'l': t['te']}], 'outdir': parent})
        self.assertTrue(res['ok'], res)
        for _ in range(100):
            job = self.get('/api/export')['result']
            if job['state'] != 'running':
                break
            time.sleep(0.05)
        self.assertEqual(job['state'], 'done', job)
        self.assertEqual(os.path.dirname(job['result']['outdir']), parent)
        with open(os.path.join(parent, 'index.html')) as f:
            self.assertEqual(f.read(), 'mine')                # 原本的檔案沒被覆蓋
        self.assertEqual(self.post('/api/export/cancel', {})['result']['cancelling'], False)

    def test_3_chunk_download_semantics(self):
        self.open_wait(FIX['hlkp'])
        cs = self.get('/api/chunks')['result']['chunks']
        c = next(c for c in cs if c['kind'] == 'wtl')
        htm, h1 = self.get('/api/pchunk?c=%d&dl=1' % c['id'], raw=True)
        raw, h2 = self.get('/api/pchunk?c=%d&dl=raw' % c['id'], raw=True)
        self.assertIn('.htm', h1['Content-Disposition'])
        self.assertIn('.wtl', h2['Content-Disposition'])
        self.assertTrue(htm.lstrip().lower().startswith(b'<!doctype') or b'<html' in htm[:200].lower())
        self.assertEqual(len(raw), c['size'])

    def test_4_recent_and_cache_clear(self):
        self.open_wait(FIX['hlkx'])
        res = self.post('/api/recent', {'action': 'remove', 'path': FIX['hlkx']})
        self.assertFalse(any(x['path'] == FIX['hlkx'] for x in res['result']['items']))
        res = self.post('/api/recent', {'action': 'clear'})
        self.assertEqual(res['result']['items'], [])
        res = self.post('/api/cache/clear', {})
        self.assertTrue(res['ok'])
        self.assertTrue(os.path.isdir(hlk_core.cache_key_dir(FIX['hlkx'])))   # 目前開著的保留

    def test_5_upload_copy_removed_after_switch(self):
        up = os.path.join(self.web.DATA_DIR, 'uploads')
        os.makedirs(up, exist_ok=True)
        copy = os.path.join(up, 'dropped.wtl')
        shutil.copy(FIX['wtl'], copy)
        r = self.open_wait(copy)
        self.assertEqual(r['kind'], 'wtl')
        self.assertTrue(r['upload'])
        self.open_wait(FIX['hlkx'])
        self.assertFalse(os.path.exists(copy))               # 換檔後刪掉上傳副本
        items = self.get('/api/recent')['result']['items']
        self.assertFalse(any(x['path'] == copy for x in items))   # 上傳副本不記到最近開過

    def upload(self, name, src):
        with open(src, 'rb') as f:
            req = urllib.request.Request(self.base + '/api/upload', data=f.read(), method='POST',
                                         headers={'X-Toolbox-Request': '1', 'X-Filename': name})
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read().decode('utf-8'))['result']['path']

    def test_6_new_upload_survives_previous_cleanup(self):
        # 前一個檔案載入後的清理拖到新檔上傳完才跑：還沒開啟的新檔不能被刪
        web, tidy = self.web, self.web.tidy_after_open
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()

        def late_tidy(path):
            web.tidy_after_open = tidy                        # 只攔第一次
            entered.set()
            release.wait(10)
            tidy(path)
            finished.set()
        web.tidy_after_open = late_tidy
        try:
            self.open_wait(FIX['hlkx'])
            self.assertTrue(entered.wait(10))
            new = self.upload('next.wtl', FIX['wtl'])
            release.set()
            self.assertTrue(finished.wait(10))
        finally:
            release.set()
            web.tidy_after_open = tidy
        self.assertTrue(os.path.isfile(new))
        self.assertEqual(self.open_wait(new)['path'], new)
        self.open_wait(FIX['hlkx'])
        for _ in range(100):                                  # 開過之後換檔，照舊刪掉
            if not os.path.exists(new):
                break
            time.sleep(0.05)
        self.assertFalse(os.path.exists(new))

        left = self.upload('left.wtl', FIX['wtl'])            # 一直沒開：過了保留時間就清掉
        web.sweep_uploads()
        self.assertTrue(os.path.isfile(left))
        keep_sec, web.UPLOAD_KEEP_SEC = web.UPLOAD_KEEP_SEC, 0
        try:
            web.sweep_uploads()
        finally:
            web.UPLOAD_KEEP_SEC = keep_sec
        self.assertFalse(os.path.exists(left))

    def test_7_same_name_uploads_at_once_keep_both(self):
        # 兩個同名檔都先送一半，確定兩邊都開始收了才送完
        port = int(self.base.rsplit(':', 1)[1])
        up = os.path.join(self.web.DATA_DIR, 'uploads')
        bodies = [b'A' * 4000, b'B' * 4000]
        socks = []
        try:
            for body in bodies:
                s = socket.create_connection(('127.0.0.1', port), timeout=10)
                socks.append(s)
                s.sendall(('POST /api/upload HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nX-Toolbox-Request: 1\r\n'
                           'X-Filename: twin.wtl\r\nContent-Length: %d\r\nConnection: close\r\n\r\n'
                           % (port, len(body))).encode('ascii') + body[:2000])
            for _ in range(200):
                if len([n for n in os.listdir(up) if n.startswith('twin.wtl.') and n.endswith('.part')]) == 2:
                    break
                time.sleep(0.05)
            else:
                self.fail('uploads did not start')
            paths = []
            for s, body in zip(socks, bodies):
                s.sendall(body[2000:])
                data = b''
                while True:
                    chunk = s.recv(65536)
                    if not chunk:
                        break
                    data += chunk
                paths.append(json.loads(data.split(b'\r\n\r\n', 1)[1].decode('utf-8'))['result']['path'])
        finally:
            for s in socks:
                s.close()
        self.assertNotEqual(paths[0], paths[1])
        for path, body in zip(paths, bodies):
            with open(path, 'rb') as f:
                self.assertEqual(f.read(), body)
        self.assertFalse([n for n in os.listdir(up) if n.endswith('.part')])


if __name__ == '__main__':
    unittest.main()

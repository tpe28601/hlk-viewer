# -*- coding: utf-8 -*-
"""HLK Viewer 命令列匯出（不需要 Tkinter）。

用法:
    hlk_cli.py --cli-export-all <hlkx> <輸出資料夾>        每個測試項的 Te.wtl 轉 .htm
    hlk_cli.py --cli-export-all-logs <hlkx> <輸出資料夾>   所有 Log 轉 HTML（其他檔原樣複製）

輸出資料夾不存在或是空的就直接用，裡面已經有東西就在底下建「<檔名>_<日期-時間>」新資料夾，
不覆蓋原有檔案。結束碼：0 全部成功、1 有部分失敗、2 參數錯誤或檔案開不了。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import hlk_core                                    # noqa: E402
import hlk_wtl                                     # noqa: E402

FLAGS = ('--cli-export-all', '--cli-export-all-logs')


def pick_te(t):
    """Run Test 的 Te.wtl 優先，否則任何一份 Te.wtl。"""
    cands = [l for l in t['logs'] if l['name'].lower() == 'te.wtl']
    for l in cands:
        if l['task'] == 'Run Test':
            return l
    return cands[0] if cands else None


def build_items(pkg, all_logs):
    items = []
    for t in pkg.tests:
        if t['rid'] is None:
            continue
        if all_logs:
            for l in t['logs']:
                items.append({'test_name': t['name'], 'test_status': t['rstatus'],
                              'log_name': l['name'], 'log_id': l['log_id'], 'task': l['task']})
        else:
            l = pick_te(t)
            if l:
                items.append({'test_name': t['name'], 'test_status': t['rstatus'],
                              'log_name': l['name'], 'log_id': l['log_id'], 'task': l['task'],
                              'out_name': t['name'], 'out_ext': '.htm'})
    return items


def resolve_outdir(outdir, stem):
    """不存在或空資料夾：直接用；已有檔案：在底下建新資料夾。"""
    outdir = os.path.abspath(outdir)
    if not os.path.exists(outdir):
        os.makedirs(outdir)
        return outdir
    if not os.path.isdir(outdir):
        raise OSError('輸出位置不是資料夾：%s' % outdir)
    if not os.listdir(outdir):
        return outdir
    return hlk_wtl.new_export_dir(outdir, stem)


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    if len(args) != 3 or args[0] not in FLAGS:
        print('用法：hlk_cli.py %s <hlkx> <輸出資料夾>（兩個參數都必填）' % (args[0] if args and args[0] in FLAGS else '--cli-export-all'),
              file=sys.stderr)
        return 2
    flag, inpath, outdir = args
    if inpath.lower().endswith('.hlkp'):
        print('.hlkp 專案檔不含逐項 Log（Log 存在 HLK Controller 上），請從 HLK Studio 匯出 .hlkx 再匯出。',
              file=sys.stderr)
        return 2
    if not os.path.isfile(inpath):
        print('找不到檔案：%s' % inpath, file=sys.stderr)
        return 2
    try:
        pkg = hlk_core.HlkPackage(inpath)
    except Exception as e:
        print('無法開啟：%s' % hlk_core.friendly_error(e), file=sys.stderr)
        return 2
    try:
        items = build_items(pkg, flag == '--cli-export-all-logs')
        if not items:
            print('這個檔案沒有可匯出的 Log。', file=sys.stderr)
            return 2
        try:
            outdir = resolve_outdir(outdir, os.path.splitext(pkg.name)[0])
        except OSError as e:
            print('無法建立輸出資料夾：%s' % (e.strerror or e), file=sys.stderr)
            return 2

        def prog(i, n, nm):
            if i % 25 == 0 or i == n:
                print('%d/%d %s' % (i, n, nm), flush=True)
        n, errs, idx = hlk_wtl.export_logs(pkg, items, outdir, progress=prog,
                                           mode='all' if flag == '--cli-export-all-logs' else 'te')
        print('匯出 %d 份 → %s' % (n, idx))
        if errs:
            print('有 %d 份失敗：' % len(errs), file=sys.stderr)
            for e in errs[:10]:
                print('  ' + e, file=sys.stderr)
            return 1
        return 0
    finally:
        pkg.close()


if __name__ == '__main__':
    sys.exit(main())

# HLK Viewer

不用開 HLK Studio 或 HLK Manager，也能看懂 Windows HLK 的 `.hlkx` 測試結果並匯出報表。

[文件](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer) · [下載最新版](https://github.com/tpe28601/hlk-viewer/releases/latest) · [CHANGELOG](CHANGELOG.md)

![HLK Viewer 主畫面](https://tpe28601.github.io/Dev-Toolbox/shots/hlk-viewer/results-1.png)

## 功能

- 列出所有測試項的 PASS／FAIL，可以篩選、搜尋和排序。
- 把 `Te.wtl` 轉成和 HLK Manager 相同形式的 Complete Report，可以預覽或匯出 `.htm`。
- 批次匯出 log，附索引頁；清單可以匯出成 Excel。
- 也能開 `.hlkp` 專案檔（執行紀錄、錯誤、Log 串流）和單一 `.wtl`。
- 只讀取結果檔，不會修改它。

## 需求

- Windows 10 或 11，Windows PowerShell 5.1 或 PowerShell 7 以上。
- Python 3，只用標準函式庫。完整版自帶 Python。
- 不需要安裝 HLK Studio。

## 安裝與更新

- **透過 [Dev-Toolbox Hub](https://github.com/tpe28601/Dev-Toolbox)**：在「管理工具」安裝，更新也由 Hub 管理。
- **單獨使用**：到 [Releases](https://github.com/tpe28601/hlk-viewer/releases/latest) 下載 ZIP，解壓後執行 `Run-HLK-Viewer.bat`。完整版自帶 Python；檔名有 `-lite` 的輕量版使用電腦上的 Python。有新版時頁首會出現下載圖示。

## 快速開始

| 想做的事 | 執行 |
| --- | --- |
| 開網頁版（預設 port 8780） | `Run-HLK-Viewer.bat`，或把檔案拖到它上面 |
| 開舊的視窗版 | `powershell -File Launch-HLK.ps1 -Gui` |
| 每個測試項的 Te.wtl 轉 `.htm` | `py hlk_cli.py --cli-export-all "result.hlkx" "C:\out"` |
| 所有 Log 轉 HTML | `py hlk_cli.py --cli-export-all-logs "result.hlkx" "C:\out"` |

開啟 `.hlkx` 後，點 FAIL 的統計數字，再點測試項看細節、預覽 Te.wtl。匯出一律建新資料夾，不會覆蓋原有檔案。

## 文件

- [常用操作](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer#常用操作)、[設定說明](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer#設定說明)、[CLI](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer#cli)
- [已知限制](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer#已知限制)、[疑難排解](https://tpe28601.github.io/Dev-Toolbox/hlk-viewer#疑難排解)

## 資料存放位置

`%LOCALAPPDATA%\DevToolbox\hlk-viewer\`，包含網頁版預設的匯出位置和「最近開過」清單。解出的資料庫快取在 `%TEMP%\HLK_Viewer_Cache\`，只留最近 5 個檔案，也可以從 ⋯ 選單清除。可以用環境變數 `DEVTOOLBOX_DATA` 或 `--data-dir` 換位置。

## 開發與測試

產生不含真實資料的測試樣本（`tests\sample.*`，不進版控）：

```powershell
py -3 tests\make_fixture.py
py -3 -m unittest discover -s tests -v
```

## 授權

[MIT](LICENSE)。介面圖示來自 [Lucide](https://lucide.dev)（ISC 授權）。

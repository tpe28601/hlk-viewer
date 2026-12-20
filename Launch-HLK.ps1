# Launch-HLK.ps1 - HLK Viewer 啟動檔（Run-HLK-Viewer.bat 會呼叫這支）。
#   沒有參數            -> 開網頁版：啟動本機服務並用瀏覽器開啟，關掉這個視窗就停止
#   <檔案>              -> 同上，啟動後直接開這個 .hlkx/.hlk/.hlkp/.wtl
#   -Gui [<檔案>]       -> 開舊的視窗版（Tkinter），不開瀏覽器
#   --cli-export-all <hlkx> <輸出資料夾>        每個測試項的 Te.wtl 轉 .htm（不需要 Tkinter）
#   --cli-export-all-logs <hlkx> <輸出資料夾>   所有 Log 轉 HTML
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$ToolArgs)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$active = & (Join-Path $root 'Standalone-Update.ps1') -Action Resolve
if ($active) { & (Join-Path $active 'Launch-HLK.ps1') @ToolArgs; exit $LASTEXITCODE }
if (-not $ToolArgs) { $ToolArgs = @() }

function Resolve-HlkPython([bool]$Windowed) {
    $python = & (Join-Path $root 'Standalone-Update.ps1') -Action Python
    if ($python -and $Windowed) {
        $pythonw = Join-Path (Split-Path -Parent $python) 'pythonw.exe'
        if (Test-Path -LiteralPath $pythonw -PathType Leaf) { return $pythonw }
    }
    return $python
}
function Stop-NoPython([string]$Need) {
    [Console]::Error.WriteLine("找不到相容的 Python（需要 Python 3.11 以上$Need）。請下載內附 Python 的完整版，或安裝相容的 Python。")
    exit 2
}
function Get-PyArgs([string]$Python, [string[]]$Rest) {
    $list = @()
    if ((Split-Path -Leaf $Python) -in 'py.exe', 'pyw.exe') { $list += '-3' }
    return $list + $Rest
}

# 命令列匯出：交給 hlk_cli.py（結束碼 0 全部成功、1 有部分失敗、2 參數錯誤或開不了檔）
if ($ToolArgs.Count -gt 0 -and $ToolArgs[0] -in '--cli-export-all', '--cli-export-all-logs') {
    if ($ToolArgs.Count -ne 3) {
        [Console]::Error.WriteLine("用法：Launch-HLK.ps1 $($ToolArgs[0]) <hlkx> <輸出資料夾>（兩個參數都必填）")
        exit 2
    }
    $py = Resolve-HlkPython $false
    if (-not $py) { Stop-NoPython '' }
    & $py @(Get-PyArgs $py (@((Join-Path $root 'hlk_cli.py')) + $ToolArgs))
    exit $LASTEXITCODE
}

# 舊的視窗版（Tkinter）
if ($ToolArgs.Count -gt 0 -and $ToolArgs[0] -ieq '-Gui') {
    $py = Resolve-HlkPython $true
    if (-not $py) { Stop-NoPython '和 Tkinter' }
    $guiArgs = @("`"$(Join-Path $root 'hlk_viewer.pyw')`"")
    if ($ToolArgs.Count -gt 1) { $guiArgs += "`"$($ToolArgs[1])`"" }
    Start-Process -FilePath $py -ArgumentList (Get-PyArgs $py $guiArgs) -WorkingDirectory $root
    exit 0
}

# 網頁版（預設）：服務跑在這個視窗，關掉視窗就停止
$py = Resolve-HlkPython $false
if (-not $py) { Stop-NoPython '' }
$webArgs = @((Join-Path $root 'hlk_web.py'), '--open-browser')
if ($ToolArgs.Count -gt 0) { $webArgs += @('--open', $ToolArgs[0]) }
Write-Host 'HLK Viewer 已在瀏覽器開啟。要停止就關掉這個視窗。' -ForegroundColor Cyan
& $py @(Get-PyArgs $py $webArgs)
exit $LASTEXITCODE

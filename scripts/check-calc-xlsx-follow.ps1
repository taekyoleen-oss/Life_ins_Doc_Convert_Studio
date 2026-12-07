# 내려받은 .xlsm 을 실제 Excel 로 열어 「조건」 칸을 고치고 다시 계산한 값을 글자 파일로 쏟는다 (비교는 node 쪽 — scripts/check-calc-xlsx-follow.cjs).
#   1) XLSX_COM=1 node node_modules/vitest/vitest.mjs run tests/calc-xlsx-com.test.ts   → .xlcom/ 에 .xlsm · manifest.json · jobs.tsv
#   2) powershell -ExecutionPolicy Bypass -File scripts/check-calc-xlsx-follow.ps1 -Jobs .xlcom/jobs.tsv -OutDir .xlcom/xl [-Vba]
#   3) node scripts/check-calc-xlsx-follow.cjs .xlcom/xl   → 사례마다 한 줄, 어긋나면 종료 코드 1
# jobs.tsv 한 줄 = 파일 <TAB> 사례 이름 <TAB> 장 <TAB> 칸(A1) <TAB> n|s <TAB> 값   — 같은 (파일, 사례) 의 줄을 모두 써넣고 한 번 계산한다.
# 사례마다 읽기 전용으로 새로 연다(앞 사례의 고침이 남지 않게). Excel 은 이 스크립트가 띄운 것만 끝낸다(PID 를 <OutDir>/excel.pid 에 적는다).
# -Vba: 계산 뒤 LifeCalc_Compute · LifeCalc_Write 를 Application.Run 으로 돌린다(LifeCalc_Run 은 MsgBox 가 있어 COM 에서 멈춘다). 레지스트리는 건드리지 않는다.
param([string]$Jobs, [string]$OutDir, [switch]$Vba)
$ErrorActionPreference = "Stop"
$ERR = @{ -2146826281 = "#DIV/0!"; -2146826246 = "#N/A"; -2146826259 = "#NAME?"; -2146826288 = "#NULL!"; -2146826252 = "#NUM!"; -2146826265 = "#REF!"; -2146826273 = "#VALUE!" }
$lines = Get-Content -LiteralPath $Jobs -Encoding UTF8 | Where-Object { $_ }
$groups = [ordered]@{}
foreach ($ln in $lines) { $p = $ln -split "`t"; $k = $p[0] + "`t" + $p[1]; if (-not $groups.Contains($k)) { $groups[$k] = New-Object System.Collections.ArrayList }; [void]$groups[$k].Add($p) }

New-Item -ItemType Directory -Force $OutDir | Out-Null
$before = @(Get-Process EXCEL -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$xl = New-Object -ComObject Excel.Application
$mine = @(Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $before -notcontains $_.Id } | ForEach-Object { $_.Id })
Set-Content -LiteralPath (Join-Path $OutDir "excel.pid") -Value ($mine -join ",")
$xl.Visible = $false
try { $xl.DisplayAlerts = $false } catch { }
$log = New-Object System.Text.StringBuilder
$stepFile = Join-Path $OutDir "step.txt"
function Step([string]$m) { [IO.File]::AppendAllText($stepFile, "$(Get-Date -Format HH:mm:ss) $m`r`n") }
try {
  $ci = 0
  foreach ($k in $groups.Keys) {
    $rows = $groups[$k]; $file = (Resolve-Path -LiteralPath $rows[0][0]).Path; $case = $rows[0][1]
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Step "open $case"
    $wb = $xl.Workbooks.Open($file, 0, $true)
    Step "opened"
    $tOpen = $sw.ElapsedMilliseconds
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine("#CASE`t$file`t$case`t$($wb.Name)`t$($wb.Worksheets.Count)")
    foreach ($p in $rows) {
      if ($p.Count -lt 6 -or -not $p[2]) { continue }
      $cell = $wb.Worksheets.Item($p[2]).Range($p[3])
      if ($p[4] -eq "n") { $cell.Value2 = [double]$p[5] } else { $cell.Value2 = [string]$p[5] }
    }
    Step "edited"
    $sw.Restart(); $xl.CalculateFull(); $tCalc = $sw.ElapsedMilliseconds
    $vbaMsg = ""
    Step "calculated"
    if ($Vba -and $case -notlike '*#frame') {   # 틀 밖 사례는 매크로가 오류 창으로 멈춘다(LifeCalc_Run 만 알림으로 바꾼다)
      $sw.Restart()
      try { [void]$xl.Run("LifeCalc_Compute"); [void]$xl.Run("LifeCalc_Write"); $vbaMsg = "ok" } catch { $vbaMsg = "ERR " + $_.Exception.Message }
      $vbaMsg = "$vbaMsg ($($sw.ElapsedMilliseconds) ms)"
    }
    [void]$sb.AppendLine("#TIME`topen=$tOpen`tcalc=$tCalc`tvba=$vbaMsg")
    Step "vba done"
    foreach ($ws in $wb.Worksheets) {
      $ur = $ws.UsedRange; $r0 = $ur.Row; $c0 = $ur.Column
      Step "sheet $($ws.Name) $($ur.Address($false, $false))"
      $v = $ur.Value2
      $errs = 0; $dump = $ws.Name -ne "위험률"
      [void]$sb.AppendLine("#SHEET`t$($ws.Name)")
      if ($v -is [array]) {
        $nR = $v.GetLength(0); $nC = $v.GetLength(1)   # ($r · $c 와 다른 이름 — PowerShell 변수는 대소문자를 가리지 않는다)
        for ($r = 1; $r -le $nR; $r++) { for ($c = 1; $c -le $nC; $c++) {
          $x = $v[$r, $c]
          if ($null -eq $x) { continue }
          if ($x -is [int]) { $errs++; $t = $ERR[$x]; if (-not $t) { $t = "#ERR$x" }; [void]$sb.AppendLine("$($r + $r0 - 1)`t$($c + $c0 - 1)`tE`t$t") }
          elseif (-not $dump) { continue }
          elseif ($x -is [double]) { [void]$sb.AppendLine("$($r + $r0 - 1)`t$($c + $c0 - 1)`tN`t$($x.ToString('R', [Globalization.CultureInfo]::InvariantCulture))") }
          else { [void]$sb.AppendLine("$($r + $r0 - 1)`t$($c + $c0 - 1)`tS`t$(([string]$x) -replace "[`t`r`n]", ' ')") }
        } }
      } elseif ($null -ne $v) { [void]$sb.AppendLine("$r0`t$c0`tN`t$v") }
      [void]$sb.AppendLine("#ERRS`t$($ws.Name)`t$errs")
    }
    $wb.Close($false)
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($wb) | Out-Null
    $out = Join-Path $OutDir ("xl_{0:D3}.tsv" -f $ci); $ci++
    [IO.File]::WriteAllText($out, $sb.ToString(), (New-Object System.Text.UTF8Encoding $false))
    [void]$log.AppendLine("$case open=$tOpen calc=$tCalc $vbaMsg")
    Write-Output "$([IO.Path]::GetFileName($file)) $case open=$tOpen ms calc=$tCalc ms $vbaMsg"
  }
} finally {
  $xl.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  Start-Sleep -Seconds 2
  foreach ($id in $mine) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
}

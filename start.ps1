$ErrorActionPreference = "Stop"

function Find-Cursor {
  if ($env:CURSOR_EXE -and (Test-Path $env:CURSOR_EXE)) { return $env:CURSOR_EXE }
  $cmd = Get-Command Cursor.exe -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $cmd.Source }
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\cursor\Cursor.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\Cursor\Cursor.exe"),
    "C:\Program Files\Cursor\Cursor.exe",
    "D:\Programs\cursor\Cursor.exe"
  )
  foreach ($path in $candidates) {
    if ($path -and (Test-Path $path)) { return $path }
  }
  throw "Cursor 실행 파일을 찾지 못했습니다. CURSOR_EXE 환경 변수에 Cursor.exe 경로를 넣으세요."
}

$cursor = Find-Cursor
$env:ELECTRON_RUN_AS_NODE = "1"
& $cursor (Join-Path $PSScriptRoot "clock.js") @args
exit $LASTEXITCODE

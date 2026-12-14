param([ValidateSet('debug','release')][string]$Profile='release')
$ErrorActionPreference='Stop'
$target=Join-Path $PSScriptRoot "../target/$Profile"
$stage=Join-Path $target 'msix-stage'
$kit=Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\makeappx.exe' | Sort-Object FullName | Select-Object -Last 1
if (!$kit) { throw 'Windows SDK MakeAppx required' }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item -LiteralPath "$PSScriptRoot/AppxManifest.xml","$target/touchdot.exe" -Destination $stage
foreach ($icon in 'StoreLogo','Square44x44Logo','Square150x150Logo') {
  Copy-Item -LiteralPath "$PSScriptRoot/../icons/$icon.png" -Destination $stage
}
& $kit.FullName pack /d $stage /p "$target/TouchDot-notifications-test.msix" /o
if ($LASTEXITCODE) { throw 'MSIX build failed' }

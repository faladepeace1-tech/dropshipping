$zip = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk\jdk17.zip"
$e = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk\jdk17"
if (-not (Test-Path $zip)) { Write-Host "zip missing"; exit 1 }
if (Test-Path $e) { Remove-Item $e -Recurse -Force }
New-Item -ItemType Directory -Force -Path $e | Out-Null
Expand-Archive -Path $zip -DestinationPath $e -Force
Write-Host "extracted"
(Get-ChildItem $e | Select-Object -First 5).Name
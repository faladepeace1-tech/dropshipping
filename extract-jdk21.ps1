$zip = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk21\jdk21.zip"
$e = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk21\jdk21"
if (Test-Path $e) { Remove-Item $e -Recurse -Force }
New-Item -ItemType Directory -Force -Path $e | Out-Null
Expand-Archive -Path $zip -DestinationPath $e -Force
(Get-ChildItem $e | Select-Object -First 5).Name
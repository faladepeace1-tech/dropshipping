$ErrorActionPreference = "Continue"
$Jdk = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk21\jdk21"
$jdkHome = (Get-ChildItem $Jdk -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1).FullName
$env:JAVA_HOME = $jdkHome
$env:Path = "$jdkHome\bin;$env:Path"

$SdkRoot = "C:\Android\Sdk"
$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot

$Project = "C:\Users\System Update\Documents\Nexatech Dropshipping Store"
$Dl = Join-Path $Project "downloads"
New-Item -ItemType Directory -Force -Path $Dl | Out-Null

$SdkEscaped = $SdkRoot -replace '\\','\\'
Set-Content -Path (Join-Path $Project "android\local.properties") -Value "sdk.dir=$SdkEscaped" -Encoding ASCII
Set-Content -Path (Join-Path $Project "messages-app\android\local.properties") -Value "sdk.dir=$SdkEscaped" -Encoding ASCII

function Build-Apk($projDir, $outName) {
    Write-Host "=== Building $outName from $projDir ==="
    Set-Location $projDir
    & .\gradlew.bat assembleDebug
    $dbg = Join-Path $projDir "app\build\outputs\apk\debug\app-debug.apk"
    if (Test-Path $dbg) { Copy-Item $dbg (Join-Path $Dl $outName) -Force; Write-Host "COPIED $Dl\$outName" }
    else { Write-Host "NO APK for $outName" }
}

Set-Location $Project
Copy-Item capacitor.config.prod.json capacitor.config.json -Force
npx cap sync android
Build-Apk (Join-Path $Project "android") "Nexatech-Inbox.apk"

$Msg = Join-Path $Project "messages-app"
Set-Location $Msg
npx cap sync android
Build-Apk (Join-Path $Msg "android") "Nexatech-Messages.apk"

Write-Host "=== downloads ==="
Get-ChildItem $Dl | Select-Object Name, Length

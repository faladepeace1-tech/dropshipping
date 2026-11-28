$ErrorActionPreference = "Stop"
$Project = "C:\Users\System Update\Documents\Nexatech Dropshipping Store"
$SdkRoot = Join-Path $env:LOCALAPPDATA "Android\Sdk"
$CmdTools = Join-Path $SdkRoot "cmdline-tools\latest"
$Dl = Join-Path $Project "downloads"
$Tmp = "C:\Users\System Update\AppData\Local\Temp\opencode\android-sdk"
$Zip = Join-Path $Tmp "cmdline-tools.zip"

New-Item -ItemType Directory -Force -Path $SdkRoot | Out-Null
New-Item -ItemType Directory -Force -Path $CmdTools | Out-Null
New-Item -ItemType Directory -Force -Path $Dl | Out-Null

Write-Host "Extracting..."
$Extract = Join-Path $Tmp "extract"
if (Test-Path $Extract) { Remove-Item $Extract -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Extract | Out-Null
Expand-Archive -Path $Zip -DestinationPath $Extract -Force

$inner = Join-Path $Extract "cmdline-tools"
if (Test-Path $inner) { Copy-Item -Path (Join-Path $inner "*") -Destination $CmdTools -Recurse -Force }
else { Copy-Item -Path (Join-Path $Extract "*") -Destination $CmdTools -Recurse -Force }

$SdkMgr = Join-Path $CmdTools "bin\sdkmanager.bat"
if (-not (Test-Path $SdkMgr)) { throw "sdkmanager.bat not found at $SdkMgr" }

$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot
$env:Path = "$(Join-Path $CmdTools 'bin');$env:Path"

Write-Host "Accepting licenses..."
1..30 | ForEach-Object { "y" } | & $SdkMgr --licenses 2>&1 | Out-Null

Write-Host "Installing platform-tools, platform android-35, build-tools..."
& $SdkMgr "platform-tools" "platforms;android-35" "build-tools;35.0.0" 2>&1 | Write-Host

Write-Host "ANDROID_HOME=$env:ANDROID_HOME"
[Environment]::SetEnvironmentVariable("ANDROID_HOME", $SdkRoot, "User")
[Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", $SdkRoot, "User")

$SdkEscaped = $SdkRoot -replace '\\', '\\'
Set-Content -Path (Join-Path $Project "android\local.properties") -Value "sdk.dir=$SdkEscaped" -Encoding ASCII

Set-Location $Project
Copy-Item -Path "capacitor.config.prod.json" -Destination "capacitor.config.json" -Force
npx cap sync android 2>&1 | Write-Host

$Gradlew = Join-Path $Project "android\gradlew.bat"
Set-Location (Join-Path $Project "android")
& $Gradlew assembleRelease 2>&1 | Write-Host

$Apk = Join-Path $Project "android\app\build\outputs\apk\release\app-release.apk"
if (-not (Test-Path $Apk)) { $Apk = Join-Path $Project "android\app\build\outputs\apk\release\app-release-unsigned.apk" }
if (Test-Path $Apk) {
    Copy-Item -Path $Apk -Destination (Join-Path $Dl "Nexatech-Inbox.apk") -Force
    Write-Host "APK copied to $Dl\Nexatech-Inbox.apk"
} else {
    $Dbg = Join-Path $Project "android\app\build\outputs\apk\debug\app-debug.apk"
    if (Test-Path $Dbg) { Copy-Item $Dbg (Join-Path $Dl "Nexatech-Inbox.apk") -Force; Write-Host "debug APK copied" }
    else { Write-Host "NO APK PRODUCED" }
}

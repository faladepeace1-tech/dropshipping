$ErrorActionPreference = "Continue"
$SdkRoot = "C:\Android\Sdk"
$CmdTools = Join-Path $SdkRoot "cmdline-tools\latest"
$Zip = "C:\Users\System Update\AppData\Local\Temp\opencode\android-sdk\cmdline-tools.zip"
$Tmp = "C:\Users\System Update\AppData\Local\Temp\opencode\android-sdk\extract2"

New-Item -ItemType Directory -Force -Path $SdkRoot | Out-Null
New-Item -ItemType Directory -Force -Path $CmdTools | Out-Null

if (-not (Test-Path (Join-Path $CmdTools "bin\sdkmanager.bat"))) {
    Write-Host "Extracting command-line tools..."
    if (Test-Path $Tmp) { Remove-Item $Tmp -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
    Expand-Archive -Path $Zip -DestinationPath $Tmp -Force
    $inner = Join-Path $Tmp "cmdline-tools"
    if (Test-Path $inner) { Copy-Item (Join-Path $inner "*") $CmdTools -Recurse -Force }
    else { Copy-Item (Join-Path $Tmp "*") $CmdTools -Recurse -Force }
}

$SdkMgr = Join-Path $CmdTools "bin\sdkmanager.bat"
Write-Host "sdkmanager=$SdkMgr"
$env:Path = "$(Join-Path $CmdTools 'bin');$env:Path"

Write-Host "Accepting licenses..."
1..30 | ForEach-Object { "y" } | & $SdkMgr --sdk_root=$SdkRoot --licenses 2>&1 | Out-Null

Write-Host "Installing packages..."
& $SdkMgr --sdk_root=$SdkRoot "platform-tools" "platforms;android-35" "build-tools;35.0.0" 2>&1 | Write-Host

[Environment]::SetEnvironmentVariable("ANDROID_HOME", $SdkRoot, "User")
[Environment]::SetEnvironmentVariable("ANDROID_SDK_ROOT", $SdkRoot, "User")
Write-Host "SDK root: $SdkRoot"
Get-ChildItem $SdkRoot | Select-Object Name

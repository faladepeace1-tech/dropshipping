$ErrorActionPreference = "Continue"
$Jdk17 = "C:\Users\System Update\AppData\Local\Temp\opencode\jdk\jdk17"
$jdkHome = (Get-ChildItem $Jdk17 -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1).FullName
$env:JAVA_HOME = $jdkHome
$env:Path = "$jdkHome\bin;$env:Path"
Write-Host "JAVA_HOME=$jdkHome"

$SdkRoot = "C:\Android\Sdk"
$SdkMgr = "$SdkRoot\cmdline-tools\latest\bin\sdkmanager.bat"
$env:Path = "$SdkRoot\cmdline-tools\latest\bin;$env:Path"

Write-Host "Accepting licenses..."
1..30 | ForEach-Object { "y" } | & $SdkMgr --sdk_root=$SdkRoot --licenses 2>&1 | Out-Null
Write-Host "Installing packages..."
& $SdkMgr --sdk_root=$SdkRoot "platform-tools" "platforms;android-35" "build-tools;35.0.0" 2>&1 | Write-Host

Get-ChildItem $SdkRoot | Select-Object Name

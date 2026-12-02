param(
    [string]$VersionName = '',
    [switch]$NoBump
)

$ErrorActionPreference = 'Stop'

$Project = $PSScriptRoot
$JdkCandidates = @(
    $env:JAVA_HOME,
    'C:\Users\System Update\AppData\Local\Temp\opencode\jdk21\jdk21\jdk-21.0.13.1+2'
)
$Jdk = $JdkCandidates | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) } | Select-Object -First 1
if (-not $Jdk) { throw 'JDK not found. Set JAVA_HOME to a JDK 21 installation.' }

$Sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { 'C:\Android\Sdk' }
if (-not (Test-Path $Sdk)) { throw "Android SDK not found at $Sdk" }

$env:JAVA_HOME = $Jdk
$env:Path = "$Jdk\bin;$env:Path"
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk

$AndroidDir = Join-Path $Project 'messages-app\android'
$GradleFile = Join-Path $AndroidDir 'app\build.gradle'
$KeystoreProperties = Join-Path $AndroidDir 'keystore.properties'
if (-not (Test-Path $KeystoreProperties)) { throw "Missing $KeystoreProperties" }

$StoreFile = (Get-Content -LiteralPath $KeystoreProperties | Where-Object { $_ -like 'storeFile=*' } | Select-Object -First 1)
if (-not $StoreFile) { throw 'storeFile missing from keystore.properties' }
$StorePath = Join-Path $AndroidDir $StoreFile.Substring('storeFile='.Length)
if (-not (Test-Path $StorePath)) { throw "Missing keystore: $StorePath" }

$Text = Get-Content -LiteralPath $GradleFile -Raw
$CodeMatch = [regex]::Match($Text, 'versionCode\s+(\d+)')
$NameMatch = [regex]::Match($Text, 'versionName\s+"([^"]+)"')
if (-not $CodeMatch.Success -or -not $NameMatch.Success) { throw 'Could not read versionCode/versionName from build.gradle' }

$NewCode = [int]$CodeMatch.Groups[1].Value
$NewName = if ($VersionName) { $VersionName } else { $NameMatch.Groups[1].Value }
if (-not $NoBump) { $NewCode += 1 }

$Text = [regex]::Replace($Text, 'versionCode\s+\d+', "versionCode $NewCode", 1)
$Text = [regex]::Replace($Text, 'versionName\s+"[^"]+"', "versionName `"$NewName`"", 1)
[System.IO.File]::WriteAllText($GradleFile, $Text, [System.Text.UTF8Encoding]::new($false))

Write-Host "Building Nexatech Messages $NewName (versionCode $NewCode)..."

Push-Location $AndroidDir
try {
    & .\gradlew.bat assembleRelease bundleRelease --no-daemon --max-workers=1 --console=plain "-Dorg.gradle.jvmargs=-Xms128m -Xmx512m -Xss512k -XX:MaxMetaspaceSize=256m -XX:ReservedCodeCacheSize=64m -XX:TieredStopAtLevel=1 -XX:CICompilerCount=1 -XX:ActiveProcessorCount=1 -XX:+UseSerialGC"
    if ($LASTEXITCODE -ne 0) { throw "Gradle release build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

$BuiltAab = Join-Path $AndroidDir 'app\build\outputs\bundle\release\app-release.aab'
if (-not (Test-Path $BuiltAab)) { throw 'Release AAB was not produced' }
$BuiltApk = Join-Path $AndroidDir 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $BuiltApk)) { throw 'Release APK was not produced' }

$Downloads = Join-Path $Project 'downloads'
New-Item -ItemType Directory -Force -Path $Downloads | Out-Null
$DestAab = Join-Path $Downloads "Nexatech-Messages-$NewName-code$NewCode.aab"
$DestApk = Join-Path $Downloads 'Nexatech-Messages.apk'
Copy-Item -LiteralPath $BuiltAab -Destination $DestAab -Force
Copy-Item -LiteralPath $BuiltApk -Destination $DestApk -Force

$Verify = & (Join-Path $Jdk 'bin\jarsigner.exe') -verify $DestAab 2>&1
if (($Verify | Out-String) -notmatch 'jar verified') { throw 'AAB signature verification failed' }

$BuildTools = Get-ChildItem (Join-Path $Sdk 'build-tools') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$ApkSigner = Join-Path $BuildTools.FullName 'apksigner.bat'
$ApkVerify = & $ApkSigner verify --verbose $DestApk 2>&1
if (($ApkVerify | Out-String) -notmatch 'Verifies') { throw 'APK signature verification failed' }

$AabHash = Get-FileHash -LiteralPath $DestAab -Algorithm SHA256
$ApkHash = Get-FileHash -LiteralPath $DestApk -Algorithm SHA256
Write-Host "AAB: $DestAab"
Write-Host "AAB SHA256: $($AabHash.Hash)"
Write-Host "APK: $DestApk"
Write-Host "APK SHA256: $($ApkHash.Hash)"
Write-Host 'Upload the AAB in Play Console. Increase the version code for every future upload.'

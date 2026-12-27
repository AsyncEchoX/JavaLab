# Run only on a disposable Windows build machine. Use separate profiles for both packages.
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
if (!$IsWindows -or !$env:RUNNER_TEMP) { throw "Windows runner required" }
$work = Join-Path $env:RUNNER_TEMP ("JavaLab 验证 " + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $work | Out-Null

function Invoke-VerifiedProcess([string] $Binary, [string] $Arguments, [int] $LimitSeconds) {
    $process = Start-Process -FilePath $Binary -ArgumentList $Arguments -PassThru
    if (!$process.WaitForExit(1000 * $LimitSeconds)) {
        $process.Kill($true)
        throw "$Binary timed out"
    }
    if ($process.ExitCode -ne 0) { throw "$Binary exited with code $($process.ExitCode)" }
}

function Test-JavaLab([string] $Folder, [string] $Variant) {
    $env:JAVALAB_SMOKE_DIR = Join-Path (Get-Location) "artifacts/windows-$Variant"
    $log = Join-Path $env:JAVALAB_SMOKE_DIR "startup.log"
    $executable = Join-Path $Folder "JavaLab.exe"
    if (!(Test-Path $executable)) { throw "Application missing from $Folder" }
    foreach ($name in @("java","javac","javap","jcmd","jfr")) {
        if (!(Test-Path (Join-Path $Folder "resources/runtime/bin/$name.exe"))) { throw "Missing $name" }
    }
    foreach ($dll in @("java.dll","jli.dll","server/jvm.dll")) {
        if (!(Test-Path (Join-Path $Folder "resources/runtime/bin/$dll"))) { throw "Missing $dll" }
    }
    # Verify that a computer with no configured Java can use the shipped runtime.
    $jdk = $env:JAVA_HOME
    $oldPath = $env:Path
    try {
        $env:JAVA_HOME = Join-Path $work "absent-jdk"
        $env:Path = "$env:WINDIR\System32;$env:WINDIR"
        Invoke-VerifiedProcess $executable "--smoke-test" 140
        $summary = Get-Content (Join-Path $env:JAVALAB_SMOKE_DIR "smoke.json") -Raw | ConvertFrom-Json
        if ($summary.platform -ne "win32" -or $summary.arch -ne "x64" -or !$summary.cas -or !$summary.pool) {
            throw "Unexpected platform or experiment results"
        }
        if ($summary.workerOS -notlike "Windows*" -or $summary.bytecodeResult -ne 42 -or $summary.jfrRows -lt 1 -or $summary.gcRows -lt 1) {
            throw "Unexpected packaged JVM results"
        }
        if (!(Test-Path (Join-Path $env:JAVALAB_SMOKE_DIR "desktop.png"))) { throw "Missing screenshot" }
        if (!(Select-String -Path $log -Pattern "JAVALAB_DESKTOP_SMOKE_OK" -Quiet)) { throw "Missing completion signal" }
        if (!(Select-String -Path $log -Pattern "JAVALAB_NOTEBOOK_FLUSH_OK" -Quiet)) { throw "Missing final notebook write" }
        Write-Host "JavaLab $Variant passed on $([System.Environment]::OSVersion.VersionString)"
    } finally {
        $env:Path = $oldPath
        $env:JAVA_HOME = $jdk
        if (Test-Path $log) { Get-Content $log -Tail 30 }
    }
}

$portable = Join-Path $work "便携版"
$installed = Join-Path $work "安装版"
[IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path "release/JavaLab-Portable-x64.zip").Path, $portable)
Test-JavaLab $portable "portable"
# NSIS requires /D to be the final, unquoted argument including any spaces.
Invoke-VerifiedProcess (Resolve-Path "release/JavaLab-Setup-x64.exe").Path "/S /D=$installed" 180
Test-JavaLab $installed "installed"

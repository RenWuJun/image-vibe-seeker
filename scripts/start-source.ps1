param([Parameter(ValueFromRemainingArguments=$true)][string[]]$AppArguments)
$ErrorActionPreference = 'Stop'
try {
    Set-Location (Split-Path $PSScriptRoot -Parent)
    $machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($machine -ne 'AMD64') { throw 'The Windows source launcher currently supports x64 PCs only.' }
    $record = ((Get-Content -LiteralPath 'scripts/source-node.tsv' | Where-Object { $_ -match '^win32 x64 ' }) -split '\s+')
    $version = $record[2]; $archive = $record[3]; $digest = $record[4]
    $runtime = Join-Path (Get-Location) '.source-runtime'
    $nodeDirectory = Join-Path $runtime "node-v$version-win-x64"
    $node = Join-Path $nodeDirectory 'node.exe'
    New-Item -ItemType Directory -Force -Path $runtime | Out-Null
    if (!(Test-Path -LiteralPath $node)) {
        $stage = Join-Path $runtime ('node-download.' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $stage | Out-Null
        try {
            Write-Host "Preparing Image Vibe Seeker: downloading Node.js $version..."
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            $zip = Join-Path $stage $archive
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$version/$archive" -OutFile $zip -TimeoutSec 900
            if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $digest) { throw 'Node download checksum mismatch. Please retry.' }
            Expand-Archive -LiteralPath $zip -DestinationPath $stage
            if (!(Test-Path -LiteralPath $nodeDirectory)) { Move-Item -LiteralPath (Join-Path $stage "node-v$version-win-x64") -Destination $runtime }
        } finally { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
    & $node 'scripts/start-source.cjs' @AppArguments
    exit $LASTEXITCODE
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

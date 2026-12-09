[CmdletBinding()]
param(
    [ValidateSet('Menu','Shell','Admin','Monitor','Status','Download','Update','Stop','Start','Remove')]
    [string]$Action = 'Menu',
    [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
if (!$ConfigPath) { $ConfigPath = Join-Path $PSScriptRoot 'vps-config.psd1' }
if (!(Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'vps-config.example.psd1') -Destination $ConfigPath
    Write-Host "Fill in $ConfigPath, then run the launcher again."
    Start-Process notepad.exe -ArgumentList ('"' + $ConfigPath + '"')
    return
}
$config = Import-PowerShellDataFile -LiteralPath $ConfigPath
if ($config.HostName -eq 'YOUR_VPS_IP_OR_HOSTNAME' -or $config.HostName -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$' -or
    $config.UserName -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*$') {
    throw 'Set HostName and UserName in vps-config.psd1. Use an IPv4 address, DNS name or SSH host alias.'
}
foreach ($field in 'SshPort','AdminPort') {
    if ($config[$field] -isnot [int] -or $config[$field] -lt 1 -or $config[$field] -gt 65535) {
        throw "Set $field to a numeric port."
    }
}

$identity = @()
if ($config.IdentityFile) {
    $keyFile = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($config.IdentityFile)
    if (!(Test-Path -LiteralPath $keyFile -PathType Leaf)) {
        throw 'Set IdentityFile to your private key path, or leave it empty for password or SSH-agent login.'
    }
    $identity = @('-i', $keyFile)
}
$destination = "$($config.UserName)@$($config.HostName)"
$sshOptions = @('-p', "$($config.SshPort)", '-o', 'ConnectTimeout=15') + $identity
$scpOptions = @('-P', "$($config.SshPort)", '-o', 'ConnectTimeout=15') + $identity
$backupRoot = $config.BackupDirectory
if (!$backupRoot) { $backupRoot = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'PaperDeskBackups' }
$backupRoot = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($backupRoot)
$dataDir = '/opt/nifty-paper-desk/desk-data'

function Invoke-DeskRemote([string]$Script, [string]$RemoteArgs = '') {
    # Encode the script so Windows and SSH preserve the shell quoting and line endings.
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Script -replace "\r") + "`n"))
    & ssh.exe @sshOptions -T $destination "printf '%s' '$encoded' | base64 -d | bash -s -- $RemoteArgs"
    if ($LASTEXITCODE -ne 0) { throw "VPS command failed (exit $LASTEXITCODE)." }
}

function Invoke-DeskProject([string]$Script) {
    Invoke-DeskRemote ("set -euo pipefail`ncd /opt/nifty-paper-desk`n" + $Script)
}

function Copy-FromVps([string]$RemotePath, [string]$LocalPath, [switch]$Recursive) {
    $options = $scpOptions
    if ($Recursive) { $options += '-r' }
    & scp.exe @options "${destination}:${RemotePath}" $LocalPath
    if ($LASTEXITCODE -ne 0) { throw "Download failed (exit $LASTEXITCODE). Check $RemotePath." }
}

function Save-DeskRecords {
    $day = (Read-Host 'Session date (YYYY-MM-DD), or Enter for all sessions').Trim()
    $parsedDay = [datetime]::MinValue
    if ($day -and ($day -notmatch '^\d{4}-\d{2}-\d{2}$' -or
        ![datetime]::TryParseExact($day, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::None, [ref]$parsedDay))) {
        throw 'Enter a valid YYYY-MM-DD session date.'
    }
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $batch = if ($day) { "$day-$timestamp" } else { "all-$timestamp" }
    $folder = Join-Path $backupRoot $batch

    $list = @'
set -euo pipefail
base=/opt/nifty-paper-desk/desk-data
test -d "$base"
day="${1:-}"
for kind in logs orders ticks; do
    candidate="$base/$kind${day:+/$day}"
    if [ -d "$candidate" ]; then printf '%s\n' "$kind"; fi
done
'@
    $available = @(Invoke-DeskRemote $list "'$day'")
    if (!$available.Count) { Write-Host 'No matching folders exist on the VPS.'; return }
    foreach ($kind in $available) {
        if ($kind -notin 'logs','orders','ticks') { throw 'Unexpected VPS archive listing.' }
        $remotePath = "$dataDir/$kind"
        if ($day) {
            $typeFolder = Join-Path $folder $kind
            New-Item -ItemType Directory -Force -Path $typeFolder | Out-Null
            Copy-FromVps "$remotePath/$day" $typeFolder -Recursive
        } else {
            New-Item -ItemType Directory -Force -Path $folder | Out-Null
            Copy-FromVps $remotePath $folder -Recursive
        }
    }
    Write-Host "Records copied to $folder"
}

function Remove-DeskDeployment {
    $expected = "REMOVE $($config.HostName)"
    Write-Host "This stops Paper Desk on $destination, downloads a verified backup, and deletes its VPS deployment and data."
    Write-Host 'The backup includes paper state and dated records. It excludes token files and credentials.'
    if ((Read-Host "Type $expected to continue") -cne $expected) {
        Write-Host 'Cancelled. No VPS changes made.'
        return
    }

    $remove = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'remove-vps.sh') -Raw
    $result = @(Invoke-DeskRemote $remove 'backup')
    if ($result.Count -ne 2 -or $result[0] -notmatch '^/tmp/nifty-paper-desk-removal\.[A-Za-z0-9]{10}$' -or
        $result[1] -notmatch '^[A-Fa-f0-9]{64}$') {
        throw 'Unexpected backup result. Project files have not been removed.'
    }

    $backupTemp = $result[0]
    $folder = Join-Path $backupRoot ('removal-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
    New-Item -ItemType Directory -Path $folder | Out-Null
    $archive = Join-Path $folder 'records.tar.gz'
    Copy-FromVps "$backupTemp/records.tar.gz" $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $result[1]) {
        throw 'Backup checksum failed. Project files have not been removed.'
    }
    Write-Host "Verified backup saved to $archive"
    Invoke-DeskRemote $remove "remove '$backupTemp'"
    Write-Host 'Paper Desk deployment removed. The local backup and Docker image were retained.'
}

if ($Action -eq 'Menu') {
    Write-Host @'
1. Open VPS SSH shell
2. Open admin tunnel
3. Open phone monitor
4. Check VPS status and logs
5. Download logs, orders and ticks
6. Pull and deploy updates
7. Stop Paper Desk and ngrok
8. Start Paper Desk and ngrok
'@
    $actions = @{ '1'='Shell'; '2'='Admin'; '3'='Monitor'; '4'='Status'; '5'='Download';
                  '6'='Update'; '7'='Stop'; '8'='Start' }
    $selection = Read-Host 'Choose 1-8, or 0 to exit'
    if (!$actions.ContainsKey($selection)) { return }
    $Action = $actions[$selection]
}

switch ($Action) {
    'Shell' { & ssh.exe @sshOptions $destination }
    'Admin' {
        $port = $config.AdminPort
        Write-Host "Open http://127.0.0.1:$port. Keep this tunnel open while using admin."
        & ssh.exe @sshOptions -N -o ExitOnForwardFailure=yes -L "127.0.0.1:${port}:127.0.0.1:$port" $destination
    }
    'Monitor' {
        $address = $null
        if (![uri]::TryCreate($config.MonitorUrl, [UriKind]::Absolute, [ref]$address) -or
            $address.Scheme -ne 'https' -or $address.UserInfo -or $address.Host -eq 'your-assigned-ngrok-domain') {
            throw 'Set MonitorUrl to your HTTPS monitoring URL without credentials.'
        }
        Start-Process $address.AbsoluteUri
    }
    'Status' {
        Invoke-DeskProject @'
docker compose -p nifty-paper-desk ps
docker compose -p nifty-paper-desk logs --tail=30 paper-desk
systemctl status nifty-paper-ngrok.service --no-pager || true
du -sh desk-data
'@
    }
    'Download' { Save-DeskRecords }
    'Update' {
        Invoke-DeskProject @'
git pull --ff-only origin main
docker compose -p nifty-paper-desk config --quiet
docker compose -p nifty-paper-desk up -d --build
docker compose -p nifty-paper-desk ps
'@
    }
    'Stop' {
        Invoke-DeskProject @'
systemctl stop nifty-paper-ngrok.service
docker compose -p nifty-paper-desk stop
'@
    }
    'Start' {
        Invoke-DeskProject @'
docker compose -p nifty-paper-desk start
systemctl start nifty-paper-ngrok.service
'@
    }
    'Remove' { Remove-DeskDeployment }
}

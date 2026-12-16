param(
  [Parameter(Mandatory)][Guid]$CompanyId,
  [Parameter(Mandatory)][string]$ArchiveRoot,
  [Parameter(Mandatory)][string]$ProtectedPasswordPath,
  [Parameter(Mandatory)][string]$Certificate,
  [Parameter(Mandatory)][ValidatePattern('^eva_inv_archive_[a-z0-9_]+(?:\.[a-z0-9]+)?$')][string]$DatabaseUser,
  [Parameter(Mandatory)][PSCredential]$TaskCredential,
  [string]$Psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
)

$ErrorActionPreference='Stop'
if ($TaskCredential.UserName -ne [Security.Principal.WindowsIdentity]::GetCurrent().Name) {
  throw 'Run registration as the task identity that owns the DPAPI-protected database credential'
}
$worker=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'eva-archive-inventory-staging.ps1')).ProviderPath
$secret=(Resolve-Path -LiteralPath $ProtectedPasswordPath).ProviderPath
$certificatePath=(Resolve-Path -LiteralPath $Certificate).ProviderPath
$psqlPath=(Resolve-Path -LiteralPath $Psql).ProviderPath
$archivePath=(Resolve-Path -LiteralPath $ArchiveRoot).ProviderPath
$protected=Import-Clixml -LiteralPath $secret
if($protected -isnot [Security.SecureString]){throw 'Expected a Windows-protected SecureString'}
$protected.Dispose()

# The task runs under the same Windows identity that owns the DPAPI-protected
# credential. Verify access and run a bounded pass before scheduling.
$env:PGHOST='aws-2-us-east-1.pooler.supabase.com'
$env:PGUSER=$DatabaseUser
$env:PGDATABASE='postgres'
$env:PGSSLMODE='verify-full'
$env:PGSSLROOTCERT=$certificatePath
& $worker -CompanyId $CompanyId -ArchiveRoot $archivePath -Psql $psqlPath -ProtectedPasswordPath $secret

function Literal([string]$value){ "'" + $value.Replace("'","''") + "'" }
$command=@'
$ErrorActionPreference='Stop'
$env:PGHOST='aws-2-us-east-1.pooler.supabase.com'
$env:PGUSER={6}
$env:PGDATABASE='postgres'
$env:PGSSLMODE='verify-full'
$env:PGSSLROOTCERT={0}
& {1} -CompanyId '{2}' -ArchiveRoot {3} -Psql {4} -ProtectedPasswordPath {5}
'@ -f (Literal $certificatePath),(Literal $worker),$CompanyId,(Literal $archivePath),(Literal $psqlPath),(Literal $secret),(Literal $DatabaseUser)
$encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$action=New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument "-NoProfile -NonInteractive -EncodedCommand $encoded"
$trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -StartWhenAvailable
Register-ScheduledTask -TaskName "EVA Inventory Archive $CompanyId" -Action $action -Trigger $trigger -Settings $settings -User $TaskCredential.UserName -Password $TaskCredential.GetNetworkCredential().Password -RunLevel Limited

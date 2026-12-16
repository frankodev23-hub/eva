param(
  [Parameter(Mandatory)][Guid]$CompanyId,
  [Parameter(Mandatory)][string]$ArchiveRoot,
  [string]$ProtectedPasswordPath,
  [string]$Psql = 'psql'
)

# Run as a dedicated scheduled account. libpq supplies the authenticated
# connection and certificate using the account's private configuration.
$ErrorActionPreference='Stop'
if ($env:PGSSLMODE -ne 'verify-full') { throw 'PGSSLMODE must be verify-full' }
$env:PGCONNECT_TIMEOUT='12'
$env:PGOPTIONS='-c statement_timeout=15000 -c lock_timeout=1500'
$opts=@('-X','-w','-qAt','-v','ON_ERROR_STOP=1')
$archiveDir=Join-Path $ArchiveRoot $CompanyId.ToString()
function Log($message) { Write-Output ([string]$message) }
function Sql($query){
  $value=& $psql @opts -c $query
  if($LASTEXITCODE){throw 'PostgreSQL query failed'}
  return $value
}
function Sha([byte[]]$bytes){
  $sha=[Security.Cryptography.SHA256]::Create()
  try {return [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','').ToLowerInvariant()} finally{$sha.Dispose()}
}
$mutex=[Threading.Mutex]::new($false,"EVA.InventoryArchive.$CompanyId")
$locked=$false
try {
  try { $locked=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked=$true }
  if(!$locked){ Log 'archive_already_running'; return }
  if($ProtectedPasswordPath){
    $password=Import-Clixml -LiteralPath $ProtectedPasswordPath
    if($password -isnot [Security.SecureString]){ throw 'Expected a Windows-protected SecureString' }
    try { $env:PGPASSWORD=[Net.NetworkCredential]::new('', $password).Password }
    finally { $password.Dispose() }
  }
  $c=$CompanyId.ToString()
  $walStart=[long](Sql "select eva_archive.wal_bytes('$c')")
  Log "wal_baseline=$walStart"
  $disk=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($archiveDir))
  if($disk.AvailableFreeSpace -lt 1GB){throw 'Insufficient local disk space for protected backups'}
  New-Item -ItemType Directory -Path $archiveDir -Force | Out-Null
  $runs=Sql "select eva_archive.candidates('$c')"
  $total=0
  foreach($run in $runs){
    $wal=[long](Sql "select eva_archive.wal_bytes('$c')")
    if($wal -gt 768MB -or $wal-$walStart -gt 320MB){Log "wal_budget_stopped=$wal";break}
    $parts=$run -split '\|'
    $id=$parts[0]
    if($id -notmatch '^[0-9a-f-]{36}$' -or $parts[1] -notmatch '^\d+$'){throw 'Invalid candidate metadata'}
    $expected=[int]$parts[1]
    $raw=Join-Path $archiveDir "$id.pending"
    $zip=Join-Path $archiveDir "$id.hex.gz"
    if(!(Test-Path -LiteralPath $zip)){
    & $psql @opts -o $raw -c "select eva_archive.export_rows('$c','$id');"
    if($LASTEXITCODE){throw 'Inventory archive export failed'}
    $lines=[IO.File]::ReadAllLines($raw)
    if($lines.Length -ne $expected){Log "archive_count_mismatch run=$id expected=$expected rows=$($lines.Length)"; continue}
    if($lines.Where({$_ -notmatch '^(?:[0-9a-f]{2})+$'},'First').Count){throw 'Archive includes an invalid row'}
    $bytes=[Text.Encoding]::UTF8.GetBytes(($lines -join [char]10)+[char]10)
    $digest=Sha $bytes
    $pendingZip="$zip.pending"
    $out=[IO.File]::Open($pendingZip,[IO.FileMode]::Create)
    $gz=[IO.Compression.GZipStream]::new($out,[IO.Compression.CompressionLevel]::Optimal)
    try{$gz.Write($bytes,0,$bytes.Length)}finally{$gz.Dispose();$out.Dispose()}
    Move-Item -LiteralPath $pendingZip -Destination $zip
    } else { $digest=$null }
    $in=[IO.File]::OpenRead($zip); $gz=[IO.Compression.GZipStream]::new($in,[IO.Compression.CompressionMode]::Decompress)
    $sha=[Security.Cryptography.SHA256]::Create()
    try{$verified=[BitConverter]::ToString($sha.ComputeHash($gz)).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose();$gz.Dispose();$in.Dispose()}
    if($digest -and $digest -ne $verified){throw 'Compressed backup verification failed'}
    $digest=$verified
    Log "archive_verified run=$id rows=$expected sha256=$digest file=$zip"
    $deleted=& $psql @opts -c "select eva_archive.retire('$c','$id','$digest');"
    if($LASTEXITCODE){Log "cleanup_failed run=$id"; continue}
    if($deleted -notmatch '^\d+$'){throw 'Unexpected cleanup result'}
    $total+=[int]$deleted
    Log "cleanup_run=$id rows=$deleted"
    if(Test-Path -LiteralPath $raw){Remove-Item -LiteralPath $raw}
  }
  Log "total_removed=$total"
} finally {
  if($ProtectedPasswordPath){ Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
  if($locked){ $mutex.ReleaseMutex() }
  $mutex.Dispose()
}

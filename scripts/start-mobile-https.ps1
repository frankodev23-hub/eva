param(
    [Parameter(Mandatory = $true)]
    [string]$LanIp
)

$ErrorActionPreference = 'Stop'
$Address = $null
if (-not [System.Net.IPAddress]::TryParse($LanIp, [ref]$Address) -or
    $Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
    throw 'Indica la dirección IPv4 de tu PC, por ejemplo 192.168.1.12.'
}
if (-not (Get-Command mkcert -ErrorAction SilentlyContinue)) {
    throw 'Instala mkcert con winget install --id FiloSottile.mkcert -e y vuelve a abrir PowerShell.'
}

$PreviousMobileHost = $env:EVA_MOBILE_HOST
$PreviousApiUrl = $env:NEXT_PUBLIC_EVA_API_URL
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $CertificateDir = Join-Path $env:LOCALAPPDATA "EVA\mobile-https\$LanIp"
    New-Item -ItemType Directory -Path $CertificateDir -Force | Out-Null
    $Certificate = Join-Path $CertificateDir 'eva.pem'
    $PrivateKey = Join-Path $CertificateDir 'eva-key.pem'
    mkcert -cert-file $Certificate -key-file $PrivateKey $LanIp localhost 127.0.0.1
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar el certificado local de EVA.' }

    $CaDirectory = (mkcert -CAROOT | Select-Object -Last 1).Trim()
    $MobileCa = Join-Path $CertificateDir 'EVA-RootCA.cer'
    certutil.exe -f -decode (Join-Path $CaDirectory 'rootCA.pem') $MobileCa | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo exportar el certificado raíz público.' }

    $env:EVA_MOBILE_HOST = $LanIp
    $env:NEXT_PUBLIC_EVA_API_URL = '/eva-api'
    Write-Host "Abre https://${LanIp}:3000/employee desde el teléfono."
    Write-Host "Instala en el teléfono únicamente este certificado público: $MobileCa"
    npm run dev -- --hostname 0.0.0.0 --port 3000 --experimental-https --experimental-https-key $PrivateKey --experimental-https-cert $Certificate
    if ($LASTEXITCODE -ne 0) { throw 'Next.js no pudo iniciar en HTTPS.' }
} finally {
    $env:EVA_MOBILE_HOST = $PreviousMobileHost
    $env:NEXT_PUBLIC_EVA_API_URL = $PreviousApiUrl
    Pop-Location
}

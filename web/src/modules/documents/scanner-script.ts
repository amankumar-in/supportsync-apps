// A small program for the computer beside the scanner (Windows PowerShell, on every Windows computer). It watches the folder the scanner
// saves to and hands each finished file in. Sent files go to a subfolder, so nothing is sent twice and nothing is lost.
const SCRIPT = `# Watches a scanner's folder and sends each file to the Unfiled queue.
# Start it:  powershell -ExecutionPolicy Bypass -File .\\send-scans.ps1 -Folder "C:\\Scans"
# To run it by itself, add that line to Windows Task Scheduler with the trigger "At log on".
param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
$Address = '__ADDRESS__'
$KeyFile = Join-Path $env:APPDATA 'send-scans.key'
$Types = '.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Net.Http

if (-not (Test-Path -LiteralPath $Folder)) { throw "The folder $Folder does not exist." }
# The key is asked for once and kept encrypted for this Windows user only.
if (-not (Test-Path -LiteralPath $KeyFile)) { Read-Host 'Key' -AsSecureString | ConvertFrom-SecureString | Set-Content -LiteralPath $KeyFile }
$Secure = Get-Content -LiteralPath $KeyFile | ConvertTo-SecureString
$Key = (New-Object Net.NetworkCredential('', $Secure)).Password
$Sent = Join-Path $Folder 'Sent'
$Refused = Join-Path $Folder 'Not sent'
New-Item -ItemType Directory -Force -Path $Sent, $Refused | Out-Null
$Client = New-Object System.Net.Http.HttpClient
$Client.Timeout = [TimeSpan]::FromMinutes(5)
$Client.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Key)

function Move-Scan($File, $To) {
  $Name = $File.Name
  if (Test-Path -LiteralPath (Join-Path $To $Name)) { $Name = '{0} {1:yyyyMMdd-HHmmss}{2}' -f $File.BaseName, (Get-Date), $File.Extension }
  Move-Item -LiteralPath $File.FullName -Destination (Join-Path $To $Name)
}

Write-Host "Watching $Folder"
while ($true) {
  Get-ChildItem -LiteralPath $Folder -File | Where-Object { $Types -contains $_.Extension.ToLower() -and $_.Length -gt 0 -and $_.LastWriteTime -lt (Get-Date).AddSeconds(-10) } | ForEach-Object {
    $File = $_
    # While the scanner is still writing, the file cannot be opened. It is tried again in the next round.
    try { $Bytes = [IO.File]::ReadAllBytes($File.FullName) } catch { return }
    $Form = New-Object System.Net.Http.MultipartFormDataContent
    $Part = New-Object System.Net.Http.ByteArrayContent(, $Bytes)
    $Form.Add($Part, 'file', $File.Name)
    try {
      $Answer = $Client.PostAsync($Address, $Form).Result
      $Status = [int]$Answer.StatusCode
      if ($Answer.IsSuccessStatusCode) { Move-Scan $File $Sent; Write-Host "Sent $($File.Name)" }
      elseif ($Status -eq 401) { Remove-Item -LiteralPath $KeyFile; throw 'The key does not work anymore. Start this again and enter a new key.' }
      elseif ($Status -eq 400 -or $Status -eq 413) { Move-Scan $File $Refused; Write-Warning "Not accepted: $($File.Name)" }
      else { Write-Warning "The server answered $Status. $($File.Name) is tried again." }
    } catch [AggregateException] { Write-Warning "No connection. $($File.Name) is tried again." }
    finally { $Form.Dispose() }
  }
  Start-Sleep -Seconds 15
}
`;
export const scannerScript = (address: string) => SCRIPT.replace('__ADDRESS__', address).replace(/\n/g, '\r\n');

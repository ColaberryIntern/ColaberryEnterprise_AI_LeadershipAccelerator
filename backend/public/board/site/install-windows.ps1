# SYNAPSE School starter installer for Windows (SE2.2, CC-20261205-sch1).
# Installs what the Forward Deployed AI Engineer Accelerator needs: VS Code, Git, Node, Claude Code and SYNAPSE, and
# makes the lab folder Documents\Colaberry Labs. Safe to run again: every step checks first and says
# "already installed" when there is nothing to do. Nothing is removed or upgraded.
#
#   powershell -ExecutionPolicy Bypass -File install-windows.ps1            install what is missing
#   powershell -ExecutionPolicy Bypass -File install-windows.ps1 -DryRun    say what it would do, change nothing
#
# Uses winget (built into Windows 10 and 11) for VS Code, Git and Node. Failure: each step reports its own result;
# the script ends with exit code 1 when any step failed.
param([switch]$DryRun)
$ErrorActionPreference = 'Continue'

$Base = if ($env:COLABERRY_BASE) { $env:COLABERRY_BASE } else { 'https://enterprise.colaberry.ai' }
$Labs = if ($env:COLABERRY_LABS_DIR) { $env:COLABERRY_LABS_DIR } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Colaberry Labs' }
$VsixUrl = "$Base/api/board/download/tab-board-school.vsix/"
$script:Failed = $false

function Test-Have([string]$Name) { [bool](Get-Command $Name -ErrorAction SilentlyContinue) }
function Write-Step([string]$Step, [string]$Text) { Write-Output ('{0,-16} {1}' -f $Step, $Text) }
function Update-SessionPath { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

function Install-WithWinget([string]$Step, [string]$Probe, [string]$Id) {
  if (Test-Have $Probe) { Write-Step $Step 'already installed'; return }
  if ($DryRun) { Write-Step $Step "would run: winget install --id $Id"; return }
  if (-not (Test-Have 'winget')) { Write-Step $Step 'missing: install "App Installer" from the Microsoft Store, then run this again'; $script:Failed = $true; return }
  winget install --id $Id --exact --silent --accept-package-agreements --accept-source-agreements | Out-Null
  Update-SessionPath
  if (Test-Have $Probe) { Write-Step $Step 'installed' } else { Write-Step $Step 'FAILED'; $script:Failed = $true }
}

Install-WithWinget 'VS Code' 'code' 'Microsoft.VisualStudioCode'
Install-WithWinget 'Git' 'git' 'Git.Git'
Install-WithWinget 'Node' 'node' 'OpenJS.NodeJS.LTS'

$Step = 'Claude Code'
$nativeClaude = Join-Path $HOME '.local\bin\claude.exe' # Claude Code's own installer puts it here, often off PATH
if ((Test-Have 'claude') -or (Test-Path -LiteralPath $nativeClaude)) { Write-Step $Step 'already installed' }
elseif ($DryRun) { Write-Step $Step 'would run: npm install -g @anthropic-ai/claude-code' }
elseif (-not (Test-Have 'npm')) { Write-Step $Step 'needs Node first'; $script:Failed = $true }
else {
  npm install -g @anthropic-ai/claude-code | Out-Null
  Update-SessionPath
  if (Test-Have 'claude') { Write-Step $Step 'installed' } else { Write-Step $Step 'FAILED'; $script:Failed = $true }
}

$Step = 'SYNAPSE'
$hasExt = (Test-Have 'code') -and ((code --list-extensions 2>$null) -match '^ali-local\.tab-board$')
if ($hasExt) { Write-Step $Step 'already installed' }
elseif ($DryRun) { Write-Step $Step "would download $VsixUrl and install it in VS Code" }
elseif (-not (Test-Have 'code')) { Write-Step $Step 'needs VS Code first'; $script:Failed = $true }
else {
  $File = Join-Path ([IO.Path]::GetTempPath()) 'tab-board-school.vsix'
  try {
    $r = Invoke-WebRequest -Uri $VsixUrl -OutFile $File -PassThru -UseBasicParsing -TimeoutSec 120
    $want = [string]$r.Headers['X-Content-SHA256']
    $got = (Get-FileHash -Algorithm SHA256 $File).Hash.ToLower()
    if (-not ($want -and ($want -eq $got))) { Write-Step $Step 'FAILED: the download did not match its checksum'; $script:Failed = $true }
    else {
      code --install-extension $File | Out-Null
      if ($LASTEXITCODE -eq 0) { Write-Step $Step 'installed' } else { Write-Step $Step "FAILED: VS Code refused the extension (exit $LASTEXITCODE)"; $script:Failed = $true }
    }
  } catch { Write-Step $Step "FAILED: could not download $VsixUrl"; $script:Failed = $true }
  finally { Remove-Item -Force $File -ErrorAction SilentlyContinue }
}

$Step = 'Lab folder'
if (Test-Path -LiteralPath $Labs -PathType Container) { Write-Step $Step "already there: $Labs" }
elseif ($DryRun) { Write-Step $Step "would make: $Labs" }
else {
  try { New-Item -ItemType Directory -Path $Labs -ErrorAction Stop | Out-Null; Write-Step $Step "made: $Labs" }
  catch { Write-Step $Step "FAILED: could not make $Labs ($($_.Exception.Message))"; $script:Failed = $true }
}

if ($script:Failed) { Write-Output 'Some steps need you: see above.'; exit 1 }
Write-Output 'Done. Open VS Code and click SYNAPSE in the left bar to sign in.'
exit 0

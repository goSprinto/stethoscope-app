# Prints the raw output of every command the agent runs to work out the screen
# lock time on Windows, plus a few extra reads we need to check the logic.
# Read-only: it changes no setting. It writes one text file to %TEMP%.
#
# Run it as yourself in a normal (not "Run as administrator") PowerShell,
# because the agent runs unelevated too:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-screen-lock-probe.ps1
#
# If scripts are blocked on the PC, paste this whole file into a PowerShell
# window instead. It sticks to plain cmdlets and arrays so that it also runs
# under Constrained Language Mode, as on WDAC/AppLocker-managed PCs.
#
# The "agent:" sections must stay in step with src/sources/win32/screen-lock.sh
# and the Win32_Desktop query in src/lib/win32Batch.js. User and computer
# names are left out on purpose: the output is meant to be posted on the PR.

$ErrorActionPreference = 'Continue'
$script:out = @()

function Add($line) { $script:out += $line }

function Section($id, $label) {
  Add ''
  Add "##### $id #####"
  if ($label) { Add "# $label" }
}

function Exec($exe, [string[]]$argList) {
  Add "`$ $exe $($argList -join ' ')"
  $text = & $exe @argList 2>&1 | Out-String
  Add "exit: $LASTEXITCODE"
  Add $text.TrimEnd()
}

function Run($id, $label, $exe, [string[]]$argList) {
  Section $id $label
  Exec $exe $argList
}

function Cim($id, $label, $class, [string[]]$props) {
  Section $id $label
  try {
    $rows = @(Get-CimInstance $class -ErrorAction Stop)
    if ($rows.Count -eq 0) { Add '(no instances)' }
    foreach ($row in $rows) {
      Add ($row | Select-Object -Property $props | Format-List | Out-String).TrimEnd()
    }
  } catch {
    Add "error: $($_.Exception.Message)"
  }
}

# --- context -------------------------------------------------------------

Section 'context'
Add 'probe: 1'
Add "languageMode: $($ExecutionContext.SessionState.LanguageMode)"
Add "culture: $((Get-Culture).Name)  uiCulture: $((Get-UICulture).Name)"
Add "elevated: $([bool](whoami /groups 2>$null | Select-String 'S-1-16-12288'))"
Cim 'context.os' '' Win32_OperatingSystem @('Caption', 'Version', 'BuildNumber', 'OSArchitecture', 'OSLanguage', 'MUILanguages')
Cim 'context.computer' 'PCSystemType 1 = desktop, 2 = mobile' Win32_ComputerSystem @('Manufacturer', 'Model', 'PCSystemType', 'PartOfDomain')
Cim 'context.enclosure' 'ChassisTypes 8-14 and 30-32 are portable' Win32_SystemEnclosure @('ChassisTypes')
Cim 'context.battery' '' Win32_Battery @('Name', 'BatteryStatus', 'Availability')

# --- what the agent runs ---------------------------------------------------

Section 'agent:screensaver' 'win32Batch.js: the Win32_Desktop row of the current user'
try {
  $me = "$env:USERDOMAIN\$env:USERNAME"
  $all = @(Get-CimInstance Win32_Desktop -ErrorAction Stop)
  $desk = $all | Where-Object { $_.Name -eq $me } | Select-Object -First 1
  $matched = 'exact'
  if (-not $desk) {
    $matched = 'by user name'
    $mine = @($all | Where-Object { $_.Name -like ('*\' + $env:USERNAME) })
    if ($mine.Count -eq 1) { $desk = $mine[0] }
  }
  Add "rows: $($all.Count)"
  if ($desk) {
    Add "matched: $matched"
    Add ($desk | Select-Object ScreenSaverActive, ScreenSaverSecure, ScreenSaverTimeout, ScreenSaverExecutable | Format-List | Out-String).TrimEnd()
  } else {
    Add 'matched: none'
  }
} catch {
  Add "error: $($_.Exception.Message)"
}

Run 'agent:lock.inactivity' 'Interactive logon: Machine inactivity limit' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System', '/v', 'InactivityTimeoutSecs')
Run 'agent:lock.desktopPolicy' 'screen saver Group Policy' 'reg' @('query', 'HKCU\Software\Policies\Microsoft\Windows\Control Panel\Desktop')
Run 'agent:lock.powerPolicy' 'power Group Policy' 'reg' @('query', 'HKLM\SOFTWARE\Policies\Microsoft\Power\PowerSettings', '/s')
Run 'agent:lock.videoIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_VIDEO', 'VIDEOIDLE')
Run 'agent:lock.standbyIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE')
Run 'agent:lock.consoleLock' 'compare with extra.consoleLockHidden: /query may leave hidden settings out' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_NONE', 'CONSOLELOCK')
Run 'agent:lock.sleepStates' '' 'powercfg' @('/a')
Run 'agent:lock.battery' 'laptop detection' 'reg' @('query', 'HKLM\SYSTEM\CurrentControlSet\Enum\ACPI\PNP0C0A')

# --- extra reads to check the logic ----------------------------------------

Run 'extra.consoleLockHidden' 'same setting, hidden ones included' 'powercfg' @('/qh', 'SCHEME_CURRENT', 'SUB_NONE', 'CONSOLELOCK')
Run 'extra.hibernateIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'HIBERNATEIDLE')
Run 'extra.activeScheme' '' 'powercfg' @('/getactivescheme')

Section 'extra.userDesktop' 'the user''s screen saver values, and DelayLockInterval ("If you''ve been away, when should Windows require you to sign in again?")'
foreach ($name in @('ScreenSaveActive', 'ScreenSaverIsSecure', 'ScreenSaveTimeOut', 'SCRNSAVE.EXE', 'DelayLockInterval')) {
  Exec 'reg' @('query', 'HKCU\Control Panel\Desktop', '/v', $name)
}

Run 'extra.systemPolicy' 'AllowDomainDelayLock and other logon policies' 'reg' @('query', 'HKLM\SOFTWARE\Policies\Microsoft\Windows\System')
Run 'extra.mdmDeviceLock' 'Intune DeviceLock CSP, e.g. MaxInactivityTimeDeviceLock' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\DeviceLock')
Run 'extra.mdmSecurityOptions' 'Intune LocalPoliciesSecurityOptions CSP' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\LocalPoliciesSecurityOptions')
Run 'extra.mdmPower' 'Intune Power CSP' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\Power')
Run 'extra.easPolicies' 'Exchange ActiveSync device policies' 'reg' @('query', 'HKLM\SYSTEM\CurrentControlSet\Control\EAS\Policies', '/s')

# --- write it out -----------------------------------------------------------

$file = Join-Path $env:TEMP 'screen-lock-probe.txt'
$script:out | Out-File -FilePath $file -Encoding utf8
$script:out
''
"Saved to $file. Please attach that file to the PR, or paste its contents."

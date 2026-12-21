<#
  Prepara una PC con Windows como kiosco táctil para /kiosco.
  Ejecutar en la PC del kiosco, en PowerShell como ADMINISTRADOR:

    powershell -ExecutionPolicy Bypass -File .\preparar-kiosco.ps1 -Url "https://fotos.icereyes.com.ar/kiosco"

  Para deshacer todo:
    powershell -ExecutionPolicy Bypass -File .\preparar-kiosco.ps1 -Deshacer

  Qué hace:
   - Desactiva los deslizamientos desde los bordes de la pantalla (panel de notificaciones,
     vista de tareas, barra superior de las apps).
   - Apaga las notificaciones y el centro de notificaciones.
   - Evita que la pantalla se apague o la PC se suspenda.
   - Bloquea en Chrome la traducción, contraseñas, autocompletar, notificaciones y herramientas
     de desarrollo (afecta a todo Chrome de esta PC; pensado para una PC dedicada al kiosco).
   - Crea un acceso en Inicio que abre Chrome en modo kiosco (sin barra de direcciones) al iniciar sesión.
  Reiniciar la PC al terminar.
#>
param(
  [string]$Url = "http://localhost:4000/kiosco",
  [switch]$Deshacer
)
$ErrorActionPreference = "Stop"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host "Abrí PowerShell como administrador y volvé a ejecutarlo." -ForegroundColor Red; exit 1 }

$edgeUI   = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\EdgeUI"
$explorer = "HKCU:\Software\Policies\Microsoft\Windows\Explorer"
$push     = "HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications"
$chrome   = "HKLM:\SOFTWARE\Policies\Google\Chrome"
$startup  = Join-Path ([Environment]::GetFolderPath("Startup")) "Kiosco fotos.lnk"

function Set-Value($path, $name, $value) {
  if (-not (Test-Path $path)) { New-Item -Path $path -Force | Out-Null }
  New-ItemProperty -Path $path -Name $name -Value $value -PropertyType DWord -Force | Out-Null
}

if ($Deshacer) {
  Remove-ItemProperty -Path $edgeUI -Name AllowEdgeSwipe -ErrorAction SilentlyContinue
  Remove-ItemProperty -Path $explorer -Name DisableNotificationCenter -ErrorAction SilentlyContinue
  Set-Value $push "ToastEnabled" 1
  foreach ($n in "TranslateEnabled","PasswordManagerEnabled","AutofillAddressEnabled","AutofillCreditCardEnabled",
                 "DefaultNotificationsSetting","DeveloperToolsAvailability","BrowserSignin","PromptForDownloadLocation") {
    Remove-ItemProperty -Path $chrome -Name $n -ErrorAction SilentlyContinue
  }
  if (Test-Path $startup) { Remove-Item $startup -Confirm:$false }
  powercfg /change monitor-timeout-ac 10; powercfg /change standby-timeout-ac 30
  Write-Host "Listo: se deshicieron los cambios. Reiniciá la PC." -ForegroundColor Green
  exit 0
}

# 1. Sin deslizar desde los bordes (notificaciones, vista de tareas, barra de la app)
Set-Value $edgeUI "AllowEdgeSwipe" 0

# 2. Sin notificaciones
Set-Value $explorer "DisableNotificationCenter" 1
Set-Value $push "ToastEnabled" 0

# 3. Pantalla siempre encendida (enchufada)
powercfg /change monitor-timeout-ac 0
powercfg /change standby-timeout-ac 0

# 4. Chrome sin ventanas emergentes ni herramientas
Set-Value $chrome "TranslateEnabled" 0
Set-Value $chrome "PasswordManagerEnabled" 0
Set-Value $chrome "AutofillAddressEnabled" 0
Set-Value $chrome "AutofillCreditCardEnabled" 0
Set-Value $chrome "DefaultNotificationsSetting" 2
Set-Value $chrome "DeveloperToolsAvailability" 2
Set-Value $chrome "BrowserSignin" 0
Set-Value $chrome "PromptForDownloadLocation" 0

# 5. Chrome en modo kiosco al iniciar sesión, con un perfil aparte
$exe = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
         "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
         "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { Write-Host "No encontré Chrome instalado. Instalalo y volvé a ejecutar." -ForegroundColor Red; exit 1 }

# Con http://IP el navegador no deja guardar las fotos para usarlas sin conexión (service worker);
# esta opción se lo permite solo para la dirección del kiosco
$origin = ([Uri]$Url).GetLeftPart([UriPartial]::Authority)
$secure = if ($origin -like "http://*" -and $origin -notmatch "localhost|127\.0\.0\.1") { "--unsafely-treat-insecure-origin-as-secure=$origin" } else { "" }

$flags = @(
  "--kiosk", $Url, $secure,
  "--user-data-dir=C:\KioscoFotos\chrome",
  "--no-first-run", "--noerrdialogs", "--disable-infobars", "--disable-session-crashed-bubble",
  "--disable-pinch", "--overscroll-history-navigation=0",
  "--disable-features=TranslateUI,OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation",
  "--check-for-update-interval=31536000"
) -join " "

$sh = (New-Object -ComObject WScript.Shell).CreateShortcut($startup)
$sh.TargetPath = $exe
$sh.Arguments = $flags
$sh.Save()

Write-Host "Listo. Reiniciá la PC: al iniciar sesión se abre el kiosco en $Url" -ForegroundColor Green
Write-Host "Para salir del kiosco: Alt+F4 con un teclado conectado."

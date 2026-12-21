# Fotos del evento – Reunión de Fin de Año

Servidor local para el evento: los fotógrafos suben fotos, un proyector las muestra con marco en vivo,
y los invitados buscan su foto en una pantalla táctil y la descargan escaneando un QR.

Funciona **sin internet**: solo hace falta que todos los dispositivos estén en el mismo Wi-Fi que la PC.

## Instalar (una sola vez, con internet)

```powershell
npm install
```

## Iniciar

```powershell
npm start
```

La consola muestra las direcciones. Ejemplo:

| Pantalla | Dirección | Uso |
|---|---|---|
| Menú | `http://IP:4000/` | Accesos a todo |
| Subir fotos | `/subir` | Celular o PC de los fotógrafos. Varias fotos a la vez, con reintento automático |
| Proyector | `/proyector` | Una foto a la vez, collage tipo bento o alternando. Las fotos nuevas salen primero |
| Kiosco táctil | `/kiosco` | Pensado para pantalla vertical. Filtro por hora, QR para descargar, protector de pantalla |
| Galería celular | `/fotos` | Lo mismo pero en el teléfono del invitado, descarga directa |
| Configuración | `/config` | Estilo, animaciones, collage, mensaje en pantalla, control remoto y ZIP con todas las fotos. Se aplica en vivo |

### Opciones (variables de entorno)

```powershell
$env:ADMIN_PIN="1234"; npm start          # pide PIN para subir, borrar y configurar
$env:PUBLIC_URL="http://192.168.1.50:4000"; npm start   # forzar la IP de los QR
```

Todo lo demás (nombre del evento, estilo, tiempos, etc.) se cambia desde `/config` y queda guardado en `uploads/config.json`.

## Consejos para el día del evento

- **IP fija**: si la PC cambia de IP, los QR dejan de servir. Revisá la IP que muestra la consola
  (o en el menú `/`) y que los celulares estén en ese Wi-Fi.
- **Proyector**: abrir `/proyector` y presionar **F** (pantalla completa). Teclas: Espacio pausa,
  ← → cambian foto, **Q** muestra un QR para que los invitados abran la galería en su celular.
  Estilos (en `/config`): **Elegante** (foto grande con adornos, título y logo en las esquinas),
  **Marco** (marco azul y dorado alrededor de la foto) o **Simple** (solo la foto).
- **Kiosco táctil**: abrir Chrome en modo kiosco para que no se pueda salir:
  ```powershell
  & "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --app=http://localhost:4000/kiosco
  ```
  (Alt+F4 para cerrarlo). Si nadie lo toca, vuelve al inicio y muestra un protector de pantalla con fotos.
  **Para blindarlo**: en la PC del kiosco, PowerShell como administrador:
  `powershell -ExecutionPolicy Bypass -File .\kiosco\preparar-kiosco.ps1 -Url "https://SUBDOMINIO/kiosco"`.
  Quita los gestos desde los bordes (panel de notificaciones, vista de tareas), las notificaciones,
  el apagado de pantalla y abre Chrome en modo kiosco al iniciar. `-Deshacer` lo revierte.
  Aún más cerrado: cuenta de Windows de **acceso asignado** (Configuración → Cuentas → Otros usuarios → Configurar un quiosco, con Edge).
- **Kiosco lento**: en PCs con 4 núcleos o menos se activa solo un modo liviano (sin desenfoques, partículas
  ni animaciones continuas). Se fuerza con `/kiosco?liviano=1` o se apaga con `?liviano=0`.
  Para pantalla vertical, rotá la pantalla desde Windows (Configuración → Pantalla → Orientación: Vertical).
- **Proyector, teclas**: C alterna collage / una foto.
- **Control remoto**: abrí `/config` desde un celular; arriba tiene anterior / pausa / reproducir / siguiente.
- **Al terminar**: en `/config` → "Descargar todas (ZIP)" baja todas las fotos originales ordenadas por hora.
- **Borrar una foto**: desde `/subir`, tocar la ✕ sobre la foto. Desaparece al instante en todas las pantallas.
- **Descargas**: en el kiosco y en el celular cada invitado elige el estilo: **Con firma** (la foto entera con el nombre y el logo),
  **Con marco** (marco azul y dorado hecho a la medida de la foto) u **Original**. En `/config` se elige cuál aparece marcado de entrada.
- **Estilo Marco** (proyector y descargas): se dibuja alrededor de cada foto, así se adapta a fotos horizontales o verticales.
  **Efectos**: en el kiosco y el celular, debajo del estilo, hay botones de efecto (corazones, estrellas, burbujas,
  papelitos, mezcla o sin efecto) para cualquier estilo. Se ven animados una vez sobre la foto y la foto descargada
  lleva esos adornos fijos, agrupados en las esquinas para no tapar caras. En el proyector el efecto se elige en `/config`.
  Los adornos del estilo Elegante y el logo están recortados de los marcos originales (`public/img/frame-*.png`) en `public/img/deco/`.
- **Título del evento**: es texto, no imagen. Se escribe en `/config`; la primera palabra va grande en cursiva y el resto debajo.
  Para elegir dónde cortar se usa `|` (ej. `Fiesta de | Fin de Año`). La firma de las descargas usa las mismas fuentes desde `assets/fonts/`.
- **Fuentes e íconos**: Cormorant Garamond y Jost (licencia OFL) en `public/fonts/` (pantallas) y `assets/fonts/` (firma de las descargas), íconos en `public/icons.svg`.
- **Cerrá cualquier servidor anterior** antes de iniciar este: en Windows deja las fotos bloqueadas.

## Dónde quedan las fotos

`uploads/original` (archivo subido), `uploads/display` (1920px, proyector),
`uploads/view` (1600px WebP liviana, kiosco y celulares), `uploads/thumb` (miniaturas),
`uploads/framed` (con firma o marco, se generan al pedirlas).
Al terminar el evento, copiá `uploads/original` para guardar todo.

## En un servidor chico (1 GB de RAM, 2 núcleos)

- Ya viene ajustado: procesa una foto a la vez (las subidas tienen su propia cola y nunca esperan
  a las descargas), decodifica cada foto una sola vez y usa poca memoria de caché.
- El kiosco y los celulares muestran la vista previa de cada estilo en el navegador; el servidor solo
  arma el archivo final.
- La foto con el estilo marcado de entrada en `/config` se prepara de fondo apenas se sube (cuando el servidor
  está libre), así las descargas salen al instante aunque muchos descarguen a la vez. Los otros estilos y
  los efectos se arman cuando un invitado los elige (menos de 1 s) y quedan guardados.
- HTML, JS y CSS salen comprimidos (~70% menos de red) y el proyector usa fotos de 1920px (alcanza para 1080p).
  Prueba con 2 núcleos y 60 fotos: 20 invitados a la vez en 0,7 s cada uno (antes hasta 17 s), 60 a la vez en 1,5 s,
  con ~150 MB de RAM. Ocupa ~1,3 MB de disco extra por foto.
- Las fotos se guardan en caché del navegador para siempre (no se vuelven a pedir). Con **https**
  (o en `localhost`) además quedan guardadas en el dispositivo y el kiosco sigue mostrando las fotos
  ya vistas aunque se corte el Wi-Fi.
- Para mantenerlo prendido, por ejemplo: `pm2 start server.js --name fotos --max-memory-restart 700M`.

## En internet (subdominio, p. ej. Google Cloud)

- Iniciar con la dirección pública para que los QR apunten ahí:
  `PUBLIC_URL=https://fotos.icereyes.com.ar PORT=4000 pm2 start server.js --name fotos --max-memory-restart 700M`
  (sin `PUBLIC_URL` usa el dominio con el que se entra).
- **Recomendado: Cloudflare gratis** delante (registro `A` del subdominio a la IP de la VM, con la nube naranja):
  da **https** (necesario para la caché offline del kiosco) y guarda las fotos en sus servidores, así
  Google cobra la salida de cada foto una sola vez y no por cada celular. En Cloudflare, SSL en modo *Flexible*
  y abrir el puerto 80 de la VM (o usar Caddy con `reverse_proxy localhost:4000` para *Full*).
- El servidor ya funciona detrás de proxy (respeta https y el dominio) y manda un latido cada 25 s
  para que la conexión en vivo no se corte.
- El QR del kiosco se dibuja en el navegador (no consume red ni CPU del servidor).
- Ojo: el proyector y el kiosco dependen de la conexión del salón. Las fotos ya vistas quedan guardadas,
  pero las nuevas necesitan internet; los fotógrafos suben fotos de hasta 3200 px (~2–3 MB cada una).

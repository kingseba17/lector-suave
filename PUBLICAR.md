# Publicar Lector Suave en GitHub Pages (paso a paso)

Esta guía sube **solo el código** de la app a GitHub y la publica gratis en una dirección como
`https://TU-USUARIO.github.io/lector-suave/`. Tus PDFs, subrayados y progreso **no se suben**:
viven dentro del navegador (IndexedDB), no en esta carpeta.

## Conceptos en 30 segundos

| Palabra | Qué es |
|---|---|
| **repositorio** (repo) | La carpeta del proyecto con su historial de cambios. |
| **commit** | Una "foto" guardada de tus archivos, con un mensaje que dice qué cambiaste. |
| **rama** (`main`) | La línea principal del historial. Usaremos solo `main`. |
| **remoto** (`origin`) | La copia del repositorio que vive en GitHub. |
| **push** | Enviar tus commits a GitHub. |
| **`.gitignore`** | Lista de archivos que git **nunca** sube (aquí: `*.pdf`, `pdf-prueba/`, respaldos `.json`). |

Todos los comandos se escriben en **PowerShell**, dentro de la carpeta del proyecto
(Explorador → clic derecho en `ReadChill` → *Abrir en Terminal*).

---

## Paso 1 · Decirle a git quién eres (una sola vez por computador)

```powershell
git config --global user.name "Tu Nombre"
```

```powershell
git config --global user.email "tu-correo@ejemplo.com"
```

> Consejo de privacidad: en GitHub → *Settings → Emails* puedes activar «Keep my email address
> private» y usar el correo `…@users.noreply.github.com` que te dan ahí.

## Paso 2 · Crear el repositorio en GitHub (en el navegador)

1. Entra a <https://github.com> (crea una cuenta si no tienes).
2. Arriba a la derecha: **+ → New repository**.
3. *Repository name*: `lector-suave`.
4. Elige **Public** (GitHub Pages gratis necesita un repositorio público; el código es público,
   tus libros no, porque nunca se suben).
5. **No** marques «Add a README» ni «.gitignore» (ya los tenemos).
6. **Create repository**. Deja esa página abierta: tiene la dirección del repo.

## Paso 3 · Convertir la carpeta en repositorio

```powershell
git init -b main
```
Crea el repositorio local (una carpeta oculta `.git`) con la rama `main`.

```powershell
git status
```
Muestra qué archivos git ve. **Revisa que NO aparezcan** `pdf-prueba/` ni ningún `.pdf` ni respaldos `.json`.
Si aparecieran, no sigas y avísame.

Para confirmarlo explícitamente:
```powershell
git check-ignore -v pdf-prueba/libro-de-prueba.pdf
```
Debe responder algo como `.gitignore:2:*.pdf  pdf-prueba/libro-de-prueba.pdf` (está ignorado ✔).

## Paso 4 · Primer commit

```powershell
git add .
```
Prepara (pone "en el escenario") todos los archivos que no están en `.gitignore`.

```powershell
git commit -m "Primera versión de Lector Suave"
```
Guarda la foto con su mensaje.

## Paso 5 · Conectar con GitHub y subir

Cambia `TU-USUARIO` por tu usuario de GitHub:

```powershell
git remote add origin https://github.com/TU-USUARIO/lector-suave.git
```
Le dice a git dónde está la copia en GitHub (se llama `origin`).

```powershell
git push -u origin main
```
Sube los commits. La primera vez se abre una ventana para **iniciar sesión en GitHub** (lo hace el
"Git Credential Manager" que viene con Git para Windows); inicia sesión ahí. El `-u` deja recordado
que `main` se sube a `origin`, así después basta con `git push`.

## Paso 6 · Activar GitHub Pages

1. En la página del repo en GitHub: **Settings → Pages**.
2. *Build and deployment → Source*: **Deploy from a branch**.
3. *Branch*: **main** y carpeta **/ (root)** → **Save**.
4. Espera 1–2 minutos y recarga: arriba aparecerá
   «Your site is live at `https://TU-USUARIO.github.io/lector-suave/`».

(El archivo vacío `.nojekyll` le dice a GitHub que publique los archivos tal cual, sin procesarlos.)

## Paso 7 · Instalarla como aplicación

**En Edge (computador):** abre la dirección → en la barra de direcciones aparece un ícono de
«Aplicación disponible» (o menú **… → Aplicaciones → Instalar Lector Suave**). También puedes usar el
botón **Instalar** que aparece en la biblioteca. Queda en el menú Inicio y se abre en su propia ventana.
Con la app instalada puedes hacer clic derecho en un PDF → *Abrir con* → **Lector Suave**.

**En Chrome:** igual, con el ícono de instalar en la barra de direcciones.

**En iPhone (Safari):** abre la dirección → botón **Compartir** → **Agregar a pantalla de inicio**.

## Paso 8 · Pasar tus libros y subrayados

La versión publicada (`github.io`) y la de prueba (`localhost:8000`) son "sitios" distintos:
cada una tiene su propia biblioteca. Para llevar lo que ya tienes:

1. En la versión vieja: biblioteca → botón **⬇ Respaldo → Descargar respaldo**.
2. En la versión nueva (o en el iPhone): **⬇ Respaldo → Elegir respaldo…**
3. Si el respaldo no traía PDFs, agrega los mismos archivos: se conectan solos con sus subrayados.

---

## Cada vez que cambies algo (el ciclo normal)

```powershell
git status
```
Mira qué cambió.

```powershell
git add .
```

```powershell
git commit -m "Describe aquí el cambio"
```

```powershell
git push
```

GitHub Pages se actualiza solo en 1–2 minutos. La app instalada toma la versión nueva la próxima
vez que la abras con internet.

Otros comandos útiles:

```powershell
git log --oneline
```
Lista de commits (historial).

```powershell
git diff
```
Muestra exactamente qué líneas cambiaron y aún no están en un commit.

---

## Siguiente paso (versión 2): enviar citas directo a una base de datos de Notion

La API de Notion no acepta llamadas desde una página web (bloqueo CORS) y además necesita un token
secreto que no debe ir en el código público. La solución es un servidor chico intermedio, por ejemplo
un **Cloudflare Worker** (gratis):

1. Crear una integración en Notion y compartir con ella la base de datos de citas.
2. El Worker guarda el token como secreto y expone una ruta `POST /citas`.
3. Lector Suave envía ahí cada cita (texto, libro, página, color, nota) y el Worker la crea en Notion.

Mientras tanto: **Copiar para Notion** (Markdown) y pegar.

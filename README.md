# EVA — Empresas, empleados y catálogo

EVA incluye cuentas con verificación por correo, registro de empresas, roles, invitaciones y un catálogo de clientes por empresa. Customer Location determina qué clientes puede consultar cada empleado.

## Business Login y hojas por fecha

- Business Login admite empleados y administradores con sus permisos actuales. Customer Login queda reservado para el portal externo. Los enlaces anteriores a `/employee` redirigen a Business Login y `/employee/setup` sigue completando las invitaciones.
- Aplica `20261202090000_billing_route_days.sql` después de `20261201070000_billing_route_folders.sql`. El calendario selecciona la fecha del grupo. La fecha inicial es el próximo día hábil en Nueva York. Los borradores se conservan en el navegador y los cambios en las hojas se sincronizan automáticamente en Supabase. El archivo permite navegar por mes y fecha.
- Los grupos anteriores están disponibles desde el icono de archivo para copiar hojas a sus fechas. El historial de exportaciones sigue disponible en el navegador.
- Autoriza `/business` y `/employee/setup` en las URLs de redirección de Supabase para cada origen que uses. Actualiza la API para que las nuevas invitaciones y enlaces de acceso usen el flujo actualizado.

## Catálogo NetSuite y hojas de ruta

1. Conserva `.env.local` y las variables del despliegue. Aplica [la migración de búsqueda por territorio](supabase/migrations/20261201060000_eva_invoice_territory_lookup.sql) después de las anteriores.
2. En Chrome o Edge, recarga **EVA | CAD 1.9.5** desde `integrations/netsuite-browser`. El ZIP de CAD incluye el origen `https://cadimportinc.netlify.app`. Para otro despliegue usa `node scripts/configure-netsuite-origin.mjs https://tu-sitio.netlify.app` con el origen HTTPS real antes de recargar.
3. En **Business → Clientes**, configura la cuenta CAD `5616726`, inicia sesión en NetSuite y pulsa **Actualizar clientes desde NetSuite**. El reporte 2865 debe permitir exportar Excel y contener **Internal ID**. EVA valida el archivo antes de aplicar cambios por ID interno.
4. En **Business Login → Facturación**, busca por cliente, número de factura o crédito (por ejemplo, `CM123`). Facturación consulta el archivo de Supabase alimentado por el reporte 2474. Para cargar un CSV con facturas, créditos y otros documentos, abre **Config → Transacciones de NetSuite** e incluye la columna `Customer ID`.
5. En **Hoja de ruta**, usa **+** para abrir otra hoja y selecciona una antes de agregar documentos. Los borradores se guardan automáticamente en el mismo perfil del navegador, por empleado y empresa. **Guardar en historial** registra una copia que puedes consultar desde la lista lateral. Las exportaciones correctas también se registran. Si se borran los datos del sitio, se pierden los borradores y el historial local.
6. En **Google Sheets** puedes editar los datos operativos en la vista previa. La tabla del modal muestra cinco columnas y la exportación conserva los datos de detalle.

## Créditos y Retornos

1. Aplica las migraciones pendientes en Supabase y publica el frontend y la API. La API publicada indica compatibilidad con los roles adicionales de empresa en `/health`, mediante `employee_company_roles`.
2. En **Business → Equipo**, asigna **Créditos y Retornos** al empleado. La cuenta de NetSuite debe estar configurada para CAD. Recarga la extensión desde `integrations/netsuite-browser` e inicia sesión en NetSuite en el mismo perfil.
3. En **Catálogo de productos**, importa la exportación completa de NetSuite. Confirma el reemplazo después de revisar la cantidad de productos. El script [limpiar-catalogo-creditos.sql](scripts/limpiar-catalogo-creditos.sql) queda disponible si necesitas vaciar el catálogo de una empresa expresamente.
4. En **Nuevo crédito**, elige cliente, fecha, PO # y productos. La búsqueda guardada **2869** obtiene los precios históricos de la columna **Unit Price**. Revisa los avisos de los productos omitidos y confirma cantidades e importes en la vista previa.
5. Carga las líneas válidas en el borrador de NetSuite. Revisa el formulario **163** y guarda el crédito en NetSuite.

### Verificación de Facturación y Créditos

- En Facturación, verifica la búsqueda sobre el archivo **2474** por cliente y documento, los filtros por fecha y territorio y una consulta con más de 50 registros.
- En Créditos, verifica una consulta con y otra sin historial de venta. Compara un precio con la búsqueda **2869**, revisa el cálculo y comprueba el borrador antes de guardar.
- Las pruebas locales simulan resultados de NetSuite. Realiza estas verificaciones con el rol y la sesión que se usarán en producción.

## Actualizar desde Agenda v6

1. Ejecuta [la migración de búsqueda, calendario y dashboard](supabase/migrations/20261130210000_eva_customer_search.sql) una vez en **Supabase → SQL Editor**. Activa `pg_trgm` para hallar nombres parecidos.
2. Copia el contenido del ZIP sobre tu proyecto, conserva `.env.local` y reinicia FastAPI y Next.js.
3. En **Employee**, busca en el catálogo o usa **Hablar con EVA**. Puedes omitir signos y acentos. Si las coincidencias son parecidas, EVA muestra las opciones antes de agendar.
4. En el calendario mensual, selecciona un día y pulsa **Nuevo evento**. Indica el cliente y el asunto. Puedes cambiar la hora o asignar el evento a otra persona. El número en cada día indica cuántos eventos tiene.
5. En **Business**, abre **Dashboard** para consultar los indicadores. Usa **Clientes** para el catálogo y **Equipo** para empleados, asignaciones e invitaciones. Los vendedores y conductores del dashboard se cuentan como activos si su cuenta está habilitada.

## Actualizar desde Seguimiento v5

1. En **Supabase → SQL Editor**, ejecuta una vez [la migración de agenda con EVA](supabase/migrations/20261130200000_eva_scheduling.sql). Mantiene las notas y actividades existentes.
2. Copia el ZIP sobre tu proyecto, conserva `.env.local` y reinicia FastAPI y Next.js.
3. En cualquier fila, abre **Hablar con EVA** y escribe «Llamar al cliente a la una de la tarde». **Agendar** crea la actividad directamente. Si el dictado transcrito contiene una orden soportada y no hay otro borrador, EVA la agenda al transcribir. Una nota previa compatible puede convertirse con **Agendar esta nota**.
4. Desde **Hablar con EVA** en el panel principal, usa una orden como «Llamar al cliente Dani Smith Market». EVA busca un cliente en la empresa y muestra opciones si hay coincidencias ambiguas. La agenda muestra el teléfono del catálogo cuando está disponible.

Para una hora sin fecha se usa la próxima ocurrencia en la zona del navegador. Para una orden sin fecha ni hora se toma la siguiente media hora disponible en el reloj. Para una fecha sin hora se usa las 9:00 a. m. El usuario puede definir otra hora o responsable en **Programar en el calendario**. Las órdenes escritas que reconoce el programador funcionan sin clave de OpenAI. El dictado conserva la vista previa y usa la clave existente.

## Actualizar desde vendedores y conductores v4

1. Ejecuta [la migración de seguimiento](supabase/migrations/20261130190000_customer_followup.sql) una vez en **Supabase → SQL Editor**. Crea el historial, sus permisos y el bucket privado de adjuntos.
2. Copia el contenido del ZIP sobre tu proyecto y conserva `.env.local`, `.venv` y `.git`. Actualiza las dependencias de Python con `.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt` y reinicia FastAPI y Next.js.
3. Para activar **Grabar voz** y **Consultar a EVA**, agrega `OPENAI_API_KEY` a `.env.local` del backend. La clave se lee solo en FastAPI. Los modelos predeterminados son `gpt-transcribe` y `gpt-5-mini`. Las notas manuales, los adjuntos, el calendario y los reportes funcionan desde el primer arranque.

### Seguimiento de clientes

- En la tabla, abre **Hablar con EVA** para añadir una nota, adjuntar una foto o documento de hasta 10 MB o dictar una nota. Revisa y guarda el texto transcrito. El audio se envía a OpenAI para transcribirlo y EVA guarda el texto confirmado. El micrófono requiere localhost o HTTPS.
- Para una llamada u otra actividad, abre **Programar en el calendario**, elige fecha y hora, selecciona a un empleado activo y guarda. **Calendario de seguimiento** muestra la agenda mensual y consulta los avisos internos cada 30 segundos mientras el panel está abierto. Los pendientes siguen disponibles al volver a entrar. El autor, el responsable y la administración pueden completar una actividad.
- La vista **Clientes de la empresa** abre el seguimiento compartido a los empleados activos de esa empresa, incluidos conductores. Las vistas asignadas por vendedor o ubicación siguen disponibles y la ficha completa del catálogo sigue sus permisos originales.
- **Exportar Excel** y **Exportar Word** generan archivos por cliente a partir de sus notas y actividades. Incluyen el nombre de los archivos adjuntos. **Consultar a EVA** usa las últimas 30 entradas de texto y puede sugerir próximos pasos. Guarda cualquier acción elegida en el formulario de seguimiento o calendario.

## Actualizar desde Customer Location v3

1. Ejecuta [la migración de vendedores y conductores](supabase/migrations/20261130180000_sales_rep_and_drivers.sql) en **Supabase → SQL Editor**.
2. Copia el ZIP sobre tu proyecto conservando `.env.local` y reinicia FastAPI y Next.js.
3. En **Business → Empleados**, selecciona el rol **Ventas** y vincula al empleado con el **Sales Rep** importado. Su panel muestra los clientes asociados a ese vendedor. Las invitaciones nuevas guardan la misma asignación. Si una invitación de ventas está pendiente de la versión anterior, vuelve a registrarla con el Sales Rep correspondiente.
4. El rol **Conductor** puede invitarse o asignarse sin indicar ubicación ni territorio. Los demás roles operativos conservan la asignación por Customer Location.

## Actualizar desde el catálogo v2

1. En **Supabase → SQL Editor**, ejecuta una vez [la migración de Customer Location](supabase/migrations/20261130170000_customer_locations.sql). Mantiene las cuentas, invitaciones y fichas existentes.
2. Copia el contenido del ZIP sobre tu proyecto y conserva `.env.local`, `.venv` y `.git`. Reinicia FastAPI y Next.js con los comandos de este documento.
3. En **Login Business → Empleados**, elige **Customer Location** y guarda. Las ubicaciones se leen de los clientes importados. Para una invitación pendiente creada antes de la actualización, registra de nuevo la invitación al mismo correo y elige la ubicación.
4. En **Login Employee → Mi acceso**, revisa la ubicación asignada. La tabla **Clientes de mi ubicación** permite abrir la ficha en un modal o ir a NetSuite. El acceso a los clientes se habilita al asignar la ubicación.

## Actualizar desde la fase 1

1. En **Supabase → SQL Editor**, ejecuta solo [la migración del catálogo](supabase/migrations/20261130160000_customer_catalog.sql). Las empresas, cuentas y roles existentes se conservan.
2. En **Authentication → URL Configuration**, conserva la Site URL y agrega `http://localhost:3000/business/register` y `http://localhost:3000/employee` a **Redirect URLs**. Si usas otro origen, registra esas rutas bajo ese origen.
3. Copia los archivos del ZIP actualizado sobre la carpeta de EVA. Conserva tu `.env.local`. Actualiza las dependencias de Python con el comando de instalación de abajo y reinicia la API y Next.js.
4. Entra por [Login Business](http://localhost:3000/business) con la cuenta administradora de **CAD Import Inc**. En **Catálogo de clientes**, guarda `5616726` como ID de cuenta de NetSuite. El botón de cada ficha usa el Internal ID del cliente.

El registro inicial de una empresa está en [Registrar empresa](http://localhost:3000/business/register). Los empleados y administradores inician sesión, verifican su cuenta y aceptan invitaciones desde [Business Login](http://localhost:3000/business).

## Conectar Supabase

1. En el proyecto `eva-dev`, abre **SQL Editor → New query** y ejecuta cada archivo de `supabase/migrations` una vez, en orden ascendente por nombre.
2. En **Authentication → URL Configuration**, establece **Site URL** en `http://localhost:3000` y agrega esa dirección, `http://localhost:3000/business/register` y `http://localhost:3000/employee` a **Redirect URLs**. Habilita el registro por correo con confirmación. Si el proveedor de correo de tu proyecto limita los destinatarios, configura SMTP para probar con empleados reales.
3. Copia `.env.example` a `.env.local`. El ejemplo contiene la URL y la clave **publicable** que se acordaron para desarrollo. La aplicación utiliza el token del usuario y las políticas de PostgreSQL, sin una clave administrativa.

## Ejecutar en Windows con PowerShell

Desde la raíz del repositorio, prepara el entorno de Python e inicia la API.

```powershell
Copy-Item .env.example .env.local
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
```

En otra terminal, desde la misma carpeta, inicia Next.js con Node.js 24.

```powershell
npm ci
npm run dev
```

Abre [EVA local](http://localhost:3000). La API responde en [el endpoint de salud](http://localhost:8000/health).

## Probar una empresa

1. Abre **Login Business → Registrar empresa**, registra tu cuenta y verifica el correo. Completa el registro de **Importadora Demo**.
2. Importa un Excel con Customer Location y crea una invitación para otra dirección. Elige un rol y una ubicación y comparte la dirección de EVA con la persona invitada. La invitación dura siete días. El acceso local solo es alcanzable en el equipo que ejecuta EVA.
3. Desde una segunda sesión del navegador, abre **Login Employee**, registra la segunda cuenta, verifica el correo y acepta la invitación.
4. Desde la cuenta del propietario, cambia el rol o desactiva el acceso. La segunda cuenta puede conservar acceso a otras empresas donde tenga una membresía activa.

El propietario puede asignar administradores. Los administradores pueden gestionar empleados y definir roles operativos. El modelo comienza con tres niveles de acceso al módulo de gestión y permite nombrar roles operativos por empresa. Los propietarios y administradores ven el catálogo completo de su empresa. Los empleados ven los clientes de su ubicación. CAD Territory se muestra cuando el Excel incluye ese encabezado. Customer Location es un campo independiente.

## Importar o actualizar clientes

1. En **Catálogo de clientes**, elige un archivo `.xlsx` y pulsa **Revisar Excel**. EVA usa la hoja `Customers` si existe o la primera hoja. Los encabezados deben estar en la primera fila e incluir `INTERNAL ID`.
2. Comprueba los conteos y la muestra. Los IDs faltantes, inválidos o duplicados requieren corregir el archivo. Se admiten hasta 10 MB y 10,000 filas por carga.
3. Pulsa **Confirmar importación**. Las filas se identifican por `INTERNAL ID` dentro de la empresa. Las celdas vacías conservan los datos existentes y un cliente ausente del archivo permanece en el catálogo. El historial conserva el nombre del archivo, la fecha y los conteos.
4. Busca un cliente mediante su nombre, ciudad o Internal ID. Para abrir NetSuite necesitas una sesión autorizada en esa cuenta de NetSuite.

## Verificación local

`npm test` ejecuta la migración en PostgreSQL mediante PGlite con cuentas de prueba y una simulación de la identidad de Supabase. Comprueba aislamiento, verificación de correo, asignación de roles, desactivación, vista previa y actualización del catálogo, asignación de Customer Location y aislamiento por ubicación. `npm run build` compila y verifica tipos del frontend.

## Fase 1 en línea

Aplica en Supabase las migraciones de EVA que aún falten, en orden. Si ya instalaste
el catálogo de rutas, la nueva es `20261201020000_eva_shared_notifications.sql`.
Verifica en el equipo que cada vendedor tenga su Sales Rep y que cobranzas
tenga asignada la ubicación del cliente. Un aviso compartido genera una tarea
para cada otro empleado activo asignado. La bandeja se actualiza al volver a
la pestaña y cada 15 segundos mientras está visible.

### GitHub

Desde la carpeta del repositorio, copia los archivos de la entrega. Conserva
`.env.local` fuera de Git. Si tienes cambios en la rama actual,
`git switch -c` los conserva en la nueva rama.

```powershell
git switch -c release/eva-fase-1
git status --short
git add app backend integrations scripts supabase tests .env.example netlify.toml README.md
git diff --cached --stat
git commit -m "Cierra fase 1 de EVA"
git push -u origin release/eva-fase-1
```

### Netlify y API existente

Importa `frankodev23-hub/eva` desde GitHub y elige la rama de producción
tras revisar el PR. El repositorio incluye `netlify.toml` para Next.js.
Configura en Netlify `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` y `NEXT_PUBLIC_EVA_API_URL`.
Las dos primeras ya están en `.env.example`. La tercera debe apuntar a la URL
HTTPS del FastAPI de **EVA**. La API de AudioNet es un servicio distinto.

El FastAPI existente necesita un servicio Python aparte para Excel, Word,
transcripción y consultas EVA. Netlify ejecuta el frontend Next.js y la
ruta servidor para Google Sheets. Para desplegar la API, instala el
`backend/requirements.txt` y arranca
`python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000` en tu
servicio Python con HTTPS. Configura allí `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `EVA_WEB_ORIGIN` con el origen exacto de Netlify
y `OPENAI_API_KEY` para dictado y consultas EVA. En Supabase Auth agrega el
origen publicado como Site URL y las rutas `/business` y `/employee` a las
redirecciones permitidas.

Con la URL pública definitiva, configura la extensión en la copia local.
En PowerShell puedes tomar esa URL sin slash final así:

```powershell
$evaUrl = (Read-Host "URL HTTPS exacta de EVA en Netlify").TrimEnd('/')
node scripts/configure-netsuite-origin.mjs $evaUrl
```

Recarga la carpeta `integrations/netsuite-browser` en Chrome o Edge.

### Google Sheets

En Google Cloud habilita la API de Google Sheets y crea una cuenta de
servicio. Comparte el documento CAD con su correo como Editor. Usa variables
privadas de Netlify Functions para `EVA_GOOGLE_SERVICE_EMAIL`,
`EVA_GOOGLE_PRIVATE_KEY` y `EVA_GOOGLE_COMPANY_ID`. El ID del archivo CAD ya está incluido y puede
reemplazarse con `EVA_GOOGLE_SPREADSHEET_ID`.

La plantilla CAD ya tiene referencias por defecto. EVA escribe las 24 filas
de detalle en A11:H34 y oculta I:L en el duplicado. Los comentarios de NetSuite y sus ediciones
se guardan como notas de celda en M para conservar las fórmulas existentes.
Las celdas de encabezado son F4 (fecha), F5 (ruta), F6 (chofer), H2 (vehículo),
M3 (vendedores), F2 (millaje), D1 (gasolina) y D2 (extras). Las etiquetas de
gasolina y extras quedan en sus celdas combinadas junto al valor.
`EVA_GOOGLE_TEMPLATE_CELLS` es opcional y permite ajustar esas referencias
si se edita la plantilla. Cada exportación duplica Nuevo, rellena la copia
y oculta I:L en una misma operación. La plantilla original sigue disponible.

### Orden de las hojas de ruta

Aplica la migración `20261202170000_billing_route_customer_details.sql` en Supabase.
El orden por zona usa el estado y código postal de `Shipping Address` o, si falta,
de `Billing Address`. Dentro de la zona utiliza la ciudad y la calle cuando vienen
separadas en la dirección. Las filas sin un estado y código postal reconocibles
quedan al final. El cálculo se realiza en EVA con el catálogo existente.

Si instalaste el parche anterior de distancias, elimina
`app/api/route-sheet/distances/route.ts` y puedes retirar
`EVA_GOOGLE_MAPS_API_KEY` de Netlify. La exportación a Google Sheets sigue
utilizando su propia configuración.

Para ordenar por nivel de precio incluye `Price Level`. El orden por importe
usa el valor absoluto de cada documento.

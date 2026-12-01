# Parche EVA – búsqueda de facturación NetSuite (Saved Search 2866)

## Qué cambia

1. La primera entrada al módulo Employee > Facturación consulta el intervalo móvil de los últimos siete días: desde la fecha de hoy menos siete días hasta hoy (ambos extremos incluidos). Por ejemplo, el 01/12/2026 consulta del 24/11/2026 al 01/12/2026.
2. La búsqueda 2866 envía `Transaction_LOCATION=31`, que es el ID que aparece en el enlace de NetSuite proporcionado para la ubicación NJ. El ID está centralizado y puede sustituirse.
3. El lector sigue los enlaces de paginación `Next`/`Siguiente` de NetSuite, acumula las páginas, elimina duplicados y no devuelve una primera página como si fuera el resultado completo si falla una página posterior.
4. Se amplía el tiempo máximo por página a 20 segundos. El límite es por página, no para toda la búsqueda.
5. La interfaz informa cuántas páginas de NetSuite procesó.
6. Se agregan pruebas para la paginación, deduplicación y fallo de una página posterior.

## Archivos incluidos

Reemplaza estos archivos respetando sus rutas:

- `app/netsuite-live.tsx`
- `integrations/netsuite-browser/invoice-search.mjs`
- `integrations/netsuite-browser/read-invoices.mjs`
- `integrations/netsuite-browser/worker.js`
- `tests/netsuite-browser.test.mjs`

## Aplicación

1. Haz una copia de seguridad de esos cinco archivos actuales.
2. Extrae el parche en la raíz del repositorio EVA y permite que sobrescriba únicamente esos cinco archivos.
3. En Chrome o Edge, abre `chrome://extensions` o `edge://extensions`.
4. Busca **EVA | CAD** y pulsa **Recargar** para que el service worker actualizado use los nuevos archivos.
5. Despliega la aplicación web actualizada (Netlify, si ese es el entorno que estás usando). En el repositorio ejecuta `npm ci` y `npm run build`; si compila, publica el nuevo despliegue.
6. Cierra y vuelve a abrir la sección Employee > Facturación. La primera carga debe indicar el rango de siete días y el número de páginas procesadas.

## Prueba recomendada

- Prueba inicial con la ubicación NJ (ID 31) y verifica el intervalo de fechas.
- Compara el total de facturas con el CSV de la misma búsqueda de NetSuite.
- Usa un rango que produzca más de 50 registros para confirmar que recorre la segunda página.
- Prueba también un rango corto, una búsqueda por cliente y una búsqueda por número de factura.
- Comprueba que `Hoy`, `Últimos siete días`, `Semana actual` y `Por rango` sigan funcionando.

## Importante sobre el ID de ubicación

El ID `31` se tomó del parámetro `Transaction_LOCATION=31` del enlace compartido. El CSV adjunto tiene la columna `CAD Territory (Transaction)`, que contiene nombres de territorios y no permite demostrar por sí sola qué Location ID corresponde a cada fila. Si la búsqueda con ID 31 no coincide con la ubicación NJ esperada, cambia `DEFAULT_LOCATION_ID` en `integrations/netsuite-browser/invoice-search.mjs` por el internal ID correcto.

## Límite de la validación

Las pruebas automatizadas simulan el HTML de NetSuite y comprueban el recorrido de todas las páginas cuando NetSuite ofrece un enlace `Next`/`Siguiente` válido. No se dispone de la sesión autenticada del usuario para verificar aquí el HTML real del paginador de su cuenta. La primera prueba en vivo debe confirmar que el enlace de paginación de la búsqueda 2866 se detecta; si el reporte usa un control JavaScript en vez de un enlace HTML, habrá que adaptar el detector al HTML real.

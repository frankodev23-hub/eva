# EVA 2.0.0 · Ventas intradía

## Dictamen

Implementación local y paquete revisado preparados. El operador confirmó que el Search 2875 devuelve 4.739 líneas por fecha de transacción y 8.715 por fecha de modificación el 11 de diciembre de 2026. La segunda captura incluye facturas de meses anteriores. El domingo 13 las consultas devolvieron cero movimientos. Ese resultado no se usa para diagnosticar un fallo ni para acreditar una venta intradía. Supabase se consultó en solo lectura.

## Captura y cálculo comercial

- El modo normal agrega una captura comercial. El modo exclusivamente financiero conserva su alcance y el intensivo sigue dedicado al histórico. El ciclo captura una base del día abierto por fecha de transacción y luego solicita ventanas de un día por fecha de última modificación. El checkpoint del servidor conserva la fecha, la hora de observación y el run. Si el equipo pierde conexión, las ventanas pendientes vuelven a pedirse sin saltar días. La base del día nuevo se prioriza durante la recuperación.
- La clave de staging es empresa, ID interno y clave única de línea. Se conserva el manifiesto. Se validan encabezados, conteos, fechas, duplicados y tamaño. El servidor exige el lease activo y staging validado. La publicación aplica cambios por documento dentro de una transacción, descarta revisiones anteriores y evita volver a procesar la misma huella. Una factura ausente de una captura no se convierte en eliminación. Los borrados confirmados conservan la exclusión documental existente.
- Si desaparecen claves de línea de una factura existente, la publicación se detiene antes de cambiarla. La extensión agrupa todas las facturas afectadas por fecha y descarga una captura por cada fecha distinta con el criterio alternativo, hasta siete fechas por turno. El servidor exige que coincidan todas las claves y campos de la factura entre ambas capturas. Si no coinciden, conserva la versión anterior y no avanza el checkpoint. Una captura antigua no activa una confirmación para reemplazar una revisión más reciente.
- Las facturas usan las mismas tablas compactas, el mismo codificador con verificación de reconstrucción y la misma proyección comercial histórica. No se utiliza el importe financiero de 2872. Las dos tablas nuevas conservan un checkpoint por empresa y metadatos cortos por documento comercial procesado. Cuando una factura cambia de fecha se actualizan ambos días. Si el índice del mes está al día, solo se regeneran los días afectados. Se refresca la proyección tipada de esos meses y la generación invalida los resultados comunes y los rollups correspondientes. El cron KPI conserva sus límites. Un mes aún sin índice se reconstruye una vez.
- La confirmación del histórico reutiliza el codificador existente para bloques ordinarios. Si un bloque encuentra una factura que ya llegó por intradía, la consolida en la misma identidad y conserva la revisión más nueva. La marca de un bloque histórico sigue siendo distinta de la de una captura provisional. Se mantiene el bloqueo de activación automática para empresas con un archivo transaccional activo que requiera conciliación.
- Ventas General y Mis ventas mantienen su RPC de resumen y detalle, indicadores, serie, comparativas, rankings y filtros. La ficha del cliente muestra facturación comercial acumulada durante el día en un panel separado del saldo y del historial de productos importado por otros medios. El CSV toma los filtros aplicados y las filas autorizadas del mismo lector de detalle, escapa fórmulas y rechaza exportaciones mayores a 10.000 filas en lugar de truncarlas.
- La pantalla distingue el último bloque histórico, la última observación comercial y la captura del día pendiente. Solo deja de mostrar un hueco histórico para el mes actual si existe base para hoy, la ventana de modificaciones ya llegó a hoy, la observación tiene menos de diez minutos, los días anteriores del mes están cubiertos y el índice coincide con los bloques. La serie y el CSV siguen identificando los períodos provisionales.

## Verificación del Saved Search

Mantener EV - Sales Details, ID 2875. El conector envía `Transaction_TRANDATE` en rango CUSTOM, desde hoy hasta hoy en Nueva York, con `Transaction_LASTMODIFIEDDATE` en ALL para la base inicial. Para incrementales intercambia los filtros, con rango CUSTOM de una fecha de modificación y fecha de transacción en ALL. Esto permite observar una factura que cambió de fecha o cuyo documento pertenece a un mes anterior. Conservar el mismo orden y criterio comercial del reporte histórico y obtener CSV crudo sin agrupación, subtotales ni filas enriquecidas.

Si 2875 no expone ambos filtros como disponibles, probar primero la modificación en una copia. En **Available Filters**, agregar **Date** y **Date Last Modified**, ambos tipo **Within**, sin cláusula fija de «ayer» ni de «fecha de transacción anterior a hoy». La captura debe pertenecer al mismo ámbito autorizado de cuenta, subsidiarias y permisos de la búsqueda actual. Conservar los tipos y filtros comerciales que ya definen 2875, incluidos los criterios de líneas de envío, impuestos, COGS, descuentos y artículos. El origen de las seis diferencias aún no permite modificar esos criterios. En **Results**, usar una fila por clave de línea, ninguna columna de resumen y orden estable por **Internal ID** y **Line Unique Key**. No intercambiar **Amount** de línea por total de cabecera. Usar los alias CSV que valida EVA:

```text
internal_id, document_number, transaction_date, created_at, last_modified_at,
customer_name, customer_id, sales_rep, sales_rep_id, status, terms, location,
location_id, amount, currency, posting_period, created_from, territory,
customer_location, line_unique_key, quantity, transaction_quantity, po_check,
estimated_cost, estimated_gross_profit, gross_profit_margin, estimated_unit_cost,
cost_estimate_type, price_level, item_name, item_id, units, transaction_type, unit_price
```

El validador permite `rate` adicional únicamente si coincide con `unit_price`. Antes de actualizar el sincronizador, abrir la búsqueda filtrada por el día actual y comparar el conteo, las claves y los importes de dos documentos reales con su CSV. Repetir con fecha de modificación y una factura antigua editada hoy, verificando que se incluyen todas sus líneas. Confirmar también una captura vacía auténtica y que la descarga no recorte la respuesta. Si se utiliza una copia, habrá que ajustar conjuntamente el ID del conector y el contrato registrado de la fuente antes de activar. No se cambió el Saved Search.

### Filtro numérico temporal y referencia de integridad

El operador confirmó 1 línea para el ID 17889506 (INV370107) y 36 para el ID 17889788 (INV370127) mediante **Criteria → Internal ID (Number) → Equal to**. MCP confirmó respectivamente 1 y 36 claves distintas en la copia compacta. Comparar para INV370127 el conjunto completo de `line_unique_key` y la suma exacta de líneas en las capturas autorizadas. El conteo por sí solo no detecta una línea reemplazada.

La vía CSV actual solo tiene comprobados los filtros publicados de fecha. Añadir un parámetro URL inventado para un criterio que no admite **Show in Filter Region** podría devolver el conjunto completo. El ZIP no utiliza ese parámetro. La recuperación agrupada por fechas es suficiente para instalar el candidato y la ruta numérica es opcional.

Si se autoriza un adaptador de NetSuite para cargas puntuales, usar un Suitelet autenticado y de solo lectura con `N/search`. Cargar 2875 con `search.load({id: '2875'})`. Mantener la expresión original y añadir con AND un grupo OR de predicados `['internalidnumber', search.Operator.EQUALTO, id]` para IDs enteros positivos ya validados y deduplicados. Usar `runPaged` con orden total por Internal ID y Line Unique Key. Verificar que cada fila pertenece a un ID solicitado. Ejecutar la búsqueda en memoria y omitir `save()`. La extensión llamaría al adaptador desde la sesión autorizada existente. Esa vía requiere su propia autorización y validación en NetSuite. No está desplegada. [Filtro temporal](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_458440490721.html) · [Paginación](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_4486596158.html) · [Ejemplo de criterio numérico](https://docs.oracle.com/en/cloud/saas/netsuite/ns-online-help/section_157141180023.html)

## Diferencias 2872 frente a 2875

En el cotejo de diciembre hasta el día 12, el índice comercial tenía 1.222 filas. Se emparejaron 1.109 por ID de factura, 1.094 importes coincidieron, seis fueron distintos y nueve no tenían un importe comparable. Las seis diferencias mostraron la misma marca de modificación en ambos reportes y moneda USD. El importe financiero fue mayor en los seis casos. La evidencia ubica la diferencia entre el total financiero de cabecera y las líneas incluidas por la búsqueda comercial. Los CSV disponibles no desglosan los conceptos de cabecera de 2872. Para atribuir cada importe a impuestos, flete, descuentos u otros conceptos se necesita consultar el documento original y la configuración de criterios de 2875.

| Factura | Líneas comerciales | Comercial USD | Financiero USD | Diferencia USD |
|---|---:|---:|---:|---:|
| INV369683 | 79 | 2.063,71 | 2.153,44 | 89,73 |
| INV369848 | 14 | 6.297,04 | 6.646,88 | 349,84 |
| INV369917 | 2 | 128,50 | 134,09 | 5,59 |
| INV370029 | 14 | 735,46 | 758,93 | 23,47 |
| INV370030 | 12 | 3.968,94 | 4.095,61 | 126,67 |
| INV370256 | 28 | 1.958,18 | 2.020,68 | 62,50 |
| **Total de diferencias** | | | | **657,80** |

No se modificaron los importes de origen ni la conciliación financiera. La publicación incremental financiera del 13 de diciembre no se utilizó como evidencia de disponibilidad comercial.

## Pruebas y latencia

Pasaron 23 pruebas dirigidas y la compilación. La prueba ejecutó la migración real en PostgreSQL embebido, con segmentos de las funciones existentes y datos aislados. Validó base intradía, modificación de importe, fecha, vendedor y locación, repetición, captura incompleta, puesta al día tras el día anterior, consolidación sin duplicados, ficha comercial, CSV bajo alcance del vendedor, exclusión confirmada, verificador y reversión. Las pruebas de recuperación existentes cubrieron reanudación del programador, sesión y lease. La sesión productiva con roles y locaciones combinados todavía debe recorrer panel, ficha y CSV con los mismos filtros.

El turno comercial nominal se conserva en dos minutos, más espera por lease, descarga y procesamiento. Una captura de 8.715 filas implica 18 lotes de staging de 500, además de descarga y publicación. El navegador comprueba la versión cada 30 segundos mientras está visible. Reducir el intervalo de captura por sí solo aumentaría las descargas completas de la ventana y no garantizaría 30 segundos. En el piloto, medir UTC de modificación, espera de turno, descarga, staging, COMMIT y primera aparición. Para acercarse al objetivo, validar primero una ventana de modificación más estrecha y estable con solapamiento, o un adaptador que devuelva los documentos cambiados en lote. Luego medir una cadencia y una estrategia de refresco del cliente con margen para las demás fuentes.

## Instalación y reversión, tras autorización

1. Conservar los conteos manuales aprobados. En la primera ventana operativa con movimiento, conservar el CSV de 2875 sin credenciales y comprobar la presencia del documento y todas sus claves de línea. Usar INV370127 como control histórico de 36 claves. Fijar la ventana de instalación antes de cambiar la extensión.
2. Aplicar `supabase/migrations/20261213180000_eva_sales_intraday.sql` en la conexión administrativa autorizada mediante `psql -X -v ON_ERROR_STOP=1 -f <archivo>`. Ejecutar después `diagnostics/eva-sales-intraday-verify.sql` en una conexión separada. La instalación es transaccional y conserva `lock_timeout = 2s`.
3. Publicar el frontend compatible. En el equipo sincronizador, esperar a que termine el turno activo. Verificar el ZIP r2, reemplazar el contenido de la carpeta de la extensión existente y recargarla en el mismo perfil de Chrome. Conservar sesión e identidad de la extensión. Usar modo normal para habilitar ventas. Esperar la base de hoy y el avance del checkpoint. La versión sigue siendo 2.0.0.
4. Contrastar con una factura real las cantidades de resumen, gráfico, detalle, ficha y CSV. Repetir para una modificación, una exclusión y el cierre del día. Confirmar continuidad de las fuentes financieras y medir latencia real.
5. Para revertir, volver al ZIP previo y ejecutar `diagnostics/eva-sales-intraday-rollback.sql` con autorización. Revoca los dos RPC de captura. Antes de la primera publicación restaura el cargador original. Después de una publicación conserva los registros ya validados y el cargador capaz de cerrar los días sin duplicar. Los cambios comerciales publicados no se borran.

| Artefacto | SHA-256 |
|---|---|
| Migración | `520308F882AAA9CA0CAFC3FB436906D621F95EBD6F1A6EF3A0FED548C33207FB` |
| Verificador | `0F1F183683EDE66132FF885CF081A140A0983B60852C3F2EAE056CD3A9D1965A` |
| Reversión | `FE4E6D79AD4E96D924CE0B6869DB04CFE906CD2424F076D557BBE5A8AAC1021B` |
| `EVA-extension-2.0.0-ventas-intradia-r2.zip` | `BE3020BD1BA4D0DF0FEAD209A16F80B2221042497781978C8ED88DC3640ABAED` |

El ZIP r2 contiene 22 archivos verificados individualmente contra la carpeta de la extensión y sustituye el ZIP intradía anterior para esta instalación. Se ejecutaron tres pruebas dirigidas. Con una factura aislada de 36 líneas se comprobó que una reducción sin confirmación no modifica las 36 líneas almacenadas. La reducción pasó después del cotejo mediante una segunda captura agrupada. El programador hizo una sola descarga adicional por cada fecha solicitada. También pasaron la comprobación de sintaxis de la extensión y `git diff --check`. No se hicieron commits, push, despliegues, migraciones en producción ni cambios en NetSuite.

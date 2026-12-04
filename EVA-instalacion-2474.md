# EVA · Carga histórica por CSV y sincronización del reporte 2474

## Instalación

1. Copia los archivos del parche sobre la instalación actual de EVA. La migración nueva requiere las migraciones anteriores del archivo de transacciones, incluida `20261203016000_archive_2020_to_today.sql`.
2. Aplica las migraciones pendientes en Supabase en orden. La migración nueva es `20261203017000_transaction_csv_and_weekly_sync.sql`.
3. Despliega EVA y recarga la extensión EVA | CAD 1.9.15 desde `integrations/netsuite-browser`. El segundo ZIP anterior, que hacía la sincronización de un mes, queda sustituido por este parche.

## Carga inicial

En NetSuite exporta **FR INV CRED GENERAL (2474)** a CSV con una fila por documento, todos los clientes y tipos, desde el 1 de enero de 2020 hasta hoy. Quita el filtro del cliente de ejemplo. En EVA entra a **Administrador → Configuración → Carga histórica de transacciones**, selecciona el archivo y confirma en **Guardar en EVA** después de revisar los conteos.

El CSV necesita `Name`, `Type`, `Document Number`, `Document ID`, `Amount`, `Amount Remaining` y `Date` o `Date Created`. Incluye `Customer ID` cuando esté disponible para enlazar el documento aunque cambie el nombre del cliente. Si el reporte muestra ambas fechas, EVA usa `Date` como fecha de la transacción. Con solo `Date Created`, EVA utiliza esa fecha para mostrar y agrupar los documentos. Los campos `Sales Rep`, `Due Date/Receive By`, `Days Open`, `Status`, `CAD Territory (Transaction)` y `CAD - Bill To` también se conservan.

EVA prepara los lotes y los publica juntos. Una fila inválida o dos filas contradictorias para el mismo ID detienen la carga. Volver a cargar actualiza documentos por ID interno y conserva los demás. Los nuevos tipos conservan el valor original de `Type` y se consultan desde Configuración.

## Actualización diaria

**Actualizar datos** consulta ese mismo reporte desde hace siete días hasta dentro de siete días, inclusive, según la fecha de Nueva York. Antes de guardar, EVA verifica el total de filas del reporte. La consulta de clientes y vendedores del catálogo aplica la misma ventana al importar los cambios. Los usuarios con permisos pueden consultar los datos almacenados desde Facturación, Créditos, Ventas, Cobranzas y la ficha del cliente, según su rol y alcance. Las fechas del período de ventas se siguen eligiendo independientemente.

Una actualización incremental no vuelve a revisar documentos contabilizados antes de la ventana. Si se paga o aplica un documento antiguo y ese cambio queda fuera del reporte de la ventana, se verá cuando se vuelva a cargar un CSV que lo incluya con su saldo actualizado.

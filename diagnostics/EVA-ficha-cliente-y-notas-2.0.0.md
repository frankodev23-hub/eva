# Ficha del cliente y notas operativas en EVA 2.0.0

El Excel tiene 674 registros con nombre, 17 con comentarios, 52 con descuento y 67 con algún dato. Se cruzaron los nombres de esas 67 filas con los identificadores de EVA y NetSuite. Hubo 59 coincidencias únicas en ambas fuentes, de las cuales 58 fueron exactas tras ajustar espacios exteriores y mayúsculas. Seis filas no se pudieron confirmar en las dos fuentes y dos resultaron ambiguas. Una coincidencia ya tenía el mismo descuento. No se detectó un descuento existente distinto entre las 59 filas inequívocas.

El lote privado contiene únicamente esas 59 filas. La importación conserva las notas completas y valida la identidad y el descuento de nuevo bajo la transacción. Las celdas vacías no borran datos. Se interpretaron dos signos de porcentaje como 2%. Las menciones explícitas de descuento en notas aportaron porcentajes adicionales de 3% y 4%. Una mención numérica sin contexto explícito se conservó como texto. Las coincidencias ambiguas y los comentarios privados quedan fuera del repositorio.

## Fuentes de documentos

En producción se encontraron 350 facturas sincronizadas con un `memo` no vacío. El Saved Search 2872 ya proyecta `memo`. El Saved Search 2873 de notas de crédito proyecta `po_check` y no proyecta `memo`. Para mostrar memos reales de créditos sincronizados, habría que añadir la columna Memo de cabecera de la transacción a la búsqueda 2873, actualizar el contrato de columnas de captura y comprobar los CSV y la integridad documental antes de activar el cambio. En el archivo histórico pueden utilizarse comentarios de documento si la captura los guardó. El archivo consultado en producción no contenía filas. La ficha conserva por separado los comentarios del cliente, el memo del documento y las observaciones registradas en una entrega.

## Instalación y reversión

- Ejecutar `supabase/migrations/20261215160000_eva_customer_operating_notes.sql` en la ventana autorizada, con conexión administrativa SSL y `ON_ERROR_STOP`. Confirmar el COMMIT y ejecutar `diagnostics/eva-customer-operating-notes-verify.sql`.
- Importar el lote privado desde el archivo temporal autorizado. El lote se identifica por el SHA-256 del Excel `662f8c1f14a19faaa12c8ee911ac9d9dc75b6c547f564cb2e2db0146392ce977`. Una segunda ejecución debe conservar los totales y reportar las filas ya procesadas.
- Para revertir únicamente la importación, usar `psql -v workbook_batch=662f8c1f14a19faaa12c8ee911ac9d9dc75b6c547f564cb2e2db0146392ce977 -f diagnostics/eva-customer-workbook-rollback.sql` con la conexión aprobada. La reversión comprueba modificaciones posteriores, devuelve los descuentos anteriores y retira solo las notas del lote identificado.
- Para revertir la funcionalidad, revertir el frontend y ejecutar `diagnostics/eva-customer-operating-notes-rollback.sql`. La reversión conserva las tablas de comentarios y auditoría para proteger las anotaciones posteriores.

## Pruebas dirigidas

La prueba SQL aislada comprueba acceso por parada, documento abierto fuera de la entrega, saldo total, memo, conservación de comentarios, conflicto de descuento, reintentos, acceso denegado y reversión de las notas importadas. Se comprobó en navegador con datos simulados la ficha de conductor a 320, 360, 390, 430 y 1440 px, incluyendo el saldo, comentarios, memo, crédito disponible y el despliegue de los datos de tienda.

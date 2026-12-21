# EVA Business — búsquedas y documentos

La búsqueda de clientes utiliza una autorización de cartera por consulta y un índice de trigramas. El historial de compras se lee por cliente y documento. Una venta ajena no establece el precio del crédito. El precio base corresponde a la unidad de venta del catálogo. Mantener las conversiones, los porcentajes y los precios fijos de reportes. No guardar créditos reales durante las pruebas.

## Origen de impresión

La referencia CM236000 contiene PO 72468 en EV - Credit Memos, columna po_check. Los encabezados sincronizados de INV369761 y CM236000 no incluyen todas las columnas del impreso. El catálogo de artículos aporta UPC y precio sugerido actuales. Los documentos no deben presentar esos datos como valores históricos. Los importes y la cantidad de la línea proceden de Sales Details.

Antes de ampliar el conector, incorporar al contrato EV de encabezados los campos de facturación y despacho de la transacción, teléfono, ruta, peso, subsidiaria, proyecto, método y origen de envío, subtotal, descuento e impuestos. En las líneas recoger Order, Ship, Inventory Detail, Options y los valores históricos de UPC y Suggest. Vincular por identificador de transacción y clave única de línea de origen. No inferir cantidades de la orden por código de producto. Una orden puede tener múltiples despachos. Mantener ausencias visibles hasta validar la disponibilidad histórica. No activar cargos.

## Reversión

Restaurar el despliegue anterior bloqueado de Netlify. Antes de ejecutar diagnostics/eva-credit-search-revert.sql confirmar que no haya migraciones posteriores sobre las ocho funciones. La reversión preserva los borradores, la auditoría y los perfiles. No volver a ejecutar la instalación si existe private.eva_90_prior.

# EVA · Sincronización automática de NetSuite

## Instalar

1. Aplica las migraciones pendientes a Supabase, incluida `20261204000000_automatic_netsuite_sync.sql`, seguida de `20261204001000_billing_open_documents.sql`. Después aplica `20261204006000_product_sales_history.sql` junto con cualquier migración pendiente anterior. Las dos primeras van después de `20261203024000_member_netsuite_sync.sql`.
2. Publica el proyecto en la rama de producción de EVA. Si FastAPI aún ejecuta una versión anterior al permiso de sincronización para empleados, publica el backend de este proyecto también.
3. Recarga la extensión CAD 1.9.21 desde `integrations/netsuite-browser` en Chrome o Edge. Si tu dominio difiere de `https://cadimportinc.netlify.app`, usa `node scripts/configure-netsuite-origin.mjs <origen HTTPS de EVA>` y vuelve a cargar la extensión.

## Operación

Mantén EVA y NetSuite con sesiones activas en el mismo perfil del navegador. La extensión consulta NetSuite usando la sesión de esa pestaña. Supabase coordina un intento por empresa cada cinco minutos y guarda los registros. Una pestaña suspendida o una sesión expirada pospone la actualización hasta que un navegador activo pueda retomarla.

La consulta usa los reportes 2474 para transacciones, 2865 para el catálogo y 2869 para el historial de compras, con la ventana inclusiva desde ayer hasta siete días después, en hora de Nueva York. Para 2474, el rango se aplica a la fecha de transacción. El catálogo se filtra por fecha de modificación. Los cambios de saldo en documentos con fecha de transacción fuera del rango requieren una conciliación aparte.

**Actualizar datos** vuelve a leer los datos de EVA. Facturación lee los documentos abiertos desde Supabase con los filtros Hoy, Hoy y mañana y Rango. La tabla excluye las facturas de la ruta Empleado. La sincronización guarda también los cambios de estado fuera de Open dentro de la ventana para retirar de los saldos las facturas pagadas y los créditos aplicados. El texto **Actualizado HH:mm** muestra la última ejecución automática completada con ambos reportes, en hora de Nueva York. Aparece después de la primera sincronización exitosa.

## Cargar compras anteriores

En **Créditos y Retornos → Historial**, importa el CSV 2869. Incluye Sale Date, Invoice Number, Customer, Product, Producto Name, Quantity, Unit Price, Total Amount, Sales Rep y Customer Internal ID. **Consultar y previsualizar** y la ficha del cliente leen estas compras desde Supabase.

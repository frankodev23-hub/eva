# EVA — Dashboard profesional de ventas (v5)

## Incluye
- Filtros combinables por período, cliente, ruta, vendedor/locación (cuando corresponde), búsqueda, importe mínimo/máximo y ordenación.
- Comparativa mensual y variación porcentual entre los dos últimos meses del período filtrado.
- Ranking histórico de clientes con mayor y menor volumen, cantidad de facturas y primera/última compra.
- Ranking de rutas por facturación, facturas y clientes.
- El histórico del vendedor comienza en 2020-01-01, nunca en 2000.
- El catálogo de clientes del vendedor abre por defecto en “Con saldo vencido”; limpiar filtros conserva ese valor predeterminado.
- Tipo de pago: busca `paymentMethod`, `payment` y `payment_type` en la factura archivada; si no existe, utiliza `driver_delivery_results.payment`. Se etiqueta como dato registrado y muestra “No registrado” cuando no hay dato. No se inventa información.

## Aplicación
1. Haz copia de seguridad de `app/sales-dashboard.tsx` y `app/customer-catalog.tsx`.
2. Extrae este ZIP en la raíz del repositorio y acepta reemplazar los dos archivos de `app/`.
3. En Supabase SQL Editor ejecuta el archivo `supabase/20261207010000_seller_sales_payment_method.sql` completo. Es una sustitución de la función `read_eva_seller_sales_archive` basada en v4; mantiene su límite desde 2020 y su optimización de permisos.
4. Ejecuta `npm run build`.
5. Revisa y sube los cambios a tu rama.

## Nota de datos
Los acumulados históricos representan las facturas guardadas en el archivo EVA desde 2020 y accesibles al vendedor. No incluyen ventas anteriores a 2020 ni documentos que nunca se hayan sincronizado. El método de pago solo aparecerá cuando esté presente en alguno de los campos consultados.

EVA — PARCHE V6: ORDENAMIENTO, GRÁFICOS Y MOBILE

Este parche se aplica SOBRE el parche EVA_PATCH_dashboard_ventas_profesional_v5.
No incluye cambios SQL ni modifica datos de Supabase.

ARCHIVOS INCLUIDOS
- app/sales-dashboard.tsx
- app/customer-catalog.tsx
- app/styles.css

CAMBIOS
1) Ordenamiento interactivo ascendente/descendente en las tablas de facturas, clientes históricos, clientes de menor volumen, rutas y catálogo de clientes.
2) Gráficos visuales para los reportes de facturación mensual, top clientes, clientes con menor volumen y rendimiento por ruta.
3) Diseño responsive para teléfonos y tablets: filtros en una columna, tarjetas de datos para tablas prioritarias, controles táctiles, gráficos adaptables y contenedores sin desbordamiento horizontal.
4) En el catálogo de clientes, el ordenamiento opera sobre los registros de la página que ya devolvió el servidor; no altera el orden global de todos los clientes entre páginas.

APLICACIÓN
1. Haz una copia de seguridad de los tres archivos actuales.
2. Descomprime el ZIP en la raíz del repositorio y permite reemplazar los archivos dentro de app/.
3. Ejecuta:
   npm run build
4. Si compila correctamente, revisa las vistas en desktop y en un teléfono antes de publicar.

NOTA DE VALIDACIÓN
Se verificó la sintaxis TSX de los dos componentes con TypeScript transpileModule. No se pudo ejecutar el build completo porque este paquete de parche no incluye node_modules ni el entorno de variables de tu proyecto.

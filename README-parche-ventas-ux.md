# EVA — interfaz de ventas

Copiar los archivos del ZIP sobre la raíz de eva-github. No requiere migraciones.

- Filtros compactos, avanzados desplegables y etiquetas eliminables.
- Gráfico mensual/acumulado y rankings por vendedor/locación que aplican filtros.
- Nombres de clientes en facturas, rankings y catálogo abren la ficha existente sin perder el dashboard. En ventas se confirma la coincidencia del catálogo porque el reporte histórico no siempre trae el ID del cliente. Se utiliza el RPC existente con alcance de permisos; no se elige automáticamente una coincidencia aproximada.
- Se conservan importes en centavos, RPC de ventas, caché y lógica de facturación.

Validar localmente: npm ci, npm run build, npm test. En el preview comprobar filtros, importes, nombres duplicados, permisos de vendedor, móvil y tema oscuro. La compilación completa no pudo ejecutarse en el entorno de preparación por dependencias no disponibles en caché. No se ha probado contra Supabase real.

Pendiente: comparativas de períodos independientes, exportación, nuevos KPIs, paginación servidor y panel lateral específico. La ficha usa el modal existente.

# EVA 2.0.0 · Candidato de operación empresarial

## Inventario de publicación

- `app/billing.tsx`, `app/portal.tsx`, `app/driver-workspace.tsx`, `app/driver-route.module.css`
- `app/sales-dashboard.tsx`, `app/receivables-dashboard.tsx`
- `supabase/migrations/20261214090000_eva_driver_operations.sql`
- `supabase/migrations/20261214093000_eva_operational_sales.sql`
- `diagnostics/eva-driver-operations-verify.sql`, `diagnostics/eva-driver-operations-rollback.sql`
- `diagnostics/eva-operational-sales-verify.sql`, `diagnostics/eva-operational-sales-rollback.sql`
- `tests/eva-driver-operations.test.mjs`, `tests/eva-operational-sales.test.mjs`, este documento

El inventario se limita a los archivos de este cambio funcional. La extensión y el sincronizador siguen con los artefactos vigentes en producción.

## Instalación y aceptación

1. Revisar el inventario y aplicar la migración primero en el entorno de aceptación con una conexión administrativa autorizada. Usar `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214090000_eva_driver_operations.sql`. Conservar el `BEGIN`, el `COMMIT` y `lock_timeout` del archivo.
2. Ejecutar `psql -X -v ON_ERROR_STOP=1 -f diagnostics/eva-driver-operations-verify.sql`. Aplicar `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214093000_eva_operational_sales.sql` y luego `psql -X -v ON_ERROR_STOP=1 -f diagnostics/eva-operational-sales-verify.sql`. Publicar el frontend del candidato en aceptación después de verificar los dos esquemas.
3. Con una hoja existente, confirmar orden, facturas, cliente, teléfono y navegación en un teléfono. Probar una cuenta de Facturación o Despachos con locación secundaria autorizada y otra sin alcance a esa hoja. Publicar y reasignar. El conductor anterior debe perder acceso y el nuevo debe ver los resultados ya registrados.
4. Registrar en aceptación entrega parcial, no entregada, reprogramación, incidencia, devolución, promesa, cobro y evidencia compatible. Repetir el mismo envío dentro de la misma sesión después de simular una respuesta perdida. Verificar que no se dupliquen la actividad, el aviso ni el cobro.
5. Comprobar el buzón del vendedor y de Cobranzas, la visibilidad por locación, el estado de lectura por destinatario y el calendario con las cuentas reales autorizadas. Comparar el saldo financiero antes y después del cobro informado.
6. Validar la comparación comercial, el desglose y la exportación contra sus respectivas consultas filtradas. Usar una cuenta de vendedor con una locación, otra con varias y otra con un rol adicional. Confirmar que un filtro fuera de alcance devuelve cero filas. Mantener visibles los avisos de cobertura comercial y financiera.
7. Cuando se autorice producción, instalar y verificar el SQL antes de publicar el frontend hacia `release/eva-fase-1`. Validar desde los módulos de Facturación, Despachos y Conductor.

Para revertir, volver primero al frontend anterior y ejecutar `diagnostics/eva-operational-sales-rollback.sql`. La reversión de ventas restaura el alcance comercial anterior. Usarla solo si se aprueba explícitamente ese retroceso de permisos. El SQL de reversión de Conductor restaura las definiciones y políticas originales si todavía no hay asignaciones ni actividad nuevas. Con actividad operativa, conservar las tablas y coordinar una reversión que preserve el historial y evite devolver acceso a conductores reasignados.

## Pendientes de aceptación

Las pruebas aisladas ejecutaron las migraciones con funciones extraídas del repositorio. Comprobaron que una promesa de conductor genera una sola actividad agendada, aparece en el buzón y en el seguimiento del cliente, y deja de aparecer para quien pierde la locación. También verificaron la coherencia de locaciones entre detalle, KPI, CSV y desglose comercial. Queda la prueba en el móvil y el buzón de los empleados autorizados, con una hoja real de Facturación en aceptación.

El desglose de hasta 93 días usa facturas visibles por los mismos filtros del CSV. Las líneas se incluyen cuando coinciden el identificador, el número y el importe agregado de la factura. El módulo informa cuántas facturas y líneas tienen cobertura y calcula el margen sobre las ventas de las líneas con utilidad estimada. Territorio y ruta comercial comparten el campo comercial de NetSuite. El CSV de Cobranzas exporta las facturas visibles con importes expresados en centavos. Las notas de voz quedan como mejora posterior.

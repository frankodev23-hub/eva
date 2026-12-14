# EVA 2.0.0 · Centro logístico

## Inventario de publicación

- `app/logistics-center.tsx`, `app/driver-workspace.tsx`, `app/route-catalog.tsx`, `app/netsuite-live.tsx`
- `app/portal.tsx`, `app/account-menu.tsx`, `app/master-sync.tsx`, `app/sync-publication-indicator.tsx`
- `app/dialog-dismissal.tsx`, `app/operation-feedback.ts`, `app/notifications.tsx`, `app/operations-ui.css`
- `app/business/ev-import/page.tsx` incorpora el modal compartido para confirmar la limpieza de registros locales.
- `supabase/migrations/20261214220000_eva_logistics_center.sql`
- `diagnostics/eva-logistics-center-verify.sql`, `diagnostics/eva-logistics-center-rollback.sql`
- `tests/eva-logistics-center.test.mjs` y este documento.

## Instalación y verificación

1. En una ventana autorizada, ejecutar `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214220000_eva_logistics_center.sql`.
2. Confirmar el COMMIT y ejecutar `psql -X -v ON_ERROR_STOP=1 -f diagnostics/eva-logistics-center-verify.sql`.
3. Publicar el frontend mediante un PR hacia `release/eva-fase-1` y verificar su despliegue.
4. En aceptación, comparar una hoja existente de Facturación con el resumen logístico. Probar filtros, entregas, cobros informados, promesas, incidencias y comprobantes. Verificar que Despachos solo vea las hojas dentro de su alcance.
5. Comprobar la creación de un conductor sin cuenta. Vincular después un empleado activo con rol Conductor y locación compatible. Renombrar un conductor y un vehículo, comprobar las referencias de una hoja anterior y verificar que el selector de Facturación muestre los nombres vigentes.
6. Abrir el buzón con una cuenta destinataria y confirmar el remitente, el estado de lectura y el acceso a la actividad. Abrir Configuración → NetSuite y confirmar que las acciones manuales solo estén disponibles para cuentas con permiso.

Para revertir, volver primero al frontend anterior. El verificador de reversión SQL se detiene si el catálogo ya contiene nombres editados, vehículos con placa o conductor habitual, o recursos desactivados. En ese caso se conserva la migración de base de datos hasta disponer de una reversión que preserve esos datos. El SQL de reversión no borra rutas, identidades históricas ni asignaciones.

## Actualizar datos

El control antiguo de empresas con NetSuite abría un cuadro de ejecución manual. Al iniciar una actualización verificaba la extensión mediante `eva-has-netsuite-tab` y tomaba un lease mediante `claim_eva_netsuite_sync`. Según la selección, descargaba facturas, créditos, otros documentos, clientes, productos y compras. Las operaciones de crédito también podían reconciliar borradores mediante `reconcile_eva_credit_draft_documents` e importar el reporte 2870 mediante el servicio existente. Al terminar liberaba el lease con `release_eva_netsuite_sync`, leía `last_eva_netsuite_sync`, emitía `eva-sync-complete` e incrementaba la revisión de vistas de Supabase. En empresas sin NetSuite, el control solo emitía el evento y recargaba las vistas. No tenía una operación directa para invalidar cachés.

La ejecución manual está en Configuración → NetSuite. Conserva las autorizaciones de `eva_netsuite_manual_reports` y los controles existentes del servidor. El mecanismo automático y sus intervalos no se cambiaron. El encabezado consulta en lectura la última publicación de las fuentes financieras. La interfaz muestra errores, cancelaciones o fuentes sin publicar durante dos horas, y conserva visible la fecha del último dato conocido.

## Seguimiento y GPS

El centro lee el progreso a partir de hojas guardadas, entregas y actividades registradas. Refresca la vista activa cada 30 segundos y al recuperar visibilidad. El historial mensual usa el componente existente. Las hojas históricas conservan su referencia original y los nombres visibles editados se consultan desde el catálogo. Las referencias ambiguas se señalan para revisión y quedan excluidas de ediciones automáticas.

El seguimiento GPS queda pendiente. Una implementación posterior requiere consentimiento, un identificador de ruta en el dispositivo, permisos de ubicación, reglas de retención y un backend autorizado para almacenar y servir posiciones. El centro actual solo presenta eventos operativos registrados.

Las pruebas SQL se realizaron en una base aislada. La revisión del catálogo de producción se limitó a lectura y confirmó los puntos de compatibilidad y la ausencia de referencias duplicadas en el catálogo revisado. Las pruebas de navegador en escritorio y móvil utilizaron cuentas y respuestas simuladas.

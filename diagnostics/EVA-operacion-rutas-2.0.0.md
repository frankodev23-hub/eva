# EVA 2.0.0 · Publicación operativa de rutas

Facturación guarda hojas en `billing_route_folders`. Despachos publica cada hoja en `private.eva_route_dispatch`. El panel del conductor combina la publicación con el vínculo vigente de la cuenta. Antes, cambiar el encabezado de una hoja no actualizaba la publicación.

La migración sincroniza las hojas ya publicadas durante el guardado. La reasignación valida la cuenta, el rol activo y las locaciones de las paradas. Una hoja en borrador requiere publicación explícita. Las hojas publicadas no se eliminan. Para rutas históricas o con actividad registrada, el sistema rechaza cambios de conductor, fecha o documentos. Conserva la hoja original y prepara una hoja nueva si quedan paradas por despachar. Cambiar el vehículo no altera las entregas ya registradas.

Mi ruta mantiene el calendario plegado y agrupa las entregas completadas. Al estar visible consulta la ruta cada 30 segundos y al volver a la pestaña. La fecha operativa se determina por la carpeta de Facturación.

## Instalación y reversión

1. Confirma el PR #54 y aplica `supabase/migrations/20261215100000_eva_route_publication_sync.sql` con la conexión administrativa SSL aprobada y `psql -X -W -v ON_ERROR_STOP=1 -f`.
2. Confirma el COMMIT y ejecuta `diagnostics/eva-route-publication-sync-verify.sql` antes de publicar el frontend. La instalación crea funciones y triggers sin reescribir datos existentes.
3. Para revertir, revierte primero el frontend y ejecuta `diagnostics/eva-route-publication-sync-rollback.sql`. Conserva las publicaciones y actividades registradas.

## Alcance operativo

Incluye el centro de Vendedores con vistas sobre visitas, filtros de vendedor, fecha, locación, ruta y estado, y acceso a los reportes comerciales existentes. El GPS, la edición de perfiles y el directorio ampliado requieren una entrega adicional. Las vistas muestran actividad registrada en EVA.

En el código versionado, las capturas de exportación de NetSuite abren pestañas en segundo plano. La apertura activa encontrada corresponde al flujo explícito de apertura de una nota de crédito. No se ha inspeccionado el paquete que ejecuta la computadora sincronizadora ni reproducido el síntoma de artículos e inventario. La extensión no forma parte de este paquete.

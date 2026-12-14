# EVA 2.0.0 · Asignación desde Facturación

Una hoja guardada con fecha vigente, conductor activo y facturas válidas genera la asignación en la misma transacción. Una ruta con conductor sin cuenta queda visible como asignada sin cuenta. Al vincular una cuenta compatible se habilitan las rutas vigentes sin actividad. Las locaciones de los documentos se verifican contra el catálogo y la cuenta. Las hojas históricas o con actividad conservan el conductor, fecha y documentos. Las hojas ya guardadas no se publican masivamente al instalar la migración.

El buzón de Mi ruta recibe asignaciones, actualizaciones, reasignaciones y cancelaciones con fecha, ruta y cantidad de paradas. El aviso abre la fecha correspondiente y registra su lectura. Las suscripciones push privadas y su entrega a dispositivos quedan pendientes.

El catálogo administrativo utiliza el ID comercial de NetSuite presente en facturas sincronizadas, complementa con las carteras y muestra hojas guardadas de las dos semanas previas y siguientes. La vinculación con una cuenta existente se administra en Equipo. El contacto comercial es independiente del acceso a EVA. Los vendedores sin identificador presente en las facturas sincronizadas no forman parte de este catálogo.

## Sincronización

El 13 de diciembre de 2026, las nueve fuentes financieras habían aceptado capturas entre las 18:46 y las 19:02, hora de Nueva York. Notas de crédito, pagos y aplicaciones registraron ventanas vacías aceptadas. El último trabajo general en Supabase fue a las 19:04. A las 21:01 no había lease activo ni se registraban errores recientes en Supabase. Los checkpoints de recuperación de facturas, créditos, pagos y aplicaciones llegaban al 12 de diciembre. La ausencia de trabajos posteriores requiere comprobar el estado del navegador, el programador y la autenticación en el equipo sincronizador. El indicador diferencia validación de capturas, aceptación, cambios de la última captura y cierre. La marca de la última captura aceptada no se interpreta como prueba de que cambió algún registro.

## Instalación y reversión

1. Desde la conexión administrativa SSL aprobada ejecuta `supabase/migrations/20261215110000_eva_billing_route_assignment.sql` con `psql -X -W -v ON_ERROR_STOP=1 -f`.
2. Confirma el COMMIT y ejecuta `diagnostics/eva-billing-route-assignment-verify.sql` con las mismas opciones antes de publicar el frontend.
3. Confirma con un conductor real la apertura del aviso y de la ruta autorizada. Usa una hoja vigente que pueda modificarse sin afectar una entrega.
4. Para revertir, vuelve primero al frontend anterior y ejecuta `diagnostics/eva-billing-route-assignment-rollback.sql`. Se restauran los triggers y consultas previos y se conservan las asignaciones, avisos y contactos generados.

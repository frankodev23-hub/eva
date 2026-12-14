# EVA 2.0.0 · Rutas, cartera y disponibilidad de datos

Una cancelación guarda la referencia de la asignación, el actor y la hora. El acceso histórico por nombre deja de aplicar cuando la hoja tiene una cancelación y carece de una publicación vigente. Al reasignar la hoja, el acceso se rige por la publicación nueva. El aviso de cancelación muestra la fecha y el estado sin cargar los documentos de la ruta.

El conductor consulta solo la ficha operativa y los documentos de su parada autorizada. El botón de teléfono abre el contacto comercial y desde allí permite llamar al vendedor. La ficha y la lista de facturas y créditos tienen acciones separadas. El panel del vendedor muestra entregas publicadas de su propia cartera y locaciones autorizadas.

La corrección de una entrega exige un motivo y conserva los comprobantes y el estado anterior. Los cobros quedan bloqueados para una revisión autorizada de Cobranzas. No se escribe en NetSuite. Las entregas y actividades notificables utilizan el buzón y la cola Web Push existentes. El mensaje al vendedor se distribuye únicamente a los vendedores autorizados de esa cartera.

## Diagnóstico de sincronización

A las 22:07 NY del 13 de diciembre de 2026, el último trabajo recibido era de las 19:04:15 NY. Las nueve fuentes financieras tuvieron aceptaciones entre las 18:46 y las 19:02 NY. Notas de crédito, pagos y aplicaciones aceptaron capturas con cero movimientos y tenían cierre hasta el 12 de diciembre. El último trabajo general fue de ventas. No había leases activos, fallos, cancelaciones ni errores registrados en Supabase durante las últimas seis horas. La advertencia refleja falta real de capturas nuevas. Supabase no identifica si el origen fue suspensión de la computadora, navegador cerrado, sesión de NetSuite perdida o programador detenido.

En la computadora sincronizadora, comprueba alimentación y conexión. Abre Chrome en el perfil que ejecuta EVA y abre NetSuite. Si NetSuite solicita autenticación, inicia sesión allí. En EVA, revisa Configuración → NetSuite y confirma que el programador esté habilitado en modo normal. Espera la siguiente ejecución programada y comprueba en ese apartado que avancen las marcas de validación y aceptación. Conserva la cadencia y los Saved Searches.

## Instalación y reversión

Aplica `supabase/migrations/20261215130000_eva_route_access_and_corrections.sql` mediante la conexión administrativa SSL aprobada con `psql -X -W -v ON_ERROR_STOP=1 -f`. Confirma el COMMIT y ejecuta `diagnostics/eva-route-access-and-corrections-verify.sql` antes de publicar el frontend.

Para revertir, restaura el frontend anterior y ejecuta `diagnostics/eva-route-access-and-corrections-rollback.sql`. Se conserva la protección de acceso y el registro de cancelaciones para evitar reabrir una ruta cancelada. Se conservan todas las entregas, evidencias, correcciones y avisos.

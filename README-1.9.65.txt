EVA 1.9.65 — retención y auditoría de mantenimiento

Una importación histórica de cero filas sigue disponible para la planificación,
pero jamás sirve como evidencia para limpiar una captura recuperable. El mínimo
histórico sigue siendo el 1 de enero de 2025. Los criterios financieros de
elegibilidad se conservan.

El mantenimiento toma hasta cuatro candidatos y elimina hasta 1.000 filas por
captura. Usa bloqueos no bloqueantes donde es posible, lock_timeout de 500 ms y
un presupuesto cooperativo de ocho segundos entre lotes. Un error de lote
revierte ese lote y detiene el trabajo de staging de esa ejecución.

eva_sync.maintenance_history guarda inicio, fin, duración, resultado, candidatos
seleccionados, filas eliminadas, empresa, fuente y captura por lote, y errores
con SQLSTATE. Su retención es de 90 días y retira hasta 500 registros vencidos
por ejecución cuando queda presupuesto. RLS habilitado, sin permisos nuevos
para los roles de aplicación. Un fallo de arranque, corte de sesión o rollback
total no puede persistir en esta tabla. Consultar también cron.job_run_details.

Instalación futura, previa autorización
1. Mantener la sincronización pausada y verificar el respaldo. Ejecutar las
   consultas de diagnostics/ev-maintenance-1.9.65.sql por separado antes del cambio.
2. En una base nueva, instalar la cadena de migraciones en orden, incluidas
   20261210020000 y 20261210030000 una sola vez. En una base con 1.9.64 instalada,
   verificar sus objetos y no volver a ejecutar esos archivos.
3. Probar en una base desechable con pg_cron real. Aplicar
   20261210040000_ev_maintenance_1965.sql en UTF-8 como propietario de los
   objetos o un rol autorizado para la tarea y las funciones. La migración es
   transaccional y comprueba los prerrequisitos. Reutiliza la tarea existente,
   preserva su estado activo o inactivo y fija */5 * * * *. Si falta la tarea
   o hay duplicados, aborta. Si encuentra al mantenimiento en ejecución,
   reintentar entre ejecuciones. No invocar el mantenimiento manualmente.
4. Comprobar el mismo job ID, las firmas, los permisos y los mensajes con
   acentos. Si el cron estaba activo, contrastar la siguiente ejecución
   automática con el historial y el diagnóstico de solo lectura. Si estaba
   inactivo, conservar su estado hasta recibir autorización.
5. Recargar la extensión 1.9.65 en un navegador de pruebas y volver a verificar
   histórico y conciliación antes de autorizar la reanudación o publicación.

Un fallo antes de COMMIT revierte toda la migración. Si se detecta un problema
después de instalar, coordinar la desactivación del cron y una corrección hacia
adelante. Restaurar el selector 1.9.64 reintroduciría la evidencia vacía como
criterio de borrado.

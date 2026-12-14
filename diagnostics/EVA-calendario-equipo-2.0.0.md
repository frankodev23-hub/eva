# EVA 2.0.0 · Calendario del conductor y Equipo

Los RPC publicados limitaban tanto el detalle como las marcas del calendario al día empresarial actual. La migración añade una consulta separada para fechas futuras, restringida a hojas publicadas para el conductor activo y su vínculo vigente. La consulta devuelve las paradas, documentos y datos de contacto disponibles para preparar la ruta. Los RPC de actividad y entregas conservan su límite de fecha en `America/New_York`.

Equipo utiliza el mismo selector accesible en los modales de edición e invitación. El formulario de invitación conserva el proceso de correo y activación. Si el correo ya está en el equipo o tiene una invitación, se indica que debe gestionarse desde la lista. El reenvío sigue siendo una acción explícita.

## Instalación

1. Verifica que esté instalada la migración de vínculos de conductores del PR #53. Desde una conexión administrativa SSL aprobada aplica `supabase/migrations/20261215090000_eva_driver_calendar.sql` con `psql -X -W -v ON_ERROR_STOP=1 -f`.
2. Confirma el COMMIT y ejecuta `diagnostics/eva-driver-calendar-verify.sql` con las mismas opciones. Publica el frontend mediante PR hacia `release/eva-fase-1` después de un resultado satisfactorio.
3. Comprueba con una cuenta de conductor autorizada una hoja publicada para mañana. La hoja debe aparecer en el calendario con sus paradas y con la actividad disponible desde su fecha. Comprueba el catálogo de Equipo con una cuenta administrativa.

## Reversión

Revierte primero el frontend. Ejecuta `diagnostics/eva-driver-calendar-rollback.sql` para restaurar los dos RPC anteriores. La migración y su reversión no reescriben rutas, entregas, empleados ni invitaciones.

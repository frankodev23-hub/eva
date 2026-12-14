# EVA 2.0.0 · Equipo, Conductores y Flota

La cuenta activa con rol Conductor que motivó la incidencia carece de locación principal y adicional. Los cuatro conductores activos del catálogo están en 009-NJ. El selector anterior ocultaba las cuentas sin coincidencia y la edición anterior del rol principal Conductor no persistía la locación principal.

Equipo y Conductores consultan el directorio autenticado `eva_driver_link_directory`. Las dos interfaces llaman a la misma operación transaccional de vinculación. El directorio indica las vinculaciones actuales y permite reconocer cuentas que necesitan corregir sus locaciones. Desde Equipo, un administrador puede asignar la locación autorizada y vincular el conductor al guardar. Al reasignar una cuenta, Despachos debe republicar cualquier ruta vigente que deba pasar al nuevo vínculo. Los registros de rutas, entregas y actividades históricas conservan sus referencias.

Facturación y Despachos incluyen los vehículos activos sin locación de la misma empresa. En Despachos se guarda el vehículo dentro de una hoja autorizada sin ampliar su ámbito de documentos. Flota mantiene la identificación histórica del vehículo al editarlo.

## Instalación coordinada

1. Confirma que el centro logístico previo esté instalado y que la rama de publicación contenga el PR #52.
2. Desde la raíz del paquete, ejecuta cada línea con la conexión administrativa aprobada y deja que `psql -W` solicite la contraseña. Verifica el código de salida de cada comando antes de continuar.

   ```powershell
   psql -X -W -v ON_ERROR_STOP=1 -f supabase/migrations/20261214230000_eva_driver_account_links.sql
   psql -X -W -v ON_ERROR_STOP=1 -f diagnostics/eva-driver-account-links-verify.sql
   ```

3. Tras el COMMIT y el verificador satisfactorio, publica mediante PR hacia `release/eva-fase-1` los archivos del paquete. En la primera prueba operativa, usa Equipo para asignar la locación autorizada al conductor afectado y guardar la vinculación. Revisa las rutas vigentes que requieran republicación.

## Reversión

Revierte primero el frontend a la publicación anterior. Antes de revertir SQL, revisa las reasignaciones posteriores y republica las rutas vigentes que aún conserven una vinculación desalineada. El script comprueba esta condición y aborta si pudiera quedar un acceso previo incorrecto.

```powershell
psql -X -W -v ON_ERROR_STOP=1 -f diagnostics/eva-driver-account-links-rollback.sql
```

El script restaura las definiciones anteriores y conserva los datos operativos existentes. Los vehículos creados sin locación siguen guardados y se pueden administrar de nuevo al reinstalar la corrección.

## Validación

- PGlite con definiciones del centro logístico previo. Se comprobó instalación, verificador, reversión, rol adicional, incompatibilidad de locación, permisos, reasignación confirmada, historial, retirada del acceso vigente, rechazo de duplicados y asignación de vehículos sin locación.
- Edge con Supabase simulado. Se comprobó el modal y sus mensajes de error y éxito, el selector de cuentas incompatible y las pestañas en escritorio claro de 1440 px y móvil oscuro de 390 px. En escritorio también se creó un vehículo sin locación y se seleccionó en Facturación y Despachos.
- La compatibilidad del catálogo y funciones preexistentes se contrastó con Supabase MCP en lectura. La aceptación con empleados reales requiere la publicación coordinada.

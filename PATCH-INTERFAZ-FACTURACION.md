# Parche de interfaz de Facturación – EVA

Este parche parte de la versión que ya incluye la consulta optimizada de NetSuite y la paginación completa. Reemplaza la interfaz de Facturación y agrega persistencia de grupos en Supabase.

## Archivos incluidos

- `app/netsuite-live.tsx`: filtros locales por vendedor, ruta y fecha; pestañas eliminables; grupos y panel lateral de historial. Conserva la integración de NetSuite y la paginación del parche anterior.
- `app/styles.css`: nueva distribución responsive.
- `app/eva-icon.tsx`: iconos de grupos, guardar y eliminar.
- `supabase/migrations/20261201070000_billing_route_folders.sql`: tabla y políticas RLS para guardar grupos/hojas en la base de datos.

## Instalación

1. Haz una copia de seguridad de esos tres archivos de `app/`.
2. Reemplaza los tres archivos de `app/` con los incluidos en este ZIP.
3. En Supabase, abre **SQL Editor**, pega y ejecuta el contenido de `supabase/migrations/20261201070000_billing_route_folders.sql`.
4. Ejecuta `npm run build` en tu proyecto y corrige cualquier error de entorno si aparece.
5. Publica la aplicación y vuelve a iniciar sesión en Employee → Facturación.

## Uso

- Los filtros de vendedor, ruta y fechas se aplican sobre los resultados que ya llegaron de NetSuite; no vuelven a consultar NetSuite.
- Cada hoja tiene su pestaña y un botón para eliminarla. Si eliminas la última hoja, EVA crea una hoja vacía nueva para que el libro nunca quede sin hoja activa.
- Crea un grupo desde el panel lateral, selecciónalo y pulsa **Guardar hoja actual**. Puedes agregar varias hojas al mismo grupo guardando cada una desde su pestaña.
- Pulsa el nombre de un grupo para recuperar sus hojas. Los grupos y sus hojas se guardan en Supabase y están disponibles para miembros activos de la empresa.
- El historial de exportaciones se movió al panel lateral. Su almacenamiento sigue siendo el historial local que ya tenía EVA; los grupos son los que se guardan en la base de datos.

## Pruebas

Se ejecutaron las pruebas existentes de NetSuite, facturación aplicable, exportación de rutas y agenda: **32 pasaron, 0 fallaron**.

No se pudo ejecutar `npm run build` en el entorno de preparación porque la instalación de dependencias no terminó antes del límite de tiempo. Ejecuta la compilación en tu entorno de desarrollo antes de publicar.

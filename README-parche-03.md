# EVA — Parche 03: infraestructura inicial

Migración aditiva, en una transacción. Requiere public.companies(id uuid) y roles Supabase anon/authenticated. No modifica módulos existentes ni habilita acceso desde navegador. Ejecutar primero en entorno de prueba. No repetir una migración ya aplicada.

Las 11 tablas conservan el registro original en JSONB y generan claves de texto; los índices sobre fechas son textuales, no aptos para ordenar fechas estadounidenses cronológicamente. La siguiente fase deberá convertir fechas e importes a tipos SQL, validar claves y cabeceras, autorizar empresa y cuenta NetSuite, y publicar mediante transacción. No se implementa aún importación, borrado de filas ausentes, reconciliación, planificación, retención ni avance automático de checkpoints. Las frecuencias son metadatos, no tareas activas. Customers e Items siguen siendo snapshots según el conector 02. Las claves vacías permitidas se conservan como cadena vacía; no atribuir inventario sin ubicación a una ubicación real. No sumar totales repetidos por línea. No almacenar tokens o credenciales en payload ni errores.

Verificación posterior (SQL Editor):
```sql
select source, search_id, target_table, snapshot, interval_minutes from eva_sync.sync_sources order by search_id;
select tablename, rowsecurity from pg_tables where schemaname='eva_sync' order by tablename;
```
Esperado: 11 fuentes, 19 tablas, todas con RLS. Sin políticas de cliente: acceso denegado por defecto. No se ejecutó contra PostgreSQL en el entorno de creación; validar antes de producción.

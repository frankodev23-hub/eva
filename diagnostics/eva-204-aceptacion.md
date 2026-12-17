# Dictamen de aceptación de EVA 2.0.4 · 16 diciembre 2026, 23 h 20 ET

**Publicación retenida.** Código de aplicación bddd2ee, rama fix/eva-204. La revisión que contiene este informe agrega pruebas y documentación. El historial incluye 21b210f y las correcciones #74 a #77. Se verificó el recibo #77 con scripts/eva-release.mjs. El despliegue productivo 6b23544c9643da07966243da sigue activo y bloqueado. No hubo push ni compilación remota.

## Matriz de lectura

Cada perfil se ejercitó desde NJ y NC. Cada dirección probó cinco clientes, uno inactivo y uno sin asignación entre ellos, y un Internal ID coincidente en otra compañía. El denominador corresponde a clientes de la compañía propia. La otra compañía quedó excluida en todos los casos.

| Perfil | Producción 2.0.3, muestra anterior de solo lectura | Supabase Postgres 17 local por locación | Chrome local NJ y NC |
|---|---|---|---|
| Propietario | NJ y NC admitidos | 5/5 | — |
| Administrador | — | 5/5 | — |
| Facturación | NJ permitido y NC denegado desde NJ | 5/5 | Sí |
| Cuentas por cobrar | — | 5/5 | Sí |
| Ventas General | — | 5/5 | Sí |
| Secretaría | — | 5/5 | Sí |
| Despachos | — | 5/5 | Sí |
| Operaciones | — | 5/5 | Sí |
| Conductor | NJ y NC denegados desde NJ | 5/5 | Sí |
| Otros empleados activos | — | 5/5 | Sí |
| Vendedor | Solo propio NJ, ajenos denegados | Solo cartera 1/5 | Sí |
| Subvendedor | — | Solo cartera 1/5 | Sí |
| Mixto con Subvendedor y Facturación | — | Solo cartera 1/5 | — |
| Rol comercial adicional sin cartera | — | 0/5 | — |
| Empleado inactivo | — | 0/5 | — |

## Evidencia y alcance

- Suite general con 267 aprobadas, cero fallidas, canceladas u omitidas. Compilación Next correcta. El parentesco Git y la suite son evidencia de regresión. Falta una aceptación de extremo a extremo con servicios reales para las operaciones móviles, invitaciones, presencia y sincronización.
- 30 combinaciones × 6 clientes × 20 comprobaciones, 3600 coincidencias en PostgreSQL y la misma matriz en PGlite. Incluye catálogo, ficha, RLS, búsqueda, Internal ID, RPC, contexto de Facturación, impresión, facturas, créditos, pagos, saldos y vencidos, histórico, Commercial y Score. Se verificaron agrupaciones, tendencia, resumen y CSV con propietario, administrador, vendedor y Ventas General. Se bloquearon actualizaciones directas de clientes y cambios de detalles por el conductor. No se ejercitaron todas las mutaciones de rutas e incidencias con identidades reales.
- 20 sesiones de Chrome con respuestas locales y autenticación sintética. Navegación de empleado con customerId, búsqueda, ficha, factura y pago. La URL no abre por sí sola una ficha. No se verificó visualmente cada gráfico o descarga real.
- Base desechable sin red public.ecr.aws/supabase/postgres:17.11.0.018. Se reconstruyó el esquema EVA con las migraciones históricas, definiciones de respaldo y lectores publicados. Se normalizaron finales de línea antes de comparar hashes. Se recuperó la definición de eva_exact_document_rows vigente en producción. No se desactivaron las guardas de las cuatro migraciones. Auth y Storage parciales, Realtime simulado. No equivale a un proyecto completo con GoTrue, PostgREST, Storage y Realtime operativos.
- Para repetir en una base desechable ya migrada, una sola compañía sintética 11111111-1111-1111-1111-111111111111, sin empleados ni clientes, usar psql con ON_ERROR_STOP=1 y PGOPTIONS=-cEVA.offline_fixture=bddd2ee para diagnostics/fixtures/employee-customer-postgres.sql. La carga y la matriz terminan en ROLLBACK. Nunca ejecutar fixtures en producción. La variante en memoria se ejecuta con node diagnostics/eva-customer-access.mjs. Para Chrome usar el entorno de prueba de diagnostics/eva-customer-access.md.

## Finanzas y programación

Producción, 4632 clientes CAD. Commercial tiene 1985 clientes puntuados. Hay 2609 registros de Score actual, todos provisionales, 1665 valores de score, 1887 con exposición registrada y 2531 con documentos históricos. Los documentos no acreditan por sí solos el comportamiento de pagos. Hay 2122 instantáneas financieras provisionales de 1725 clientes y 1736 filas históricas de 1725 clientes en dos días. No hay evaluaciones integrales confirmadas. La cobertura real de la metodología nueva de pagos sigue sin medirse en producción. El ensayo aislado validó COD 6, Net 7 14, Net 15 20, Net 21 29 y Net 30 37, aplicaciones completas, pagos parciales, términos desconocidos y duplicados.

La última siembra procesó 2609 solicitudes de 22 h 30 a 22 h 32 ET. Ocho entradas financieras, cero pendientes y forced=false. La captura sigue en independent_attestation_pending. No se forzaron certificaciones ni se cambió la cola. La última ejecución terminó a las 22 h 58 ET y la publicación de datos a las 23 h 00. A las 23 h 20 no se acreditó continuidad de los ciclos de 2 y 5 minutos. No se obtuvo un diagnóstico visible de Chrome que determine la causa. Verificar la próxima rotación, las ocho fuentes, el avance de publicaciones y el motivo de la pausa antes de aprobar.

## Migración y reversión

Seguir diagnostics/eva-publicacion.md. Las cuatro migraciones se ensayaron después de la base #77, en este orden. No ejecutar indiscriminadamente las migraciones antiguas por orden de archivo.

1. 20261216214000_eva_score_payment_behavior.sql
2. 20261216215000_eva_score_settled_behavior.sql
3. 20261216216000_eva_score_queue_resume.sql
4. 20261217000400_eva_customer_read_scope.sql

Antes de aplicar, guardar fuera del repositorio los DDL, propietarios, privilegios y políticas vigentes de los lectores, asignaciones y tablas afectadas. Registrar hashes y confirmar que no cambiaron desde la validación. Verificar respaldo recuperable, reservas y ausencia de ejecución financiera concurrente. Detener ante cualquier diferencia. Registrar cada transacción confirmada y recargar el esquema PostgREST. Repetir la matriz con identidades autorizadas en un proyecto integrado antes del despliegue.

Si una transacción falla, revertirla y comprobar el último recibo. Si ya se confirmó, detener la promoción. Si se publicó la interfaz, restaurar el deploy anterior y comprobar el bloqueo. En orden inverso, restaurar los lectores y políticas desde el DDL previo, comprobar el alcance de customers_read y customer_eva_details_field_scope y retirar las políticas nuevas dentro de la misma transacción. Revocar accesos nuevos a eva_customer_payments. Restaurar eva_seed_financial, eva_score_activity_step y eva_score_read desde original en private.eva_queue_resume_backup, private.eva_behavior_worker_backup y private.eva_behavior_reader_backup respectivamente, solo si coincide la versión instalada. Conservar original_source_run_id, colas, cachés e históricos. No hacer restauraciones globales ni DROP CASCADE. Recargar PostgREST y validar RLS, escritores y despliegue. La reversión posterior al commit requiere un ensayo integrado.

Netlify informó 1000 créditos del plan, ninguna cuota marcada como excedida y builds habilitados. Saldo restante sin confirmar. No gastar créditos hasta cerrar los bloqueos.
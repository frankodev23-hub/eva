# EVA 1.9.48 — actualización de saldos abiertos

1. Pausar sincronización financiera y esperar que termine la ejecución.
2. Aplicar la migración `supabase/migrations/20261209030000_ev_open_balance_refresh.sql` una sola vez en SQL Editor de Supabase (transacción completa).
3. Copiar los archivos del ZIP a la raíz del repositorio, conservando rutas. Recargar extensión EVA en chrome://extensions en la computadora con NetSuite. Reiniciar el frontend si está abierto. Autorizar de nuevo y activar sincronización.
4. Confirmar publicaciones openInvoices y openCreditMemos en consola. Revisar `select * from eva_sync.ev_open_document_review order by amount_remaining desc;` en SQL Editor. Repetir conciliación habitual por cliente.

Los reportes 2883 y 2884 se descargan dos veces, con comparación exacta, y actualizan documentos por internal_id sin depender de cambios en last_modified_at. Los ausentes se conservan; no se certifica completitud. El ciclo es secuencial: cinco minutos es un objetivo, no garantía. Se conserva el saldo de la última captura abierta ante incrementales abiertos con igual timestamp; un estado cerrado explícito no se bloquea. Los importes protegidos se registran como open_balances_preserved en el resultado de publicación incremental. La conciliación de transferencia del cargador original se ejecuta antes de esa protección. Las capturas abiertas generan también un registro de ejecución en la fuente original por la clave foránea existente. No se ha implementado verificación independiente automática de ausentes. No ejecutar la ruta genérica de staging para las dos fuentes nuevas: usan RPC dedicada.

Pruebas locales: CSV reales 2883 (1923 documentos, 3019305.69 USD) y 2884 (740, 54727.80 USD), pruebas Node de parser, scheduler y alarma. SQL no ejecutado contra Supabase; probar primero en entorno de prueba o con respaldo. No se ejecutó build completo ni conexión NetSuite real.

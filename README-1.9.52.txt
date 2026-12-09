Base: 1.9.51. Pausar y esperar fin de operaciones en todos los equipos antes de instalar.
Ejecutar primero supabase/migrations/20261209040000_ev_background_lease.sql en SQL Editor.
Extraer sobre el repositorio, recargar extensión Chrome y reactivar sincronización.
Nuevo lease financiero de 3 minutos, renovación cada 15 segundos, comprobación antes de publicar. Los turnos anteriores y manuales conservan su vencimiento original. No se eliminan turnos ajenos. Espera global de 30 segundos sin repetir eventos consecutivos.
Consola: estado compacto a la izquierda, métricas a la derecha, historial inicial y fecha con mes abreviado.
Pendiente: conciliación automática, comprobación de ausentes y optimización de capturas NetSuite. Diagnóstico SQL opcional, solo lectura. No se cambian saldos.
Validación: sintaxis JS, transpilación TSX y prueba existente de planificación. No se ejecutó migración ni prueba Chrome/NetSuite ni build completo.

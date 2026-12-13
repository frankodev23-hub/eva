EVA 2.0.0 — candidato local

Componentes: migración 20261210050000_eva_200_reporting.sql, panel de ventas
con resumen y página separados, consola financiera con versiones de la
generación, y extensión 2.0.0 (protocolo 7). La activación en producción
requiere autorización independiente.

Validación en copia aislada
1. Restaurar el respaldo de 1.9.65 en PostgreSQL 17 sin red ni puertos con
   cron.launch_active_jobs=off. Seguir EVA-verificacion-final-respaldo.txt
   para las diferencias de la distribución administrada.
2. Aplicar la migración local con ON_ERROR_STOP. Si falla, comprobar el
   rollback antes de corregir. Preparar la caché con llamadas individuales a
   eva_compact.prepare_next_eva_report() en el contenedor, hasta que devuelva
   idle. Cada llamada procesa como máximo un tramo y se confirma por separado.
3. Ejecutar tests/eva_200_reporting_verify.sql, tests/eva_200_financial_verify.sql,
   tests/eva_200_benchmark.sql, npm test, npm run build y git diff --check.
   La prueba de ventas exige que los 24 meses del respaldo de diciembre
   estén indexados; una tabla indexada no acredita que el mes esté completo.
   Los tests financieros modifican datos de la copia dentro de ROLLBACK.
4. Medir el p95 bajo volumen y contención comparable. Verificar la
   autorización de administrador, vendedor y usuario ajeno, contrastar
   ventas, cobranzas, cantidades y GNA con NetSuite y obtener dos
   conciliaciones de corte validado antes de autorizar el lanzamiento.
   Las generaciones comparables por frescura siguen siendo provisionales
   mientras no exista un corte común acreditado por NetSuite.

Instalación futura
1. Confirmar el respaldo lógico restaurable y el punto de traspaso.
2. Con autorización, aplicar solamente la nueva migración como propietario
   de los objetos y del cron. No reaplicar los SQL de 1.9.65. La migración
   es transaccional, agrega un cron distinto de reportes y no cambia el
   job de mantenimiento existente. El job prepara un tramo por turno,
   intenta respetar los leases activos y no coincide con los minutos
   programados del job de mantenimiento. No acelera los turnos financieros.
3. Supervisar cron, firma mensual, cobertura, registros de fase, versiones
   de fuentes y errores. La extensión anterior sigue usando los RPC
   financieros existentes. Publicar el frontend y la extensión 2.0.0
   juntos cuando se cumplan las puertas de exactitud y rendimiento.
   No presentar como cero un mes pendiente de cobertura o preparación.

Recuperación
Antes de COMMIT, dejar que se revierta la migración ante un fallo. Después
de COMMIT, si hay un problema, con autorización pausar únicamente el cron
eva-200-sales-reporting y volver al frontend anterior. El frontend 1.9.65
conserva sus RPC y puede volver a intentar preparar caché al abrir el panel.
Conservar tablas, captura y observaciones para diagnóstico. Si se necesita
retirar cambios del servidor, usar una migración correctiva revisada que
restaure el cuerpo previo de ev_financial_check y retire solo los hooks
nuevos de observación que causen el impacto. No retirar restricciones ni
disparadores de retención de 1.9.65. Mantener datos definitivos, historial
financiero, staging y respaldos.

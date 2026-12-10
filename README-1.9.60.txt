EVA 1.9.60 — Actividad local y diagnóstico.
Aplicar sobre 1.9.59. Actualizar frontend y extensión conjuntamente (controlVersion 4).
Limpieza total o de errores, autorizada mediante ev_stage_authorize, serializada con las escrituras de actividad. No elimina datos de Supabase ni modifica el progreso. Exportación .log del filtro activo. Retención de hasta 1000 eventos nuevos; no recupera eventos anteriores descartados.
Diagnóstico RPC: HTTP, código, mensaje, detalle y sugerencia si el servidor los devuelve; espera histórica prevista. No se registran cuerpos de solicitudes ni cabeceras de autorización. Revisar el log antes de compartirlo: los mensajes SQL pueden contener datos de negocio.
Sin migraciones. Pruebas EV locales 39/39; build completo y validación real pendientes.

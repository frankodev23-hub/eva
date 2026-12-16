# EVA 2.0.1 — período móvil y cobros adicionales

## Período y evidencia

La fecha civil de evaluación se obtiene en la zona IANA configurada para cada empresa. CAD Import usa America/New_York. Una empresa con una política de Score activa necesita una zona válida antes de evaluar. El inicio es la fecha civil menos doce meses calendario, con ajuste al último día del mes cuando no existe el día original. Ambos extremos se incluyen. Las obligaciones abiertas anteriores permanecen en los factores de exposición (proporción vencida y antigüedad), pero no cuentan como nuevas facturas evaluables del período.

La puntualidad usa la última fecha efectiva de las aplicaciones de pago que liquidan por completo una factura. La factura debe tener vencimiento oficial, estado contable de liquidación, saldo exactamente cero y aplicaciones positivas, depositadas, fechadas, de la misma empresa, factura, cliente y moneda. La suma de aplicaciones debe coincidir exactamente con el importe oficial. Se excluyen claves ambiguas, aplicaciones no verificadas, ajustes y pagos excluidos. El cero de NetSuite, por ejemplo ".00", se reconoce con precisión decimal. La evidencia acreditada cuenta una sola vez por factura. Para calcular el factor de puntualidad se requieren al menos cinco liquidaciones verificadas. Este factor no se replica en el de comportamiento histórico. No se modifican los pesos ni los umbrales de política, y se mantienen sin evaluación los factores todavía carentes de evidencia.

La consulta sobre datos existentes del 16/12/2025 al 16/12/2026 obtuvo 2.934 cabeceras contables, 2.933 vencimientos y 663 liquidaciones verificables en 557 clientes (199 puntuales y 464 tardías). Ningún cliente tiene cinco liquidaciones verificables en ese conjunto. La simulación de la unión deduplicada con la captura conciliada de facturas abiertas obtuvo 45 clientes que cumplirían los mínimos, con 35% de confianza. La distribución estimada fue 14 Excelente, 9 Saludable, 11 Estable y 11 por debajo de 60. La simulación no persiste cambios ni genera alertas. La producción conserva 11 evaluaciones y los 1.985 snapshots comerciales.

TIENDA ECUADOR LLC (23696) conserva un documento contable evaluable, INV367231, y ningún cierre verificable en las fuentes sincronizadas consultadas. No se extrapolan fechas de vencimiento ni se suman las líneas comerciales como si fueran el total contable. El trabajo histórico registrado cubre bloques de ventas, órdenes y despachos. La recuperación adicional de los reportes contables con los filtros existentes quedó pendiente porque el piloto de NetSuite pidió iniciar sesión y venció antes de descargar. No se importó ni se escribió un registro real.

## Cobros adicionales

Los cobros adicionales usan una entidad separada de los resultados de entrega. La hoja, sus facturas y el saldo contable no cambian. Los centavos de una única recepción se distribuyen entre facturas elegibles. El servidor comprueba el conductor efectivo y su parada vigente, el saldo sincronizado, la exclusión de documentos programados, la coincidencia del importe total, las versiones de revisión y la ausencia de cobros incompatibles. Las referencias de cheque o transferencia se guardan en la recepción, no una vez por factura. Los comprobantes son privados. Se reutilizan la idempotencia de eventos, los avisos por cartera y el panel de revisión de Cobranzas.

El informe del conductor distingue el importe programado, cobros de ruta y cobros adicionales. La revisión conserva lo reportado y audita diferencias. Los cobros confirmados internamente permanecen protegidos de otra recepción incompatible hasta que exista un mecanismo que reconozca una aplicación contable exacta. La reducción de un saldo por sí sola no acredita que se haya liquidado un cobro determinado.

En PostgreSQL 17 aislado, dos conexiones intentaron registrar la misma factura: se aceptó una sola recepción, se registró un aviso y el registro competidor fue rechazado. La prueba de interfaz a 390 px usó datos controlados, un cheque, dos aplicaciones y confirmación en Cobranzas. NEWARK y MIX de producción no se modificaron.

## Migraciones

- 20261216200000: período móvil y período de evaluación en la matriz.
- 20261216201000: cobros adicionales, auditoría y protección contra duplicación.
- 20261216202000: liquidaciones verificables y puntualidad admisible.

El verificador y las reversiones están con estas migraciones. Revertir la exposición de cobros deshabilita sus RPC y conserva el historial de operaciones.

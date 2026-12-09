EVA 1.9.55 — revisión parcial del centro de control
Base: 1.9.53 + parche 1.9.54. Sin migraciones.
Resumen de duraciones reales, histórico separado, barras por fuente, gráfico de diferencias, filtro histórico y corrección de estado. Operaciones manuales en configuración.
Reduce llamadas redundantes de renovación de lease durante staging (máximo una comprobación explícita cada cinco segundos, heartbeat existente intacto). No cambia lotes de 500 ni la doble captura secuencial. No se garantiza mejora de tiempos. No incluye concurrencia de descargas, ETA global ni auditoría de cobertura. Validar build y operación real antes de producción.

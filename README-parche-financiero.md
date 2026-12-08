# EVA — sincronización financiera independiente

Instalar solamente en la computadora financiera. No recargar la extensión ni reiniciar el equipo que ejecuta el histórico.

1. Extraer sobre la raíz del repositorio.
2. En chrome://extensions recargar EVA CAD (1.9.39).
3. Reiniciar el frontend local si es necesario y abrir /business/ev-import. Mantener backend local y NetSuite disponibles.
4. Activar / renovar sincronización financiera. El programador solo procesa seis fuentes; no procesa ventas, órdenes, despachos ni inventario.

No requiere migración SQL ni Git. La carga de saldos y clientes usa capturas completas existentes; los documentos usan el mecanismo incremental existente (desde ayer si no hay checkpoint). Esto NO constituye una carga inicial completa de documentos antiguos. No interpretar ausencia de documentos como saldo cero. No se modificó la ficha financiera ni el proceso histórico. Las publicaciones siguen siendo provisionales. Validar en Supabase y NetSuite antes de confiar en los resultados.

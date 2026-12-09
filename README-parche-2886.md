# EVA — pagos no aplicados 2886 (provisional)
1. Pausar sincronización y guardar copia del repositorio.
2. Extraer ZIP sobre la raíz EVA. Ejecutar la nueva migración 20261208053000 en SQL Editor de Supabase una sola vez.
3. Reiniciar frontend local y recargar extensión Chrome 1.9.42. Activar sincronización financiera.
4. Revisar fuente unappliedPayments en el monitor y ficha de cliente 23611.
La extensión verifica encabezados, claves, importes, pie de control y dos capturas idénticas. No certifica cobertura independiente de NetSuite; conserva registros ausentes físicamente y muestra únicamente los de la última captura provisional. Rechaza capturas vacías. No usar la diferencia provisional como saldo oficial; la ficha usa customer_balances cuando disponible. El reporte no acredita cobertura de pagos totalmente no aplicados. No se modifican históricos. La corrección de publicación inicial conserva estado validated sin forzar published. No se ha ejecutado SQL en Supabase ni compilación completa Next.js. No hay control manual individual nuevo. Validar en entorno de prueba antes de producción.

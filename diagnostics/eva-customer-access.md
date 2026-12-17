# EVA 2.0.4 · Consulta de clientes · 16 diciembre 2026

**Publicación pendiente.** Producción 2.0.3, revisión 21b210f. Muestreo de solo lectura con identidades de membresías existentes bajo el rol authenticated, en transacción revertida. Se comprobaron visibilidad por RLS, consulta financiera, observación y admisión de la RPC de facturas. El resultado permitido no certifica una cantidad de documentos. Un rechazo de facturas devolvió 42501.

| Perfil | Producción, muestra real | Candidata SQL desde NJ y desde NC | Chrome local en ambas |
|---|---|---|---|
| Propietario | NJ y NC permitidos | 5/5 | — |
| Administrador | Sin muestra | 5/5 | — |
| Facturación | NJ permitido, NC denegado desde NJ | 5/5 | Sí |
| Cuentas por cobrar | Sin muestra | 5/5 | Sí |
| Ventas General | Sin muestra | 5/5 | Sí |
| Operaciones | Sin muestra | 5/5 | — |
| Conductor | NJ y NC denegados desde NJ | 5/5 | Sí |
| Vendedor | Propio NJ permitido, ajenos NJ y NC denegados | Solo propio 1/5 | Sí |
| Subvendedor | Sin muestra | Solo propio 1/5 | Sí |
| Operaciones + Subvendedor + Facturación | Sin muestra | Solo propio 1/5 | — |
| Vendedor sin cartera | Sin muestra | 0/5 | — |
| Empleado inactivo | Sin muestra | 0/5 | — |

La asignación comercial restringida prevalece en perfiles mixtos. En la reproducción local del esquema anterior, Subvendedor veía otro cliente de su misma locación en catálogo, finanzas y búsqueda. Esta observación requiere confirmación en un entorno con esa membresía.

## Evidencia reproducible

Ejecutar desde la raíz con las dependencias instaladas mediante `node diagnostics/eva-customer-access.mjs`. El archivo SQL de fixtures es un extracto para PGlite con esquema parcial y funciones de referencia. Nunca instalarlo en Supabase. Se insertan datos sintéticos en memoria y se aplican las migraciones de Score y consulta. El log muestra primero la referencia anterior y luego los identificadores permitidos y cantidad de discrepancias.

- 24 perfiles por locación y rol combinados, cinco clientes internos (dos por locación y uno sin asignación), incluido un inactivo, y un ID repetido en otra compañía. 20 comprobaciones por combinación de perfil y cliente, 2880 en total, cero discrepancias.
- Se cubren catálogo, ficha, RLS, búsquedas, Internal ID, RPC de documentos, impresión, facturas, créditos, pagos, saldos y vencidos, histórico comercial, Commercial y Score. Hay pruebas adicionales de agregados, consultas de gráficos, ventas, exportación y cartera para perfiles seleccionados.
- Las actualizaciones directas de clientes se rechazaron en los 24 perfiles de prueba. El conductor tampoco pudo insertar o cambiar detalles. Los permisos y tablas del laboratorio son parciales. Queda pendiente validar el conjunto de operaciones de entregas y administración de empleados en un entorno integrado.
- Para Chrome usar Next local en 127.0.0.1:32648 con NEXT_PUBLIC_SUPABASE_URL=https://test.supabase.co y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=fixture-only. Ejecutar el mismo diagnóstico con EVA_SCOPE_BROWSER=1, EVA_ACTIVATION_TEST_URL=http://127.0.0.1:32648 y EVA_PLAYWRIGHT_TEST_MODULE apuntando a playwright-core/index.mjs. Se interceptan las llamadas con sesiones sintéticas y respuestas locales. Se prueba la URL de empleado con customerId, búsqueda, ficha, factura y pago. La URL no implementa apertura directa de ficha. Las RPC por ID se prueban aparte.
- Suite general de 267 pruebas aprobada sin omisiones. Compilación local correcta.

Antes de publicar, validar la migración en una copia completa de Supabase con las definiciones vigentes, usar sesiones reales de los perfiles faltantes, comprobar exportaciones y gráficos en pantalla y repetir los controles negativos de escritura y aislamiento. Mantener el bloqueo financiero y de publicación.
# EVA 2.0.3 · Informe de validación y publicación futura

**Publicación suspendida.** El alcance vigente es desarrollo local, pruebas aisladas y consultas autorizadas de solo lectura. Producción permanece en EVA 2.0.2.

## Base y entorno

La equivalencia de la base de desarrollo quedó confirmada. El administrador verificó que el merge productivo del PR #72, `4b004130`, y `e6c90a5` tienen el mismo árbol. En la copia local se comprobó que `e6c90a5^{tree}` es `c786d8d2fdd5051614d7ef456bc8d578691c5108`. La comparación de contenido queda cerrada aunque el objeto del merge no esté presente en esta copia.

La candidata funcional revisada es `fcb2337` en `fix/eva-203`. Frontend local en `http://localhost:3203` y API en el puerto 8000. Mantener `.env.local` fuera de Git y trabajar en `.eva-203`.

## Resultados y aceptación pendiente

- **Validación conservada.** 238 pruebas automatizadas aprobadas, sin omisiones, junto con compilación, `git diff --check` y regresiones SQL aisladas. La prueba de créditos en navegador verificó registro, edición, reapertura, filtros por locación y mes, reporte y XLSX de PH, Mix y GNA. Usa respuestas aisladas e invoca el exportador Python real. Se puede repetir con `EVA_PLAYWRIGHT_TEST_MODULE` configurado ejecutando `node diagnostics/eva-credit-workspace-browser.mjs`.
- **Facturación.** Business confirmó que volvió a listar los cuatro conductores. En aislamiento se comprobó el orden NJ/NC, el acceso de un conductor sin cuenta y las asignaciones entre locaciones. Queda pendiente la lectura del selector en NJ y NC con una sesión real de Employee Facturación. La aceptación en producción se limita a lectura.
- **EVA Score.** Las pruebas aisladas cubren el mínimo de tres documentos, tres liquidaciones para puntualidad, el límite de doce meses, ciclos de actividad, deuda anterior, confianza e historial. Supabase MCP devuelve `MCP authentication required` tanto al sondeo como al diagnóstico. La comparación de 4.632 clientes frente a las 1.719 evaluaciones de referencia se mantiene pendiente de una conciliación vigente y admisible.

## Resolución segura de la ausencia documental

1. Con acceso autorizado, ejecutar `eva-203-financial-retained-document.sql`, que abre una transacción de solo lectura. Seleccionar el intento fresco vinculado a su propia publicación y cotejar contador, huellas, causas e identificador interno protegido.
2. Comparar el estado registrado en esa publicación con la factura y su versión más reciente. `missing_retained=1` cuenta un documento protegido. Su admisibilidad se determina por la evidencia vinculada y el verificador `private.eva_documentary_absences_resolved`. El contador por sí solo no identifica el documento ni acredita su resolución.
3. Si una exclusión ya fue confirmada, comprobar que corresponde al mismo Internal ID y que el evento autoritativo y su revisión cumplen el corte de la corrida. Si hay una liquidación o cambio de estado, verificar el saldo, la moneda, la identidad y la versión en la fuente autorizada. Con esa evidencia, preparar la recuperación mediante el sincronizador ordinario y una nueva conciliación. Cualquier corrección de datos queda fuera de la autorización vigente.
4. Ante ausencia de evidencia o contradicciones, mantener el documento protegido. Ejecutar la simulación únicamente con conciliación admisible, sin guardar puntajes. Informar distribución, confianza, estados y diferencias respecto a las evaluaciones vigentes.

## Seis migraciones pendientes

| Migración | Contenido y validación | Reversión |
|---|---|---|
| `20261216206000` | Vinculación automática al convertir un empleado en Driver. La regresión aislada comprueba alta, repetición y retiro del selector al cambiar de rol. | `eva-driver-auto-link-revert.sql` restaura RPC y elimina el trigger nuevo. Conserva los vínculos y su historial. |
| `20261216207000` | Función privada para fechas de compra, inactividad y reinicio del ciclo. La prueba aislada cubre el calendario y años bisiestos. | La función privada puede conservarse tras revertir las integraciones financieras. |
| `20261216208000` | Trabajador de la política de actividad en borrador. La prueba aislada comprueba la cola, evidencia, historial y reversión. | `eva-financial-activity-worker-revert.sql` revierte este trabajador y sus lectores en conjunto. Desactiva la política nueva y restaura la proyección anterior, conservando snapshots. |
| `20261216209000` | Proyección financiera en ficha, matriz y filtros mediante RPC autorizadas. La prueba aislada comprueba coincidencia y exclusión de Driver. | Usar la misma reversión conjunta de `20261216208000`. |
| `20261216210000` | Normalización de locación en líneas de créditos y compatibilidad con filas legadas. La prueba aislada compara edición, aislamiento y reportería. | `eva-credit-report-location-revert.sql` restaura la función anterior sin modificar registros. |
| `20261216211000` | Catálogo operativo y asignación de rutas entre locaciones con control de empresa, documentos y permisos. Verificador `eva-billing-operational-crew-verify.sql`. | `eva-billing-operational-crew-revert.sql` restaura los controles previos. Conserva las asignaciones ya registradas. |

## Secuencia futura, condicionada a autorización expresa

1. Cerrar la aceptación real de Employee Facturación y el diagnóstico financiero. Preservar la evidencia de simulación y las pruebas vinculadas al SHA que se vaya a publicar.
2. Tener disponibles las definiciones instaladas, verificadores y reversión. Tras autorización, instalar las migraciones en el orden de la tabla. Mantener el trabajador financiero en borrador hasta verificar su evidencia y obtener autorización de activación.
3. Tras autorización de publicación, verificar CI y vista previa antes de coordinar un único despliegue. Si falla una comprobación crítica, aplicar la reversión correspondiente y verificar que las rutas, cobros e históricos permanezcan accesibles conforme a sus permisos.
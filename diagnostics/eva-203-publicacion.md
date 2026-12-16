# EVA 2.0.3 — validación y publicación futura

La autorización vigente permite desarrollo local, pruebas aisladas y consultas autorizadas de solo lectura en producción. El procedimiento de publicación permanece suspendido.

## Antes de proponer una publicación

1. Reconciliar la rama local con el objeto exacto del merge del PR #72 desde una conexión Git autorizada. La base local es el head verificado del PR, `e6c90a5`. Revisar las diferencias con la rama de producción y conservar las correcciones operativas de 2.0.2.
2. Aplicar las migraciones en un entorno aislado con las definiciones reales de 2.0.2 y probar sus verificadores, sus reversiones y una segunda ejecución de la cola. Probar empleado convertido, conductor inactivo, historial, RLS y alcance por empresa.
3. Obtener una conciliación documental vigente, vinculada a su publicación, con las ausencias resueltas mediante el verificador oficial. Simular la política de actividad sobre la cartera completa y comparar con las 1.719 evaluaciones de referencia. Documentar cambios, exclusiones y casos anómalos.
4. Completar la aceptación en navegador para captura y edición de créditos. Comparar cada reporte y su XLSX con el resultado autorizado, incluyendo líneas repetidas de Mix/GNA, unidades, distintos lotes y vencimientos desconocidos.
5. Ejecutar `npm test` con la ruta autorizada de Playwright y `EVA_ACTIVATION_TEST_URL` apuntando al servidor local construido con un endpoint simulado. Ejecutar `python -m unittest backend.test_credit_reports`, `npm run build` y `git diff --check`. Medir rendimiento con un volumen representativo.

## Tras autorización expresa de publicación

1. Verificar que el commit autorizado incorpore las migraciones y las reversiones. Hacer push del commit a la rama aprobada y abrir el PR a la rama de producción correspondiente. Comprobar CI y vista previa del SHA exacto.
2. Capturar definiciones y mediciones de referencia. Aplicar, en orden, `20261216206000`, `20261216207000`, `20261216208000`, `20261216209000`, `20261216210000` y `20261216211000` solo después de aprobar las preverificaciones. Verificar COMMIT, firma y permisos de las RPC, RLS y estado de borrador de la política de actividad.
3. Coordinar el merge con un único despliegue de Netlify. Verificar en producción el catálogo de conductores, encabezado y créditos mediante sesiones autorizadas. La aprobación de la política financiera requiere evidencia admisible y una comparación de cartera validada. Ejecutar la cola y comprobar ficha, matriz, exportaciones e historial después de esa aprobación.
4. Ante una regresión, ejecutar los procedimientos correspondientes de `diagnostics/`. La reversión financiera restaura la proyección vigente anterior y mantiene los snapshots históricos. Las restauraciones no recrean rutas ni alteran entregas o cobros.


## Verificaciones de datos y reversi?n

- El informe de solo lectura `eva-203-financial-retained-document.sql` coteja el identificador interno protegido con su factura, versi?n, saldo y exclusi?n confirmada a la fecha de corte. Un contador positivo requiere comprobar las evidencias de cada ausencia. Si la factura fue liquidada, verificar los datos autoritativos y volver a capturar mediante el flujo de sincronizaci?n existente. Si hay una exclusi?n, verificar su evento confirmado y su fecha efectiva. Conservar la protecci?n mientras exista una contradicci?n.
- `20261216211000` habilita las asignaciones entre locaciones y ofrece el selector operativo de Facturaci?n. Ejecutar `eva-billing-operational-crew-verify.sql` y conservar `eva-billing-operational-crew-revert.sql`. Verificar Business y Employee Facturaci?n con lectura real, y publicaci?n ?nicamente con registros aislados durante la aceptaci?n.
- Para revertir la lectura financiera revertir en conjunto `20261216208000` y `20261216209000` con `eva-financial-activity-worker-revert.sql`. El helper de calendario de `20261216207000` es privado y puede conservarse. Las reversiones de `20261216206000` y `20261216210000` est?n en `eva-driver-auto-link-revert.sql` y `eva-credit-report-location-revert.sql`.


## Aceptaci?n aislada en navegador

Con Next.js local en 3203 y `EVA_PLAYWRIGHT_TEST_MODULE` configurado, ejecutar `node diagnostics/eva-credit-workspace-browser.mjs`. El script crea y retira su ruta temporal de desarrollo, intercepta todas las solicitudes externas y usa el exportador Python real con registros de prueba. Comprueba el guardado y la reapertura de un borrador, la edici?n, los reportes de PH, Mix y GNA, y el contenido de los XLSX descargados. La aceptaci?n con cuentas reales de Facturaci?n sigue siendo una comprobaci?n independiente de solo lectura.

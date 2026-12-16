# EVA 2.0.3 — validación y publicación futura

La autorización vigente permite desarrollo local, pruebas aisladas y consultas autorizadas de solo lectura en producción. El procedimiento de publicación permanece suspendido.

## Antes de proponer una publicación

1. Reconciliar la rama local con el objeto exacto del merge del PR #72 desde una conexión Git autorizada. La base local es el head verificado del PR, `e6c90a5`. Revisar las diferencias con la rama de producción y conservar las correcciones operativas de 2.0.2.
2. Aplicar las migraciones en un entorno aislado con las definiciones reales de 2.0.2 y probar sus verificadores, sus reversiones y una segunda ejecución de la cola. Probar empleado convertido, conductor inactivo, historial, RLS y alcance por empresa.
3. Obtener una conciliación documental vigente, vinculada a su publicación, con `missing_retained=0`. Simular la política de actividad sobre la cartera completa y comparar con las 1.719 evaluaciones de referencia. Documentar cambios, exclusiones y casos anómalos.
4. Completar la aceptación en navegador para captura y edición de créditos. Comparar cada reporte y su XLSX con el resultado autorizado, incluyendo líneas repetidas de Mix/GNA, unidades, distintos lotes y vencimientos desconocidos.
5. Ejecutar `npm test` con la ruta autorizada de Playwright y `EVA_ACTIVATION_TEST_URL` apuntando al servidor local construido con un endpoint simulado. Ejecutar `python -m unittest backend.test_credit_reports`, `npm run build` y `git diff --check`. Medir rendimiento con un volumen representativo.

## Tras autorización expresa de publicación

1. Verificar que el commit autorizado incorpore las migraciones y las reversiones. Hacer push del commit a la rama aprobada y abrir el PR a la rama de producción correspondiente. Comprobar CI y vista previa del SHA exacto.
2. Capturar definiciones y mediciones de referencia. Aplicar, en orden, `20261216206000`, `20261216207000`, `20261216208000`, `20261216209000` y `20261216210000` solo después de aprobar las preverificaciones. Verificar COMMIT, firma y permisos de las RPC, RLS y estado de borrador de la política de actividad.
3. Coordinar el merge con un único despliegue de Netlify. Verificar en producción el catálogo de conductores, encabezado y créditos mediante sesiones autorizadas. La aprobación de la política financiera requiere evidencia admisible y una comparación de cartera validada. Ejecutar la cola y comprobar ficha, matriz, exportaciones e historial después de esa aprobación.
4. Ante una regresión, ejecutar los procedimientos correspondientes de `diagnostics/`. La reversión financiera restaura la proyección vigente anterior y mantiene los snapshots históricos. Las restauraciones no recrean rutas ni alteran entregas o cobros.

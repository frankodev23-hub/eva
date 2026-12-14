# EVA 2.0.0 · Búsqueda documental e invitaciones

## Inventario

- `app/exact-documents.tsx`, `app/global-search.tsx`, `app/netsuite-live.tsx`, `app/operations-ui.css`
- `app/pending-invitations.ts`, `app/portal.tsx`
- `supabase/migrations/20261214210000_eva_exact_document_lookup.sql`
- `diagnostics/eva-exact-document-verify.sql`, `diagnostics/eva-exact-document-rollback.sql`
- `tests/eva-exact-documents.test.mjs`, `tests/eva-pending-invitations.test.mjs`, este documento

## Instalación y verificación

1. Aplicar la migración con una conexión administrativa autorizada en una ventana segura, con `psql -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261214210000_eva_exact_document_lookup.sql`. Los cuatro índices se crean dentro de la transacción.
2. Confirmar el COMMIT y ejecutar `psql -X -v ON_ERROR_STOP=1 -f diagnostics/eva-exact-document-verify.sql`.
3. Publicar los archivos del inventario mediante un único PR hacia `release/eva-fase-1`. Validar el despliegue de Netlify antes de probar con cuentas operativas.
4. Con una cuenta autorizada para 009-NJ, buscar `cm - 231804` fuera del rango original, abrir su ficha y comprobar la fecha 23 de julio de 2026. Verificar que un usuario sin esa locación no obtenga la nota. Comprobar también el modal de Facturación, una factura cerrada, la vuelta a la lista original y la ficha de Ventas o Cobranzas.
5. Confirmar que las cuentas con acceso cargan su panel aunque la consulta de invitaciones se demore. Para ensayar reintentos, utilizar respuestas simuladas en un entorno de aceptación.

Para revertir, restaurar primero el frontend anterior y luego ejecutar `diagnostics/eva-exact-document-rollback.sql` con `ON_ERROR_STOP`. La reversión conserva las hojas y documentos existentes.

## Alcance verificado

La búsqueda exacta usa la identidad y el número normalizado. Cuando una factura o nota está en las dos fuentes, prevalece la versión sincronizada. El detalle de Ventas y Cobranzas muestra las líneas, aplicaciones y fechas disponibles y vinculadas en EVA. Solo Administración recibe costos estimados, utilidad y margen en el contexto de Ventas. Los documentos cerrados, pagados o sin saldo pueden consultarse. El servidor valida por separado su incorporación a una hoja.

La comprobación mediante MCP encontró CM231804 en la fuente sincronizada, abierta, con USD 5,70 de saldo, locación 009-NJ y sin exclusión documental. La prueba de navegador utilizó datos simulados. La prueba SQL aislada comprobó los dos orígenes, la ausencia de duplicados, el alcance de roles combinados, las exclusiones, la validación de hojas y la reversión.

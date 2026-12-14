# Diagnóstico y actividad comercial en EVA 2.0.0

## Estado medido en producción

Consulta MCP de solo lectura del 13 de diciembre de 2026 a las 22:55 NY. La última captura validada fue Ventas a las 19:04:15. No había ejecuciones en curso, leases vigentes, bloqueos en espera ni ejecuciones fallidas o canceladas en las seis horas consultadas. El intervalo de aproximadamente tres horas y 51 minutos sin nuevas capturas es real. Supabase no identifica si Chrome estaba cerrado, si la extensión estaba detenida o si venció una sesión local.

| Fuente financiera | Última publicación NY |
| --- | --- |
| Clientes | 18:46:24 |
| Saldos de clientes | 19:01:05 |
| Créditos abiertos | 19:01:11 |
| Facturas abiertas | 19:02:03 |
| Pagos sin aplicar | 19:02:10 |
| Aplicaciones de pagos | 19:02:15 |
| Facturas | 19:02:16 |
| Notas de crédito | 19:02:18 |
| Pagos | 19:02:20 |

Artículos publicó a las 18:58:19 e Inventario a las 19:01:25. La cobertura comercial observada a las 19:04:14 corresponde al 13 de diciembre. Los checkpoints de recuperación financiera por día cerrado llegaron al 12 de diciembre para facturas, notas de crédito, pagos y sus aplicaciones. El checkpoint general consultado no tenía filas. La hora «19:02» correspondía al máximo de las nueve fuentes financieras que consultaba el indicador anterior. El diagnóstico administrativo muestra por separado capturas validadas, publicaciones y cobertura, e incluye las demás fuentes registradas.

En el equipo sincronizador, abre Chrome en el perfil habitual, verifica la sesión de NetSuite y revisa el modo normal y el último evento en Configuración → NetSuite. Si solicita renovar la sesión de EVA, inicia sesión como administrador y utiliza «Renovar sesión». Confirma que las marcas de las fuentes avancen antes de atribuir la interrupción a un componente específico.

## Pestañas de NetSuite

El temporizador de cinco minutos de `MasterSync` se ejecutaba incluso con Configuración oculta. Consultaba los reportes 2868 de productos, 2869 de compras por producto y otros reportes heredados. El service worker los abría mediante `creditTab(url, false)`. Chrome creaba pestañas en segundo plano que seguían siendo visibles en la barra. La apertura con `active: true` corresponde a la acción explícita de preparar un borrador de crédito. La llamada del frontend a `window.open` de Facturación corresponde a la exportación solicitada a Google Sheets.

La actualización manual heredada queda en Configuración → NetSuite. Los Saved Searches 2876 y 2877 utilizan `diagnoseEv` y `readEvCsv` dentro de una pestaña autenticada existente. El paquete conserva este transporte, el manejo de errores, las ventanas y la cadencia del sincronizador. El inventario de extensiones instalado en el equipo remoto no es accesible desde Supabase.

## Extensión

`EVA-extension-2.0.0-diagnostico-administrativo.zip` tiene SHA-256 `D8715E387015714811FAA2211F2D1734C3FCBE3D9030C00A22B77E0ABE5D3C3F`. Se generó a partir del ZIP intradía r2. El único archivo de la extensión que cambia en el ZIP es `ev-background.mjs`, para verificar la identidad administrativa antes de devolver registros locales. El servidor comprueba la pertenencia activa a la empresa.

Tras confirmar migración y frontend, verifica el SHA-256 en el equipo sincronizador. Extrae el ZIP y actualiza la carpeta que usa la extensión desempaquetada existente. Cuando termine la descarga en curso, recarga esa extensión desde `chrome://extensions` en el mismo perfil y con la misma carpeta para conservar su identificador y estado local. Conserva la carpeta anterior para reversión. En Configuración → NetSuite, comprueba la sesión, el modo normal y la siguiente captura de ventas; confirma también las siguientes capturas de artículos e inventario. El test de la extensión usó un Chrome y un servidor simulados.

## Migración y reversión

Instala `supabase/migrations/20261215150000_eva_admin_sync_diagnostics.sql` con psql, SSL `verify-full` y `ON_ERROR_STOP=1`. Confirma el COMMIT y ejecuta `diagnostics/eva-admin-sync-diagnostics-verify.sql` antes de publicar el frontend. El cambio de la ficha añade saldo vencido desde la misma captura financiera que el saldo total. Los importes y los documentos siguen sujetos al acceso a la parada.

Para volver a la versión anterior, revierte la publicación del frontend y ejecuta `diagnostics/eva-admin-sync-diagnostics-rollback.sql`. El SQL de reversión restaura también los permisos históricos de diagnóstico. La reversión de la extensión se realiza desde su carpeta anterior.

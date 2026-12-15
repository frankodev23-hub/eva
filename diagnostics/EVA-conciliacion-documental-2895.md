# Candidata de conciliación documental con EV - Open Invoices IDs (2895)

## Alcance

El 2895 aporta un segundo listado documental del mismo origen de NetSuite. No aporta una atestación independiente. Contiene fechas, identificación y campos monetarios comparables. No declara moneda por documento. El 2883 debe seguir aportando la moneda USD por ID y validar el alcance de la empresa; nunca se infiere una moneda a partir de una cifra del 2895.

## Flujo candidato

1. Capturar 2895, 2883, 2883 y 2895 en una única ventana ordenada de hasta 12 minutos. Cada descarga conserva contador TOTAL, fecha de inicio y fin, huella SHA-256 del CSV original y evidencia de alcance. Ceder el turno operativo entre descargas, sin solaparse.
2. Validar por captura filas y claves únicas, identidad, locación, moneda observada en 2883, fecha de creación y modificación, importes positivos y conciliación en centavos. El contador TOTAL debe coincidir con los IDs únicos. Las faltas de locación son evidencia de rechazo. Validar orden de 2895 por Internal ID numérico.
3. Exigir igualdad por ID y versión entre ambas capturas de cada reporte y entre fuentes. Agregar por locación y comprobar los mismos conteos, importes y máximo de modificación. Registrar discrepancias y abandonar el corte al detectar una. Una observación selectiva posterior ayuda a diagnosticarla, pero no reemplaza filas.
4. En servidor, preparar una operación aditiva y versionada para manifiestos 2895 que publique, vincule la identidad de su propia corrida y verifique las filas y centavos en la misma transacción. Reutilizar autorización por empresa, turno, deduplicación, frescura y revisión de ausencias del flujo actual. No presentar las capturas 2895 con la firma de evidencia 2894.
5. Conservar 2894 temporalmente como contraste de diagnóstico. Comparar varios ciclos con operaciones activas antes de retirar su participación. Registrar diferencias de alcance, IDs, tiempos, reintentos y resultados. Rechazar automáticamente cuando falte evidencia, exista una captura discrepante o se exceda el plazo.
6. Conservar documentos ausentes y separar el resultado de conciliación documental del indicador de certificación independiente. Dejar completeness_verified=false. No activar Score v2 con una comparación de lectura. Antes de activar, exigir una corrida de producción propia, vinculada y admisible, con la barrera de ausencias intacta.

## Verificación pendiente antes de producción

Confirmar criterios y alcance de 2883 y 2895 sin modificar las búsquedas, y repetir la secuencia exacta propuesta con dos 2883. El piloto de contraste mide 2895 → 2883 → 2894 → 2895 y no sustituye la segunda captura 2883. Preparar el RPC v2 de recepción, su verificador, reversión y pruebas aisladas antes de solicitar aprobación de instalación.

La duración HTTP hasta cabeceras mide conjuntamente esperas del origen, generación y red. El cliente no observa por separado el procesamiento interno de NetSuite.

## Secuencia completa y verificación de servidor sobre el PR 68

El 15 de diciembre de 2026 UTC se completó la secuencia 2895 → 2883 → 2883 → 2895, entre 15:43:04 y 15:45:49. Las cuatro capturas devolvieron TOTAL 1.896, 1.896 claves únicas, seis locaciones y los mismos valores monetarios y versiones por documento. Las dos huellas de cada Saved Search fueron idénticas entre sí. Los manifiestos y sus originales están fuera de Git.

| Captura | Cabeceras s | Transferencia s | Consulta TOTAL s | Tiempo medido s |
| --- | ---: | ---: | ---: | ---: |
| 2895 inicial | 13,052 | 0,173 | 18,116 | 31,347 |
| 2883 primera | 16,403 | 0,251 | 37,138 | 53,814 |
| 2883 segunda | 15,616 | 0,248 | 29,106 | 44,986 |
| 2895 final | 12,881 | 0,140 | 17,509 | 30,537 |

La migración local 20261216180000 agrega el RPC documental con comprobación transaccional contra la publicación que acaba de producir, validación de frescura e identidad del turno, idempotencia, importes exactos y huellas del contenido canónico calculadas en servidor. Las huellas de transporte se calculan con los bytes del CSV y acompañan el manifiesto. La fuente y sesión siguen siendo las de NetSuite. No se cambian las condiciones de atestación independiente ni se modifica el 2894.

Se reprodujeron los cuatro CSV reales en PostgreSQL aislado usando el publicador existente y el nuevo RPC. Para el control de frescura, el reloj del ensayo desplazó conjuntamente las horas del intento y capturas, manteniendo el orden y la duración originales. Se verificaron 1.896 documentos en la corrida local, 31 documentos ausentes preservados y cuatro huellas canónicas. Se probaron rechazos por empresa o turno ajenos, huella ausente, duplicados, caducidad y divergencia de la fila publicada, y se comprobó el rollback. Supabase de producción sólo se consultó en modo lectura.

## Ausencias y decisión de activación

El cruce de IDs con las facturas USD de saldo positivo conservadas en producción detectó 31 ausencias por USD 33.845,77. Una tiene exclusión documental ya confirmada por 2890, INV370050 (17885872). Las consultas directas posteriores de NetSuite registran el estado y saldo que muestra cada ID; no infieren la fecha efectiva de ningún pago. La publicación vigente y sus saldos permanecen intactos.

La simulación de la captura observó 1.148 clientes. Bajo el supuesto de una corrida admisible, 32 cumplirían los cinco documentos y 35% de cobertura, 1.115 no alcanzarían el mínimo documental y uno tiene vencimiento inválido o ausente. El escenario hipotético da 10 excelentes, 6 saludables, 9 estables, 4 en observación y 3 de riesgo alto. No son evaluaciones emitidas.

Se conserva la política de siete factores y las lecturas parciales publicadas en el PR 68. Se volvió a comprobar en producción con Cobranzas el mismo importe en ficha, Salud de clientes, matriz y dos XLSX, sin puntaje financiero. Ventas General y Mis clientes conservan su ficha compartida; las nuevas evaluaciones y sus históricos no pueden aceptarse en producción mientras v2 continúe en borrador. Las reevaluaciones quedan ligadas a corridas admisibles y el primer lote parte sin evaluaciones previas, por lo que no genera avisos.

La autorización consolidada deberá cubrir sólo la migración 20261216180000, la actualización de extensión compatible, la recuperación selectiva mediante fuentes autorizadas y el tratamiento de la exclusión confirmada conservando el registro anterior. Después debe repetirse una captura fresca, verificar su publicación, y sólo si supera la barrera se podrá aprobar v2 y publicar. Las migraciones previas se conservan como referencias y dependencias de pruebas; no deben reinstalarse.

La consulta completa de las ausencias verificó por Internal ID las otras 30 facturas en NetSuite. Las 30 muestran Paid In Full y saldo cero. Junto con INV370050, las 31 ausencias tienen explicación de origen respaldada. Queda pendiente incorporar los estados autoritativos mediante la sincronización autorizada y conservar la exclusión confirmada sin alterar el documento. La verificación no establece fechas efectivas de pago ni convierte estas facturas en evidencia de puntualidad.

## Automatización publicada

El programador despierta cada 30 segundos y solicita un turno documental cada 60 minutos, según el reloj del servidor. La sincronización ordinaria conserva prioridad. Los intentos interrumpidos o rechazados registran motivo, horas de captura, huellas e IDs discrepantes disponibles. Se mantiene un registro local acotado y el servidor conserva el recibo de rechazo ligado a su intento sin asociarlo a una publicación. La recuperación conserva el límite de tres facturas por turno y el control de evidencia descrito arriba.

La migración 20261216182000 agrega únicamente funciones. La primera aprobación de EVA Score y el primer lote reducido ocurren en la misma transacción, bajo el lock del evaluador y un turno autorizado. Se comprueba la publicación vigente, sus cuatro contadores, huellas verificadas, frescura, resolución de ausencias y parámetros de política. Los lotes restantes se procesan de modo incremental. No hay snapshots anteriores al primer ciclo ni se generan alertas iniciales. El rollback del RPC conserva políticas, recibos, evaluaciones y snapshots ya existentes.

Pruebas de la candidata: 209 aprobadas, más una verificación de concurrencia con dos conexiones independientes en PostgreSQL 17. Se verificó en Chromium aislado la carga del worker y la alarma de 30 segundos. El ZIP 2.0.0 se entrega separado del sitio. La publicación web no instala la extensión en el navegador operativo. El modo autónomo empieza cuando la candidata se carga en ese navegador y el programador existente queda habilitado con sesiones autorizadas.

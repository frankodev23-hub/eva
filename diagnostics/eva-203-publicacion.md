# EVA 2.0.3 · Informe definitivo de la candidata congelada

## Actualización del PR 73 · Midway permanente

Pendiente de producción. El commit 9d65e97 precede a estos ajustes. La corrección local 94a2836 adapta 20261216210000 a la función final_rows instalada y mantiene la rama anterior report_rows. No instalar la versión de 210000 del PR previo. Revalidar el nuevo HEAD y la vista previa antes de integrar. Hasta la verificación en producción, suspender el registro de créditos.

### Recuperación comprobada en aislamiento

Origen c40aa8622879c51191e15724661371c6cc75068c. Los bloques JSON de 20261207004000, 20261207008000 y EVA-Midway-noviembre-lotes-y-precios.patch son idénticos. SHA-256 del parche 0285ba7b7ad0dba70ad8b2e980053aa0dda3f05d86197d205857abb8bd5fd7f8. La hoja DATA verifica 112 UPC y precios, entre 1,05 y 57,22. Se excluye 22-0027 sin UPC ni categoría en la fuente maestra. Hay 75 Mix, 37 GNA y 112 códigos y UPC únicos. Las 19 celdas de código interpretadas por Excel como fechas se conservan según el JSON. En NetSuite se hallaron 90 pares de código y UPC y otras 19 identidades por UPC. Los códigos 33-0043, 26-0024 y 26-0043 tienen UPC contradictorios y quedan pendientes. No equiparar un producto vinculado a una cantidad conciliada.

Lectura previa de producción con RLS habilitada y sin filtrado para el observador. Cero productos Midway, cero borradores y cero filas de base mensual. Las referencias históricas de noviembre se consultan por separado. La tabla maestra no depende del mes y el motivo de la ausencia física no se pudo acreditar. No ejecutar nuevamente las migraciones de noviembre.

### Secuencia adicional de Créditos

1. Mantener los controles de las siete migraciones descritas abajo y verificar en especial 210000 con final_rows. Evitar ediciones simultáneas. Guardar el estado previo, las definiciones, la revisión de Netlify y la copia de recuperación.
2. Aplicar por separado 20261216213000_eva_midway_master.sql después de 210000, antes de la carga. Esta dependencia nueva del PR protege los importes ya guardados y limita la consulta a los usuarios de Créditos de la empresa. La comparación exige identidad única, fecha, documento, cliente, locación y unidades en piezas. No aprobar automáticamente diferencias.
3. Ejecutar diagnostics/eva-203-midway-restore.sql una vez. Inserta solo productos ausentes. Detenerse por colisiones o si los precios difieren de la fuente. Investigar cualquier precio posterior sin reemplazarlo. No modifica créditos ni lotes.
4. Ejecutar diagnostics/eva-midway-master-verify.sql y confirmar los recuentos. Validar con sesión autorizada Mix y GNA en noviembre, diciembre y enero, con y sin locación. Verificar exportación separada por categoría y contrastar la mensual solo con sus líneas. Probar registro y edición exclusivamente en aislamiento. No habilitar hasta validar las operaciones reales disponibles.
5. Si falla la entrega, detener escrituras, recuperar el despliegue previo y aplicar diagnostics/eva-midway-master-revert.sql antes de revertir 210000. Conservar el catálogo, los créditos y las copias de las funciones. No eliminar filas para revertir.

Compilación con Node 22.23.5, 246 pruebas aprobadas sin omisiones, una prueba Python de reportes y comprobación aislada de Chrome con registro, edición, lotes, filtros, conciliación y XLSX. Estos resultados no certifican producción.



**Publicación suspendida.** El alcance vigente es desarrollo local, pruebas aisladas y consultas autorizadas de solo lectura. Producción permanece en EVA 2.0.2.

## Identificación de la candidata congelada

**Commit candidato** — `$Format:%H$` (el paquete de entrega expande esta referencia al SHA completo). En el repositorio, obtenerlo con `git log -1 --format=%H -- diagnostics/eva-203-publicacion.md` sobre la rama congelada. El padre directo es `1dd7013389df5a716b595b9abd7d5cbf27265500`. La base local equivalente a producción es `e6c90a542fdf5c631201c07e695f92def9e344ef`. Registrar también el árbol del commit y el identificador del despliegue 2.0.2 activo antes de proceder. Cualquier modificación funcional invalida la congelación y requiere otra candidata.

La carpeta de desarrollo permitió editar archivos pero denegó la creación de `.git/index.lock`. El commit se consolidó en una copia Git independiente de la misma rama, sin remoto. El paquete contiene el commit incremental, que requiere el padre indicado. Verificar con `git bundle verify` y `git bundle list-heads` en una copia autorizada que tenga ese padre. No desplegar directamente el directorio de desarrollo ni el ZIP de entrega.

**Decisiones independientes.** Es técnicamente posible publicar interfaz y operaciones sin activar EVA Score v3. La aprobación de lanzamiento no constituye aprobación financiera. Al instalar 208000, v3 se registra en borrador con vigencia infinita y sin aprobación. El despacho requiere la aprobación específica para la empresa y los controles de año móvil e historial verificado. No cambiar ponderaciones, puntualidad ni fechas de vigencia para eludir ese control.

### Compatibilidad y dependencias

El orden completo es el de la tabla siguiente. Los seis últimos dígitos identifican cada migración del 16 de diciembre. Revisar el registro de migraciones y las definiciones reales antes de instalar. Ejecutar individualmente y detenerse ante un contrato de función distinto, bloqueo, error de permisos o verificación fallida. No aplicar en bloque todas las migraciones del repositorio.

1. **206000** requiere el catálogo logístico y la administración de empleados existentes. Añade el enlace de Driver. Revisar el trigger y la continuidad de las asignaciones previas.
2. **207000** añade el cálculo privado del calendario. Debe preceder a 208000.
3. **208000** requiere 207000, la política v2 y las funciones instaladas de liquidaciones verificadas, período anual y exposición cero de 2.0.2. Comprobar que v3 sigue sin aprobar. También cambia el control de publicación de v2.
4. **209000** requiere 208000, su respaldo y los lectores de ficha, observaciones y matriz. Verificar que los actuales clientes v2 todavía leen los campos previos y que los pendientes no tienen puntos vigentes.
5. **210000** requiere la RPC de informe mensual de créditos de 2.0.2. No depende de la política financiera. Verificar ocho y nueve celdas de Mix y GNA, con total y locación separados, además de PH.
6. **211000** usa el catálogo, los permisos y las funciones de rutas existentes. Aplicar después de 206000 para el flujo operativo completo. Verificar con [el control de permisos de Facturación](eva-billing-operational-crew-verify.sql).
7. **212000** requiere 208000 y 209000, las funciones de reserva y publicación documental y la cola existente. Modifica la coordinación de v2 y v3. Pausar el programador, esperar a que termine el turno, instalar antes de actualizar la extensión y comprobar la reserva, las ocho fuentes y el avance de la cola antes de reanudar el servicio normal.

**Transición recomendada.** Para preservar el procesamiento financiero original de 2.0.2, separar el bloque operativo 206000 → 210000 → 211000 del bloque financiero 207000 → 208000 → 209000 → 212000. Son dependencias técnicas independientes. Si el gestor exige orden cronológico estricto, mantener el orden completo y revisar el impacto sobre v2 antes de autorizarlo. No falsear el historial de migraciones. Conservar la extensión anterior hasta instalar la coordinación. La interfaz tolera la ausencia de la RPC nueva de conductores y adapta filas de crédito antiguas. Esa compatibilidad no concede permisos nuevos ni sustituye los controles de rutas entre locaciones. Evitar ediciones simultáneas desde versiones mixtas hasta verificar ambos formatos.

### Publicación futura en Netlify

1. Exigir autorización expresa del administrador para la entrega y para los cambios de infraestructura correspondientes. Confirmar el sitio, la rama productiva y la revisión en el repositorio autorizado. Guardar el despliegue recuperable de 2.0.2, la versión del backend, la extensión y los respaldos SQL. Bloquear la publicación automática antes de cualquier cambio remoto. Comprobar capacidad y presupuesto disponibles.
2. Usar la integración Git existente y verificar que la revisión de lanzamiento tenga el árbol de la candidata. Si el proceso incorpora un commit de integración, comparar los árboles completos. Preparar una vista previa sin credenciales productivas de escritura. La configuración en [netlify.toml](../netlify.toml) utiliza Node 22, `npm run build` y `.next`. Verificar las variables públicas de Supabase y `NEXT_PUBLIC_EVA_API_URL` sin imprimir valores. Revisar el escaneo de secretos, incluidos los SQL de diagnóstico, sin ampliar excepciones automáticamente.
3. La API FastAPI y la extensión de navegador tienen canales separados. Coordinar el exportador Python compatible antes del cambio de interfaz. Verificar HTTPS, origen permitido y que la API corresponda a EVA. No copiar `.env.local`. La publicación web no instala migraciones ni distribuye la extensión.
4. En la vista previa comprobar acceso, encabezado móvil, Facturación NJ/NC, restricciones Driver, créditos PH/Mix/GNA, XLSX, ficha y matriz financiera. Usar datos aislados para operaciones de escritura. Verificar el resultado de compilación y los controles del proveedor de CI si existen. No hay un flujo de GitHub Actions incluido en esta copia.
5. Con aprobación vigente, seleccionar el despliegue de producción verificado en Netlify, publicar una sola vez y registrar su ID, hora, SHA y árbol. Confirmar en lectura la versión, acceso y rutas críticas. Mantener controlada la publicación automática hasta cerrar la revisión. Consultar la [guía de administración de despliegues de Netlify](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/).

### Activación financiera posterior e independiente

1. Mantener `approved_at` nulo para el modelo financiero v3. Verificar que la empresa correcta conserve v2 aprobada, año móvil e historial verificado. El archivo de activación de v2 no autoriza ni activa v3.
2. Esperar una conciliación ordinaria. Ejecutar [la comparación alineada](eva-203-financial-aligned.sql) en lectura. En la congelación del 16 de diciembre, a las 18:47:49 UTC, devolvió `blocked`, sin corrida coincidente ni resultados comparativos nuevos. La referencia de 708 clientes seguía disponible. Ningún resultado sintético autoriza la activación.
3. Exigir `aligned`, manifiestos válidos, evidencia fresca, saldos vinculados, exclusiones resueltas y cola sin retrasos inexplicados. Conservar los identificadores, distribuciones, transiciones y causas de pérdida de A y B. No exigir un total predeterminado. Si cambia una fuente, repetir el análisis sobre otro corte admisible.
4. Solo tras revisión y autorización financiera específica, el administrador debe registrar la aprobación de la versión 3 exclusivamente para la empresa validada, en una transacción controlada que vuelva a comprobar las condiciones y afecte una sola fila. No modificar la política global, los pesos ni v2. Si no existe un procedimiento de aprobación revisado, detener la activación. Dejar que el ciclo ordinario procese la cola. Contrastar los resultados con el corte aprobado y comprobar históricos, alertas y permisos.

### Criterios de parada y reversión

Detener antes de publicar si cambia el árbol, falta un respaldo, falla la compilación o el escaneo, se requiere gasto adicional, se detecta acceso indebido, se mezclan entornos o no hay una vía de retorno. Un resultado financiero bloqueado suspende v3. El lanzamiento operativo solo puede continuar si v2 se mantiene segura y el administrador lo autoriza.

Después de publicar, revertir el componente afectado ante pérdida de acceso, fuga de datos, importes o columnas incorrectas, permisos ampliados, rutas inválidas, desaparición de históricos, alertas artificiales, confirmaciones de cero incompatibles o una cola que no progresa con evidencia admisible. Conservar registros del incidente. Bloquear nuevos despliegues y restaurar el último despliegue exitoso de 2.0.2 desde Netlify. Restaurar la API y la extensión compatibles por separado. Un retorno web no revierte SQL.

Si se instaló todo, pausar los trabajadores y revertir las migraciones aplicadas en orden inverso. Primero 212000, después 211000 y 210000, luego la reversión conjunta 209000/208000 y finalmente 206000. El auxiliar privado 207000 puede permanecer sin consumidores. Si solo se instaló el bloque operativo, revertir 211000 → 210000 → 206000. No ejecutar dos veces un respaldo consumido. Reconciliar el registro de versiones y revisar los objetos residuales antes de cualquier reinstalación. Confirmar de nuevo v2, permisos, históricos, saldos, cola y exportaciones.

## Base y entorno

La equivalencia de la base de desarrollo quedó confirmada. El administrador verificó que el merge productivo del PR #72, `4b004130`, y `e6c90a5` tienen el mismo árbol. En la copia local se comprobó que `e6c90a5^{tree}` es `c786d8d2fdd5051614d7ef456bc8d578691c5108`. La comparación de contenido queda cerrada aunque el objeto del merge no esté presente en esta copia.

La base de los cambios locales es `1dd7013` en `fix/eva-203`. Frontend local en `http://localhost:3203` y API en el puerto 8000. Mantener `.env.local` fuera de Git y trabajar en `.eva-203`.

## Resultados y aceptación

- **Validación anterior.** 238 pruebas automatizadas aprobadas, sin omisiones, junto con compilación, `git diff --check` y regresiones SQL aisladas. La prueba de créditos en navegador verificó registro, edición, reapertura, filtros por locación y mes, reporte y XLSX de PH, Mix y GNA. Usa respuestas aisladas e invoca el exportador Python real. Se puede repetir con `EVA_PLAYWRIGHT_TEST_MODULE` configurado ejecutando `node diagnostics/eva-credit-workspace-browser.mjs`.
- **Validación de los cambios locales.** Compilación de Next.js y `git diff --check` correctos. La suite completa con Playwright y la compilación servida temporalmente en loopback aprobó 240 de 240 casos, sin omisiones. Se conservaron 238 y se añadieron dos casos de agrupación y normalización. Se amplió la regresión SQL aislada para ejecutar ambas políticas con los mismos documentos y comprobar saldo cero, caducidad, actualización parcial, desalineación, estados, conservación del histórico, cola, alertas y reversión. En desarrollo con `127.0.0.1:3203`, la prueba de activación agotó el tiempo de espera durante la validación del enlace. Se observaron errores de conexión de recarga en caliente. La misma prueba pasó contra la compilación local sin modificar sus aserciones. La prueba aislada de conductores pasó en `localhost:3203`.
- **Facturación.** El usuario confirmó la aceptación de Employee en NJ y NC. La agrupación dependía de la selección inicial, incluso al cambiar la locación de referencia. Se unificó la selección y se normalizaron los identificadores conservando los códigos de sede. En Chrome aislado sobre 3203 se verificó el cambio en la misma sesión. Los cuatro conductores de 009-NJ aparecen exclusivamente en «Conductores de esta locación» en NJ y en «Conductores de otras locaciones» en NC. Se comprobó el reintento del catálogo, el conductor sin cuenta y la flota. Las pruebas cubren duplicados, grupos vacíos y conductores sin locación al final. Las asignaciones y permisos permanecen intactos.
- **EVA Score.** Las pruebas aisladas cubren el mínimo de tres documentos, tres liquidaciones para puntualidad, el límite de doce meses, ciclos de actividad, deuda anterior, confianza e historial. Al retomar `1dd7013`, Supabase MCP ya autenticaba. El rol de lectura devolvió `42501` al invocar el verificador privado. Se consultaron directamente las tablas autorizadas sin cambiar permisos.

## Evidencia del 16 de diciembre de 2026 (UTC)

- La publicación de facturas abiertas de las 06:55:25.541683, corrida `9cc0945b-57d3-46b0-a860-f8848843029a`, contiene 1.935 documentos en la captura de referencia. Los pares de huellas de 2895 y 2883 coinciden en ambos extremos de la conciliación.
- El único protegido es **INV370050** (Internal ID `17885872`). La copia local sigue en Open con 464,11 y modificación del 4 de diciembre a las 14:41. La búsqueda 2890 documenta la eliminación desde la interfaz de NetSuite el 10 de diciembre a las 21:31 UTC. La revisión del 11 a las 01:52:56 UTC precede al corte. El evento confirmado y la exclusión coinciden en empresa, tipo e identificador. Se desconoce el motivo comercial de la eliminación.
- La exclusión ya resuelve la ausencia. Conservar la copia histórica y su exclusión. No registrar pago, ajustar saldo ni retirar la protección. El contador `missing_retained=1` es compatible con esta resolución. Solo queda `independent_attestation_pending`. La política financiera v2 permite evidencia conciliada provisional durante 48 horas. El corte vence el 18 de diciembre a las 06:55:25.541683 UTC. Para una activación futura volver a seleccionar evidencia vigente.
- El catálogo real contiene cuatro conductores activos adscritos a NJ, tres vinculados y uno sin cuenta. La RPC `eva_billing_driver_options` aún no está instalada. La candidata usa el catálogo anterior ante función ausente. La confirmación del usuario y la validación aislada son evidencias distintas.

En las tres conciliaciones completadas desde la revisión que registraron un único retenido, el documento fue el mismo y quedó resuelto por exclusión. El verificador exige el evento aplicado para la misma empresa, tipo, ID y corte, sin duplicados. Una ausencia adicional no se considera resuelta por este evento. En las 24 publicaciones ordinarias posteriores hubo 20 contadores de uno, dos de dos, uno de cuatro y uno de 36. Ninguna de ellas sustituye la conciliación. Conservar el evento y el saldo histórico sin pagos ni ajustes.

## Comparación financiera del 16 de diciembre de 2026

**Mantener suspendida la activación.** A las 18:19:14 UTC se ejecutó [una consulta de solo lectura](eva-203-financial-paired.sql) con ambas políticas en una sola instantánea de PostgreSQL. El [resultado agregado](eva-203-financial-paired.json) conserva los identificadores y las fechas de las cinco publicaciones. Se preserva [la primera simulación](eva-203-financial-simulation.csv) como referencia. Las consultas de diagnóstico están ligadas al corte y no reconstruyen una instantánea cuando las tablas cambian.

H representa los 1.719 puntajes registrados entre 2.607 filas v2, calculados con la conciliación de las 06:55. A reproduce los requisitos originales de 2.0.2 con cinco documentos y cinco liquidaciones para puntualidad. B aplica tres y tres con ciclo de actividad. La misma población de 4.632 clientes, las mismas aplicaciones verificadas, exclusiones, saldos y documentos abiertos alimentan A y B. La fecha local es el 16 de diciembre en America/New_York. Ambas ventanas comienzan como máximo el 16 de diciembre de 2025. B restringe la muestra al ciclo pero conserva toda la deuda abierta, incluida la anterior. La confianza mínima sigue en 35. Puntualidad, deuda vencida y antigüedad mantienen respectivamente 30, 20 y 15 puntos de cobertura. No se incorporaron factores ni fórmulas nuevas de puntualidad.

| Transición | Evaluados al final | Iguales con puntaje | Suben | Bajan | Altas | Salidas | Cambio neto |
|---|---:|---:|---:|---:|---:|---:|---:|
| H → A · actualización de evidencia | 996 | 996 | 0 | 0 | 0 | 723 | −723 |
| A → B · efecto de política | 1.054 | 910 | 11 | 60 | 73 | 15 | +58 |
| H → B · combinación | 1.054 | 910 | 11 | 60 | 73 | 738 | −665 |

La conciliación documental provisional es admisible para analizar la exposición capturada. La publicación operativa de facturas abiertas es posterior. Ambas simulaciones aplican idéntica restricción para el saldo cero. **No existe una nueva conciliación de esa publicación en el corte.** Estas son proyecciones analíticas de las reglas. La automatización exige coincidencia antes de procesar la cola y no habría publicado estos resultados. El efecto de +58 corresponde a esta evidencia y puede cambiar al recuperar confirmaciones.

### Causas principales de las 738 salidas

Se asigna la primera causa que impide conservar el resultado en la secuencia H → A → B. Las filas son excluyentes.

| Causa primaria | Clientes |
|---|---:|
| Tres saldos en cero y publicación desalineada | 708 |
| Saldo neto ahora positivo en Customer Balances | 11 |
| Saldo neto ahora negativo en Customer Balances | 4 |
| Inactividad exclusiva tras tres meses calendario completos sin comprar | 5 |
| Reactivación exclusiva con menos de tres documentos nuevos | 10 |
| Solo límite anual | 0 |
| Solo confianza insuficiente | 0 |
| Solo vencimiento u otra evidencia ausente | 0 |
| **Total** | **738** |

Los 723 antiguos ceros tienen saldo enlazado y reciente. Hay 0 confirmaciones de cero reutilizables, 0 vencidas y 0 sin vínculo. Los 723 están desalineados y pendientes de una conciliación nueva. El rastreo posterior de los 11 positivos se detalla en la sección de continuidad. Los 4 negativos tampoco acreditan cero. Para los 708 restantes falla la coincidencia de publicación. No se presupone que recuperarán puntaje.

Entre los 708 hay 39 inactivos y 26 reactivados sin muestra suficiente. Los otros 643, más los 15 con saldo distinto de cero, suman 658 salidas con confianza 30. La falta de exposición verificada deja únicamente el factor de puntualidad. Es una consecuencia de la evidencia disponible. Esos casos no se suman de nuevo. Si se priorizara el estado del cliente, las mismas 738 salidas quedarían repartidas en 44 inactivos, 36 reactivados sin muestra y 658 pendientes. Todos los casos de salida tienen al menos tres documentos en la ventana anual previa al reinicio.

### Estados y distribuciones

| Actividad al corte | Clientes | H | A | B |
|---|---:|---:|---:|---:|
| Activos | 1.936 | 1.586 | 961 | 1.021 |
| Nuevos | 86 | 2 | 1 | 10 |
| Reactivados | 257 | 87 | 29 | 23 |
| Inactivos | 324 | 44 | 5 | 0 |
| Sin compras admisibles | 2.029 | 0 | 0 | 0 |
| **Total** | **4.632** | **1.719** | **996** | **1.054** |

En B la clasificación operativa excluyente es 1.054 evaluables, 324 inactivos, 913 pendientes de verificar exposición con al menos tres liquidaciones y 2.341 con información insuficiente. De los 913, 658 tenían evaluación al corte anterior y 255 carecían de ella. El estado de actividad se conserva por separado. Un reactivado puede seguir pendiente.

| Distribución entre evaluados | H | A | B |
|---|---:|---:|---:|
| Score inferior a 60 | 972 | 495 | 545 |
| Score de 60 a 79 | 376 | 222 | 225 |
| Score de 80 a 100 | 371 | 279 | 284 |
| Confidence 35 | 81 | 81 | 52 |
| Confidence 65 | 1.638 | 915 | 1.002 |

En la población completa, las coberturas 0, 30, 35 y 65 corresponden a 2.618, 876, 223 y 915 clientes en A y a 2.586, 913, 131 y 1.002 en B. El cero de cobertura nunca se convierte en un puntaje. Los intervalos de Score son descriptivos.

### Ventana de sincronización y continuidad

La cola de las 06:55 procesó 2.607 entradas entre las 06:55:27 y las 06:57:51 UTC, sin pendientes. Desde entonces hasta el corte se observaron las siguientes publicaciones.

| Fuente | Primera UTC | Última UTC | Publicaciones |
|---|---|---|---:|
| Customer Balances | 15:24:00 | 18:14:57 | 22 |
| Open Invoices | 15:20:29 | 18:15:39 | 24 |
| Invoices | 15:20:53 | 18:15:41 | 25 |
| Payments | 15:20:59 | 18:15:46 | 25 |
| Payment Applications | 15:20:51 | 18:15:48 | 26 |

Desde las 15:20:29 hasta las 18:19:14 hubo al menos 2 h 58 min de desalineación. Open Invoices cambió antes que los saldos y los pagos. La comprobación de saldo cero exige la misma corrida y fecha de Open Invoices, saldos vinculados al lote completo, frescura y tres importes en cero. Aunque un saldo permanezca igual, el cambio de publicación impide renovar esa prueba. No se observó otro intento de conciliación hasta el corte. En el sincronizador, la captura y la evaluación usan turnos disponibles después de las fuentes ordinarias. La captura tampoco se inicia en modo intensivo. Los datos no permiten establecer qué condición de ejecución concreta demoró la captura.

La función automática ya exige una publicación conciliada coincidente. El cambio local extiende esa protección a la entrada directa de ambos trabajadores antes de consumir la cola. Si la evidencia cambia, la ficha, la matriz y las observaciones revalidan los ceros. La ficha identifica la última evaluación histórica fechada, separada del puntaje vigente. Sin confirmación se indica actualización pendiente y se oculta el puntaje actual. Se conserva la actividad, la exposición anterior pertinente y el histórico. Una publicación desalineada no dispara alertas ni elimina entradas pendientes. La recuperación requiere una conciliación ordinaria nueva y evidencia de saldos admisible. No hay escrituras de la simulación.

## Continuidad automática de EVA Score

### Evidencia de los saldos y comparación pendiente

El [rastreo de los lotes históricos](eva-203-signed-balances.sql) parte de los snapshots de la corrida de las 06:55 y de la publicación de saldos de las 18:14:57, sin depender de que la proyección vigente siga igual.

| Causa documentada | Clientes | Saldo total |
|---|---:|---:|
| Facturas abiertas creadas el 16 y fechadas el 16 de diciembre | 4 | 10.578,58 |
| Facturas abiertas creadas el 16 y fechadas el 17 de diciembre | 7 | 4.948,06 |
| Notas de crédito abiertas | 3 | −155,64 |
| Remanente de un pago depositado | 1 | −0,30 |

Las 11 facturas suman 15.526,64. Una factura con fecha posterior al corte no entra anticipadamente en la muestra de compras. El pago de 890,89 tiene aplicaciones de 867,31 y 23,28. El remanente de 0,30 coincide con la fuente de pagos sin aplicar. No se atribuyeron estos saldos a anticipos o a errores de sincronización ni se registraron movimientos.

El [seguimiento de los 708](eva-203-zero-followup.sql) reconstruyó el grupo original. Los 708 saldos estaban vinculados al lote de las 18:28:03 UTC. De ellos, 707 seguían con los tres importes en cero y uno pasó a +556,61, coincidente con una factura abierta creada el 16 y fechada el 17. Este cliente es adicional a los 11 positivos del primer corte. Los importes de ambos cortes no deben mezclarse.

La [consulta para la próxima conciliación](eva-203-financial-aligned.sql) selecciona la fecha local y las publicaciones dentro de la misma sentencia. Requiere la coincidencia de la publicación con la evidencia documental, los cuatro informes, las exclusiones y los controles de lotes. La publicación de Open Invoices de las 18:28:48 UTC no tiene conciliación vinculada en la [revisión de las 18:44 UTC](eva-203-financial-status.json). La consulta devolvió `blocked`. No hay un nuevo resultado global ni confirmaciones reales recuperadas demostrables. La última comparación admisible para analizar el cambio de reglas sigue siendo A = 996 y B = 1.054, con el efecto de desalineación ya descrito. Cuando haya coincidencia, exigir `aligned`, revisar los identificadores, el tamaño de población y el grupo recuperable. Si el staging original caducó, la recuperación de ese grupo se devuelve nula.

### Coordinación local y recuperación

1. El navegador registra la última terminación correcta por empresa de Customer Balances, Invoices, Credit Memos, Payments, Payment Applications, Open Invoices, Open Credit Memos y Unapplied Payments. La rotación completa obtiene un turno aunque sigan llegando trabajos ordinarios. Se respetan pausa, modo intensivo, eliminaciones, bloqueo de empresa y la cadencia de reserva del servidor. El estado local es solo una señal de programación.
2. La migración local 212000 valida lotes y cantidades, manifiestos de carga cuando corresponden, historial, antigüedad y versiones. Exige ocho publicaciones con una separación máxima de dos intervalos ordinarios de cinco minutos. Esta es una protección local adicional. Las cargas provisionales permiten iniciar la captura. La admisibilidad sigue dependiendo de las cuatro capturas 2895/2883 y de los controles documentales existentes. El único cambio de versión esperado durante la publicación es Open Invoices, que queda vinculado al intento.
3. La reserva de 60 minutos del servidor se conserva para evitar descargas adicionales. La coordinación elimina la dependencia de un turno vacío para las rotaciones completas. No garantiza una confirmación permanente durante esa hora. Una nueva publicación incompatible vuelve a dejar pendiente el cero. Si el navegador está apagado, en pausa o sin sesión, la captura espera hasta recuperar el servicio. Se conserva la recuperación de intentos abandonados.
4. El mismo programador consume hasta 35 clientes por llamada y da prioridad a la cola por un intervalo ordinario. Los marcadores persistidos permiten reanudarla tras reiniciar. La base vuelve a comprobar las versiones en cada lote. Cuando las fuentes cambian, las entradas pendientes pasan a la siguiente corrida admisible, deduplicadas por cliente. El procesamiento terminado y los snapshots se conservan.
5. La cola se prepara una sola vez por corrida y política. Se comparan documentos abiertos, publicaciones con cambios por cliente, exclusiones, saldos cero que necesitan nueva prueba y trabajo interrumpido. Las ventanas incrementales pueden incluir filas idénticas reversionadas. Se priorizan esos candidatos antes del barrido inicial o diario de clientes con actividad anual o evaluación previa. El cambio de fecha local permite recalcular antigüedad, vencimientos, ventana anual e inactividad sin factura nueva. Nunca se puntúa por el mero hecho de entrar en la cola.

### Medición y límites

Las [mediciones históricas](eva-203-financial-timing.sql) de las 11 facturas sitúan la primera publicación observada de Invoices entre 1 min 09 s y 1 h 43 min 54 s después de su creación, con mediana de 4 min 06 s. La fecha de origen tiene precisión de minuto y el staging tiene retención limitada. Incluye la espera hasta que se ejecuta el sincronizador.

En producción, la corrida del 16 de diciembre de las 06:55 tardó 163,977 s en conciliar y 1,782 s adicionales en admitir la primera entrada. Hubo 2.607 clientes en 75 lotes de evaluación. La mediana registrada de entrada a procesamiento fue 71,171 s y el máximo 143,937 s. El reloj de inicio de transacción produjo 35 intervalos negativos en el primer lote. Por eso se cambió localmente la marca de procesamiento a `clock_timestamp()`, igual que la de admisión. Las marcas incluyen trabajo de cálculo, no separan espera pura. Se midieron 242.451 bytes de filas de cola y 864.854 bytes de 965 snapshots mediante `pg_column_size`. No incluyen índices, WAL ni espacio libre.

La prueba PGlite de 708 clientes sintéticos usa cinco pagos puntuales por cliente, 39 inactivos y 26 reactivados con solo dos liquidaciones en el ciclo nuevo. Dos controles adicionales completan 710 clientes procesados por política. Se simuló la entrada externa y se ejecutaron las funciones locales reales de reserva y cálculo. Los resultados de la prueba no predicen puntajes reales.

| Resultado sintético | A | B |
|---|---:|---:|
| Pruebas de cero válidas en métricas | 708 | 682 |
| Evaluables | 708 | 643 |
| Inactivos identificados por la política | No aplica | 39 |
| Reactivados con muestra insuficiente | No aplica | 26 |
| Score 100 y Confidence 65 | 708 | 643 |

Los 39 inactivos conservan la evidencia de cero y quedan sin puntaje. Los 26 reactivados no alcanzan las tres liquidaciones. La prueba aislada también verifica que +30,00 y −0,30 impiden confirmar cero. No se infiere el número real de recuperaciones a partir de esta prueba.

| Medición aislada durante la suite completa | A | B |
|---|---:|---:|
| Llamadas de evaluación con trabajo | 21 | 21 |
| Clientes de la prueba con dos controles | 710 | 710 |
| Primer lote, incluida detección de candidatos | 283 ms | 171 ms |
| Tiempo desde la admisión hasta el primer y último procesamiento del grupo | 70–2.555 ms | 46–2.537 ms |
| Tiempo de evaluación completo | 2.614 ms | 2.549 ms |
| Bytes de las 708 filas de cola | 67.965 | 67.965 |

El control de preparación y reserva tardó 6,50 ms y la publicación simulada 6,67 ms. Cada política usó además una llamada vacía para verificar idempotencia. Son llamadas SQL de nivel superior. No se midió el número de sentencias internas del servidor ni una descarga nueva de NetSuite. Los tiempos locales excluyen red y temporizadores de la extensión. No se ampliaron recursos ni se creó otro programador. La instalación futura añadiría seis campos por empresa y cuatro definiciones para reversión. Las filas y los snapshots siguen ocupando espacio bajo la retención existente.

Como objetivos de regresión, en el mismo escenario de laboratorio mantener 21 llamadas con trabajo por política, ningún segundo procesamiento del mismo cliente y aproximadamente 2,62 s o menos de cálculo por política en condiciones equivalentes. Para una corrida operativa comparable de 2.607 clientes usar como referencias 75 lotes, 164 s de conciliación y 146 s adicionales hasta el último lote. Medir después de una instalación autorizada. Son referencias observadas, no un compromiso de latencia. La espera real hasta una nueva captura depende también de la reserva horaria, del estado de la sesión y de la estabilidad de las fuentes.

### Validación final de coordinación

Compilación local aprobada. La suite completa con Chrome y la compilación en loopback aprobó 243 pruebas sin omisiones, incluidas las 240 previas. Verificó prioridad bajo carga, continuidad tras reinicio, lotes incompletos, cambio de publicación en vuelo, evaluación incremental por crédito, duplicados, saldo cero, ambos signos, cambio de día, historial y reversión. El control adicional de créditos ejercitó PH, Mix, GNA y el exportador real de XLSX en aislamiento. En el encabezado con controles de cuenta simulados se probaron 320, 360, 375, 390, 414, 768 y 1.440 px, búsqueda de cliente, factura y crédito, teclado y cierre. Las regresiones de conductores NJ/NC permanecen aprobadas.

### Reversión y condición de salida

Para revertir una instalación futura, pausar el programador y esperar a que termine el turno. Restaurar primero la versión anterior de la extensión y ejecutar [la reversión de coordinación](eva-financial-coordination-revert.sql) si se instaló 212000. Restaura las cuatro funciones originales y retira solo los marcadores de coordinación y su respaldo. Si se revierte también la política, aplicar después una sola vez [la reversión conjunta](eva-financial-activity-worker-revert.sql) de 208000 y 209000. Restaura las definiciones del trabajador, la ficha, la matriz y las observaciones, desactiva v3 y repone la proyección previa sin borrar históricos. El auxiliar privado de lectura queda sin consumidores. Verificar que los puntajes históricos sigan disponibles y que no se procese v3. El frontend puede volver al artefacto previamente aprobado. La agrupación de conductores no requiere modificar asignaciones. No se ejecutó ninguna reversión en producción.

## Siete migraciones pendientes

| Migración | Contenido y validación | Reversión |
|---|---|---|
| `20261216206000` | Vinculación automática al convertir un empleado en Driver. La regresión aislada comprueba alta, repetición y retiro del selector al cambiar de rol. | `eva-driver-auto-link-revert.sql` restaura RPC y elimina el trigger nuevo. Conserva los vínculos y su historial. |
| `20261216207000` | Función privada para fechas de compra, inactividad y reinicio del ciclo. La prueba aislada cubre el calendario y años bisiestos. | La función privada puede conservarse tras revertir las integraciones financieras. |
| `20261216208000` | Trabajador de la política de actividad en borrador. La prueba aislada comprueba la cola, evidencia, historial y reversión. | `eva-financial-activity-worker-revert.sql` revierte este trabajador y sus lectores en conjunto. Desactiva la política nueva y restaura la proyección anterior, conservando snapshots. |
| `20261216209000` | Proyección financiera en ficha, matriz y filtros mediante RPC autorizadas. La prueba aislada comprueba coincidencia y exclusión de Driver. | Usar la misma reversión conjunta de `20261216208000`. |
| `20261216210000` | Normalización de locación en líneas de créditos y compatibilidad con filas legadas. La prueba aislada compara edición, aislamiento y reportería. | `eva-credit-report-location-revert.sql` restaura la función anterior sin modificar registros. |
| `20261216211000` | Catálogo operativo y asignación de rutas entre locaciones con control de empresa, documentos y permisos. Verificador `eva-billing-operational-crew-verify.sql`. | `eva-billing-operational-crew-revert.sql` restaura los controles previos. Conserva las asignaciones ya registradas. |
| `20261216212000` | Reserva de fuentes, verificación de versiones y evaluación incremental en la cola actual. Instalar después de 208000 y 209000 y antes de habilitar la extensión actualizada. | `eva-financial-coordination-revert.sql` antes de revertir los trabajadores de actividad. |

## Secuencia futura, condicionada a autorización expresa

1. Antes de activar, repetir A y B con una nueva conciliación que aún sea la publicación operativa, saldos vinculados y cola procesada. Revisar de nuevo las transiciones y obtener autorización financiera expresa. Preservar la evidencia de simulación y las pruebas vinculadas al SHA que se vaya a publicar.
2. Tener disponibles las definiciones instaladas, verificadores y reversión. Tras autorización, instalar las migraciones en el orden de la tabla. Mantener el trabajador financiero en borrador hasta verificar su evidencia y obtener autorización de activación.
3. Tras autorización de publicación, verificar CI y vista previa antes de coordinar un único despliegue. Si falla una comprobación crítica, aplicar la reversión correspondiente y verificar que las rutas, cobros e históricos permanezcan accesibles conforme a sus permisos.

> Informe del primer corte. La [revisión de cobertura y actualización](eva-204-revision.md) recoge el corte posterior, la tercera migración y la validación final.

# EVA 2.0.4 · Aceptación de EVA Score

Candidata local sin publicar. Base de código c4ef7832af09d0d4c2228bd802983420d957899c, árbol efbc6223820ca5a81376a117f9dda9ea167dd717 verificado en el lanzamiento de c329f6376a81ab6ec46c4550386bda4026a15d05. Se trabajó en un clon independiente. No se cambiaron el despliegue, los datos productivos, los permisos de cartera ni la instalación de Chrome.

## Diagnóstico de CAD

Lecturas del 16 de diciembre de 2026. La comparación de las 16:14:28 de Nueva York incluye los identificadores de las ocho publicaciones en eva-204-shadow.json. Los demás indicadores proceden de consultas de diagnóstico independientes de la misma sesión.

- 4.632 clientes. Hay 1.985 snapshots comerciales y 1.952 financieros. Los financieros son provisionales según su atributo de origen. Cubren 1.719 clientes distintos. La historia diaria tiene 1.730 puntos para 1.719 clientes. Con datos comerciales o financieros hay 2.144 clientes distintos.
- El lector eva_score_read conserva 996 puntajes financieros conciliados provisionales legibles según la regla vigente, cero certificados definitivos y 723 puntajes solo históricos por pérdida del vínculo de saldo cero. Hay otros 147 casos pendientes sin exposición, con al menos cinco liquidaciones. Las categorías no equivalen a la cola.
- Hay 902 clientes distintos en la cola v2, todos con una publicación anterior. 779 tienen puntaje en el último corte, 123 carecen de puntaje y ninguno pertenece al conjunto de 723. El consumidor exige el mismo run_id de openInvoices y la cadena documental completa. La última solicitud registrada fue a las 06:52 UTC, con publicación a las 06:55 UTC. No hubo una nueva solicitud admitida durante el diagnóstico. La firma financiera del programador estaba vacía. Las ocho fuentes sí cumplieron el control de entrada con una dispersión de 130,4 segundos. Esto no acredita el cotejo independiente de 2883 y 2895.
- La promoción de openInvoices cambia el identificador. eva_verified_zero_exposure exige ese identificador y hora exactos, el manifiesto de saldos y tres importes cero. eva_financial_pending invalida la evidencia anterior. eva_score_read elimina los valores vigentes y recupera el último snapshot. La ficha 2.0.3 oculta el indicador al recibir pending. Cuatrocientos de los 723 tenían 54 puntos por puntualidad binaria de 0, proporción de deuda de 100 y antigüedad de 100. El cociente 3500/65 se redondea a 54.
- Entre los 708 saldos cero del corte anterior hay 694 todavía en cero y 14 positivos. En los 723 originales hay 694 ceros, 25 positivos y 4 negativos. Ningún cero fue certificado por esta simulación.
- Ambas carpetas de extensión registradas localmente indican 2.0.0. Ninguna incluye la rotación coordinada de 2.0.3. Una solo busca tiempo ocioso para solicitar conciliación y la otra reclama al iniciar openInvoices y absorbe errores. El estado de Supabase identifica el bloqueo, pero sin telemetría del trabajador activo no permite atribuir cada turno a un navegador.
- La RPC usa private.eva_intelligence_customers con identidad autenticada. Se comprobaron cinco carteras activas de vendedor de 92, 97, 105, 113 y 126 clientes por clave de vendedor y locación. No había un rol activo diferenciado de subvendedor para una prueba productiva. Se mantuvieron las restricciones y el rechazo del acceso anónimo. No se simuló la identidad de empleados en producción.

## Método 4

La v3 de actividad sigue sujeta a su aprobación documental independiente. El método 4 es la revisión de puntualidad. No aprueba v3. Las reglas en private.eva_payment_policy fijan plazo y último día de margen en COD 0/6, Net 7 7/14, Net 15 15/20, Net 21 21/29 y Net 30 30/37. Se normalizan mayúsculas, espacios, puntos y separadores. Una condición histórica desconocida queda fuera de puntualidad. La distribución se agrupa por condición actual del cliente y el cálculo usa siempre la factura.

Parámetros propuestos para evaluar impacto, sin aprobación productiva. Pago puntual 100, descenso lineal a 92 dentro del margen, tres puntos menos por día adicional hasta cero. Promedio por importe aplicado dentro de cada factura completamente liquidada. Entre facturas se usa raíz del importe y semivida de 90 días. La frecuencia interviene en el promedio y en las tres proporciones por liquidación final. Los abonos abiertos afectan la exposición restante y no reciben una segunda penalización de puntualidad. El comportamiento comercial sigue separado. El puntaje general financiero conserva los pesos 30/20/15 y el mínimo de cobertura de 35. No se añadió una combinación arbitraria con EVA Commercial.

La proyección operativa es privada, por lote, con revisión diaria e incremental en la rotación existente, control de versión de las fuentes y rechazo de una publicación incompleta. No escribe snapshots, alertas ni registros contables. Solo se proyecta en la ficha autorizada. El trabajador definitivo reutiliza liquidaciones verificadas, conserva condiciones de admisión y requiere la aprobación existente. La extensión reintenta una consulta de admisión tras pérdida de la rotación local, sin omitir errores explícitos. El servidor mantiene los bloqueos, la cadencia y la validación de ocho entradas.

## Simulación de solo lectura

Ejecutar diagnostics/eva-204-shadow.sql en modo lectura. Comparar únicamente si las ocho entradas son admisibles y se corresponden con el manifiesto del resultado. Es una simulación de exposición abierta consistente, no la publicación de un corte documental. Las dos metodologías reciben exactamente las mismas fuentes. La primera usa cinco documentos y ventana anual. La segunda usa tres documentos y reinicio del ciclo. Un tercer cálculo mantiene el ciclo nuevo con la puntualidad binaria para aislar el efecto de la fórmula.

| Condición de la ficha | Clientes | Anterior | Nueva | 0 a 49 | 50 a 79 | 80 a 100 |
|---|---:|---:|---:|---:|---:|---:|
| COD | 2817 | 118 | 128 | 33 | 68 | 27 |
| Net 7 | 20 | 5 | 5 | 0 | 2 | 3 |
| Net 15 | 880 | 253 | 255 | 28 | 60 | 167 |
| Net 21 | 389 | 125 | 126 | 8 | 31 | 87 |
| Net 30 | 472 | 121 | 133 | 10 | 30 | 93 |
| Otras o desconocidas | 54 | 10 | 11 | 3 | 2 | 6 |
| Total | 4632 | 632 | 658 | 82 | 193 | 383 |

- 618 pares con resultado en ambos métodos. 556 mejoran, 20 empeoran y 42 permanecen iguales. Entran 40 con tres o cuatro documentos. Salen 5 inactivos y 9 con muestra insuficiente. Neto +26. La comparación inicial de 611 usaba el ciclo nuevo en el control y queda sustituida por la comparación anual de 632.
- Con ciclo y umbral nuevos constantes, cambiar solo puntualidad mejora 582, empeora 3 y deja 73 iguales. El sesgo al alza amerita revisión antes de activar. De los 658, 38 solo tienen cobertura de exposición. Hay 45 con estimación que no tenían puntaje legible en el corte anterior. La unión de historial, comercial y simulación alcanza 2.163. No sumar estas cifras entre sí.
- Actividad observada en las fuentes disponibles. 1.936 activos, 86 nuevos, 258 reactivados, 323 inactivos y 2.029 sin compra positiva fechada utilizable. Entre estos últimos, 2.024 carecen de facturas elegibles en la fuente y 5 requieren revisar datos. No acredita ausencia de compras fuera del período sincronizado.
- Clasificación exclusiva por primera causa de la simulación. 658 provisionales, 754 pendientes de cero, 556 con discrepancias o detalle abierto no verificable, 312 con menos de tres documentos, 323 inactivos y 2.029 sin actividad acreditada. Estos grupos no son el estado de los snapshots ya publicados.
- 2.018 con tres liquidaciones, 2.001 con al menos tres de plazo reconocido, 1.039 de estos sin puntaje actual legible. La conducta de pago puede mostrarse en 1.381 sin estimación integral, incluidos 750 pendientes de saldo cero. Un factor de 30 no supera por sí solo la cobertura mínima de 35.
- El agregado final tardó 3.407 ms en PostgreSQL. La primera consulta exploratoria fue lenta y dos variantes alcanzaron el límite de 12 segundos. Se restringió staging al lote preciso y se evitó la subconsulta correlacionada. La consulta de ficha aislada promedió 0,92 ms en 30 lecturas, sin red ni autenticación remota. No es una latencia productiva ni un objetivo de servicio.

## Aceptación y reversión

Compilación local Next.js 16.4.6 con Turbopack y TypeScript, 13 páginas. Pruebas locales con PostgreSQL aislado y Chrome sin datos reales, 256 aprobadas y cero omitidas. Se validaron límites de los cinco plazos, importes parciales, términos desconocidos, publicación incompleta, reinicio, doble ejecución, saldo cero, contradicción, lectura por cartera, reversión previa a activación y conservación de históricos. El ensayo de 708 registros sintéticos es una prueba de recuperación y no participa en las cifras de CAD.

Para el lanzamiento futuro comprobar primero que el árbol padre equivale a la base productiva y que v3 permanece sin aprobación. Verificar capacidad y respaldos en un entorno de preproducción. Aplicar 20261216214000 y después 20261216215000. Verificar la proyección en una cartera autorizada y una denegada. Actualizar la extensión del único programador en uso tras terminar el turno, sin iniciar una segunda instancia. Validar la versión 2.0.4, las ocho firmas, una captura documental ordinaria completa y el drenaje de la cola. Si hay contradicción, no activar. Revisar el desplazamiento de puntuaciones y los parámetros propuestos antes de autorizar el cambio. No se ejecutó ninguna de estas acciones en producción.

Ante regresión, detener el nuevo programador, restaurar la aplicación y extensión anteriores y ejecutar diagnostics/eva-204-rollback.sql solo antes de activar. Si ya hay snapshots del método nuevo se detiene esa reversión para preservar evidencia y planificar la vuelta de política. No borrar históricos. Pendientes de aceptación real quedan el navegador que programa, el corte documental, el rendimiento remoto y la revisión de carteras de subvendedor con un caso autorizado disponible.

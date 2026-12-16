# EVA 2.0.4 · Revisión de cobertura y actualización

Candidata local de fix/eva-204 basada en 97db504a3ac1a2b890ca882cd4dfa5aa60109771. Producción permanece en EVA 2.0.3. La revisión no realiza escrituras en Supabase ni en NetSuite. Los cortes corresponden al 16 de diciembre de 2026, hora de Nueva York.

## Disponibilidad

La matriz de las 16:28:03 contiene 4.632 claves distintas. Cada fila del libro representa un cliente real en orden aleatorio, sin identificador de origen. La ficha debe poder abrirse para cualquier cliente dentro del ámbito autorizado. Se muestran las evidencias disponibles y el motivo local de cada ausencia. La cobertura de ficha es del 100 % en el ensayo aislado, con 2.239 clientes con al menos un puntaje comercial, histórico, de comportamiento o financiero en la proyección sobre datos reales. De los 2.393 sin puntaje, 2.029 no tienen compras positivas fechadas acreditadas y 364 presentan otros límites de evidencia. No se deduce falta de actividad fuera de las fuentes sincronizadas.

| Motivo integral exclusivo | Total | Comercial | 3 liquidaciones | Pagos | Historia financiera | Provisional v2 | En cola |
|---|---:|---:|---:|---:|---:|---:|---:|
| Sin actividad acreditada | 2029 | 0 | 0 | 0 | 0 | 0 | 0 |
| Cero pendiente | 753 | 649 | 753 | 749 | 662 | 34 | 26 |
| Integral simulable | 657 | 593 | 628 | 619 | 617 | 611 | 533 |
| Cruce incompleto o contradictorio | 558 | 535 | 535 | 531 | 360 | 336 | 264 |
| Inactividad | 323 | 79 | 102 | 102 | 43 | 5 | 13 |
| Muestra insuficiente | 312 | 129 | 0 | 0 | 37 | 10 | 66 |
| Total | 4632 | 1985 | 2018 | 2001 | 1719 | 996 | 902 |

La primera columna numérica forma una partición. Las demás se superponen. Las 2.018 muestras se obtienen del ciclo vigente o del último ciclo observado, dentro de doce meses. Diecisiete no alcanzan tres liquidaciones con plazos reconocidos. Hay 692 comportamientos entre los 723 clientes con puntaje histórico que perdió vigencia y otros 347 sin puntaje financiero histórico. Se pueden mostrar 1.039 comportamientos donde v2 no muestra un puntaje. La evidencia de pagos para inactivos se presenta como trayectoria del ciclo observado.

La instantánea anterior de 658 integrales cambió a 657 con la actualización de datos. La cifra no corresponde a evaluaciones publicadas. De las 996 provisionales previas, 611 tienen también estimación integral nueva, 385 quedan fuera y 46 se incorporan fuera de las 996. Hay 619 con ambos componentes nuevos, 1.382 solo con comportamiento respecto de la integral y 38 integrales basadas en exposición. El puntaje general sigue siendo financiero. La importancia comercial se mantiene independiente. No hay certificados definitivos en el corte analizado.

## Saldos y conciliación

Se volvió a identificar el mismo conjunto de 708 con los manifiestos del corte anterior. De los 694 ceros iniciales, 693 permanecían en cero a las 16:26 y uno pasó a positivo con una factura del día. Los 14 positivos conservaron saldo positivo con detalle abierto coincidente. En ese momento había una cuenta en cero con una factura abierta, por lo que confirmar esos ceros en bloque habría sido incorrecto.

En la lectura de las 16:31, 691 seguían en cero en los tres campos sin abiertas y 17 eran positivos, incluidos los 14 iniciales. De los 17, 16 tenían importes coincidentes. La publicación de saldos era de las 16:28:13 y la de abiertas de las 16:24:47. El caso restante requiere otra actualización y cotejo. Los datos no permiten atribuir un pago o una deuda específica sin documentos. Se conservan 1.985 snapshots comerciales y 1.952 financieros.

Ahora la admisión de pagos cuenta con su propia validación de facturas, pagos y aplicaciones, manifiestos, filas, fechas y publicaciones. Si solo gira openInvoices, se conserva el comportamiento. Si cambia una fuente de pagos, la referencia anterior se etiqueta histórica. Los cálculos integrales siguen requiriendo el control conjunto de ocho fuentes y la publicación definitiva exige la conciliación documental. El lector de exposición conserva su consulta independiente. La evolución compara días distintos de la misma política.

## Elección de la metodología

Se mantienen los márgenes COD hasta 6, Net 7 hasta 14, Net 15 hasta 20, Net 21 hasta 29 y Net 30 hasta 37. El último es configurable. La condición histórica proviene de cada factura. No hay conversión de una condición desconocida a COD. El cálculo respeta los pesos vigentes y las liquidaciones verificadas. Cada abono se pondera por importe y demora. Se pondera la factura por raíz del importe y decaimiento temporal. Los abonos aún sin liquidación completa no generan falsas liquidaciones.

Se compararon 2.001 clientes con las mismas liquidaciones a las 16:23. Para 1.838 se pudo reservar el último día completo manteniendo tres liquidaciones anteriores. La AUC mide la probabilidad de asignar un mejor puntaje previo a quien respetó el margen final frente a quien lo excedió. Se ponderan empates a la mitad. Esta comprobación retrospectiva no predice la incobrabilidad ni corrige el sesgo de trabajar solo con facturas liquidadas.

| Penalización | Semivida | Media | AUC general | AUC solo COD | AUC parciales |
|---:|---:|---:|---:|---:|---:|
| 1 | 90 | 92.39 | 0.8603 | 0.8355 | 0.8091 |
| 1 | 180 | 92.54 | 0.8587 | 0.8335 | 0.8071 |
| 1 | 365 | 92.63 | 0.8565 | 0.8322 | 0.8043 |
| 2 | 90 | 89.08 | 0.8607 | 0.8355 | 0.8115 |
| 2 | 180 | 89.31 | 0.8595 | 0.8342 | 0.8092 |
| 2 | 365 | 89.44 | 0.8578 | 0.8332 | 0.8068 |
| 3 | 90 | 86.33 | 0.8611 | 0.8357 | 0.8139 |
| 3 | 180 | 86.61 | 0.8600 | 0.8349 | 0.8117 |
| 3 | 365 | 86.77 | 0.8586 | 0.8338 | 0.8097 |

Se recomienda conservar tres puntos diarios y 90 días. Obtiene la mayor separación general, en las 899 clientes con facturas solo COD y en los 311 clientes con abonos en días distintos. Con esta opción los 944 regulares promedian 97,71 y los 521 recurrentes 63,21. Con un punto y 90 días los recurrentes promedian 81,52. Se definió recurrente como dos o más liquidaciones fuera del margen y al menos la mitad de la muestra. Regular significa a lo sumo el 10 % fuera de margen.

La ventaja de AUC frente a dos puntos y 90 días es de solo 0,0004. En los 92 clientes COD con pagos parciales, 89 con reserva temporal, tres puntos y 365 días obtiene 0,6761 frente a 0,6675 para 90 días. No se justifica una política separada con esta muestra. No se afirma significación estadística. El libro contiene los 54 cruces, distribuciones completas y ocho casos anónimos. Por ejemplo, un cliente COD con 53 liquidaciones y ninguna fuera del margen obtiene 98,36. Otro con 52, abonos parciales y 28 fuera del margen obtiene 87,48. Un tercero con 324 liquidaciones de plazos no exclusivamente COD y 229 fuera del margen obtiene 59,69.

## Acceso, coordinación y actualización

Se comprobaron cinco empleados comerciales activos, cinco claves y 533 clientes distintos en carteras de 92, 97, 105, 113 y 126. No había roles adicionales ni múltiples locaciones entre estos cinco. El catálogo tiene 52 claves de vendedor y no aparece una jerarquía de representantes por separador ni un rol activo de subvendedor. El mecanismo existente combina sales_rep_key y locaciones del miembro, incluida la lista adicional. No se infieren delegaciones por nombre ni se agregan permisos. Se probó la función de ámbito con representantes, locaciones adicionales y otra empresa en aislamiento. No se iniciaron sesiones de empleados reales.

La candidata incluye tres migraciones locales en orden 214000, 215000 y 216000 del 16 de diciembre. Las dos primeras siguen sin instalarse y se revisó la primera antes de su publicación. La tercera conserva la fila, hora y origen de la cola al vincularla a un nuevo recibo válido de la misma política. El trabajador solo marca la fila como atendida al procesarla. Ante duplicados inesperados se detiene. Se debe drenar v2 antes de cualquier activación v3. No cambiar de política para ocultar solicitudes. La reversión previa a activación restaura las funciones y conserva el origen auditado.

En producción quedan 902 entradas v2 de un recibo anterior. Se probó el mismo volumen en aislamiento con corte interrumpido, rechazo de fuentes incompatibles, nuevo recibo, recuperación y repetición. Las 902 filas conservaron hora y origen, sin crear evaluaciones por ausencia de evidencia. Duración 3,30 segundos. El ensayo de 4.632 fichas con datos sintéticos dispersos tardó 117,48 ms y la lectura local de una ficha promedió 0,95 ms en 30 lecturas. El agregado de cobertura de producción tardó 4,323 segundos. No equivalen a latencia remota de usuario ni al tiempo de captura documental.

Las dos instalaciones 2.0.0 detectadas tienen la misma clave y permisos que 2.0.4. Se ensayó la recarga de cada copia en Chromium sin red, en perfiles desechables, con modo de desarrollador, estado local simulado y cookie de prueba. Se conservó el ID lpedhhlohcnjfpofillphffdikpkdpaa, asociación de prueba, modo, calendario, historial, pausa, alarma de 30 segundos y cookie de prueba. No se verificó ni se alteró una sesión real de NetSuite. No se cambiaron Saved Searches.

En un lanzamiento autorizado habría que identificar el único perfil programador, terminar el turno, conservar el mismo directorio desempaquetado, actualizar los archivos y recargar sin desinstalar ni borrar almacenamiento. Verificar la versión, la asociación y la sesión antes de reanudar. No habilitar dos programadores. Validar un ciclo de ocho publicaciones y la conciliación ordinaria, luego el procesamiento efectivo de las 902 filas y la conservación del histórico. No se ejecutó ese lanzamiento.

Compilación local y TypeScript correctos. Suite de 259 pruebas aprobadas, sin fallos ni omisiones. Los artefactos eva-204-coverage, eva-204-sensitivity y eva-204-cohort contienen consultas y resultados. El libro se genera con diagnostics/eva-204-workbook.py y una ruta de salida. Las fichas anónimas se permutan en cada ejecución y no sirven para reidentificar personas.

# EVA 2.0.1 — evidencia histórica y ficha del cliente

## Consulta de producción

CAD Import Inc. tiene 4.632 clientes, 11 calificaciones financieras actuales y 1.985 snapshots comerciales. La consulta encontró 2.944 cabeceras de factura con fecha oficial de vencimiento. Al cruzar las aplicaciones con el documento por empresa e identificador interno y comprobar cliente, moneda y número de documento, se observaron aplicaciones de pagos depositados en 989 facturas de 792 clientes. Ninguna de esas 989 facturas cumplió a la vez saldo contable cero y suma observada exactamente igual al importe original. Esta consulta acotada no prueba que la empresa carezca de liquidaciones históricas.

TIENDA ECUADOR LLC corresponde al ID 23696. La proyección comercial contiene 31 documentos identificados. La única cabecera contable de factura disponible para el cliente en la sincronización es INV367231 (17787849), con USD 653,84 de importe original y saldo, y vencimiento oficial del 24 de noviembre de 2026. No se hallaron facturas del cliente en el archivo transaccional por ID ni por el nombre exacto consultado. Tampoco se hallaron aplicaciones dirigidas a esos documentos, pagos, créditos ni pagos sin aplicar vinculados al mismo ID en las tablas consultadas. Las cabeceras comerciales históricas contienen estado y datos operativos, sin importe contable ni saldo verificado. EVA Score v2 cuenta vencimientos verificables de la corrida conciliada de facturas abiertas y por eso este caso puede tener una sola factura evaluable.

## Cambios de esta entrega

- Los velocímetros usan los rangos de las políticas existentes. Un valor desconocido se distingue del cero real. Los factores y las series muestran únicamente los valores disponibles.
- Facturas conserva la consulta paginada y la precedencia de fuentes. La nueva proyección añade filtros antes de paginar y agrega las aplicaciones observadas después de resolver el alcance autorizado de la página. Un importe observado corresponde a aplicaciones de pagos depositados con coincidencia exacta de empresa, factura, cliente y moneda. Excluye claves ambiguas, pagos excluidos e importes ajenos. Esta evidencia no equivale por sí sola a fecha de liquidación ni sustituye los créditos.
- El envejecimiento del saldo usa los documentos ya seleccionados por el RPC de observaciones. Los siete grupos no se superponen. El saldo sin vencimiento verificable queda en su propio grupo. La ficha solo presenta el gráfico si los importes suman el saldo observado.
- Las migraciones propuestas son 20261216197000 y 20261216198000. Las pruebas aisladas ejercitan autorización, preservación de datos desconocidos, deduplicación, coherencia de importes y reversión.

## Límites

La política, los snapshots y los puntajes de producción permanecen intactos. El recuento global no constituye una proyección de cuántos clientes obtendrían una evaluación con una política histórica. Para evaluar puntualidad se necesitan, además del vencimiento oficial, aplicaciones admitidas y evidencia suficiente de liquidación y reversas. Las cabeceras de ventas, las líneas comerciales, el saldo de cliente y la fecha de última modificación no sustituyen esa evidencia.

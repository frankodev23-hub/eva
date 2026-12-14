# EVA 2.0.0 · Ficha y progreso de entregas

Mi ruta muestra tres acciones por parada. El mapa navega a la tienda, la ficha agrupa los documentos verificados del cliente en esa hoja y Entrega reúne el registro, el cobro, las correcciones y las demás actividades. La próxima parada conserva el orden y busca el primer documento pendiente de la jornada. Marcar una entrega fuera de orden no cambia las anteriores. El borde animado respeta la preferencia de movimiento reducido.

El importe neto de la hoja es la suma decimal de los importes guardados en Facturación, con los créditos como resta. Se muestra por separado del saldo total informado por el último snapshot de cuentas por cobrar. El importe original y saldo de cada documento proceden de sus registros sincronizados o del archivo autorizado. Si falta un saldo de la hoja, el neto queda sin determinar. Los descuentos y horarios se leen de las anotaciones de EVA y no se aplican a los importes.

COD y COD HOT se muestran como «Cobrar al momento de la entrega» sin actualizar el término original. Los demás términos se muestran como fueron registrados. El número de tienda y los contactos comerciales se mantienen separados. WhatsApp usa un número internacional explícito o una normalización norteamericana válida en la empresa CAD. Sin un número internacional verificable solo se ofrece la llamada si es posible.

El panel del vendedor muestra progreso de su cartera por hoja. Puede destacar la próxima parada real de la hoja solo si pertenece a esa cartera. Se conservan el registro auditable de entregas, la protección sobre los cobros y los avisos internos y Web Push. Otros eventos se registran como actividades nuevas, con sus observaciones e historial, sin reescribir las anotaciones anteriores.

## Instalación y reversión

Aplica `supabase/migrations/20261215140000_eva_delivery_operating_card.sql` con la conexión administrativa SSL aprobada mediante `psql -X -W -v ON_ERROR_STOP=1 -f`. Confirma el COMMIT y ejecuta `diagnostics/eva-delivery-operating-card-verify.sql` antes de publicar el frontend. La migración cambia consultas y permisos de ejecución. No reescribe documentos, saldos o entregas.

Para revertir, restaura primero el frontend anterior y ejecuta `diagnostics/eva-delivery-operating-card-rollback.sql`. El script restaura la ficha anterior, elimina el RPC nuevo del vendedor y conserva los registros operativos.

# EVA 2.0.0 · Uso móvil y Web Push

Mi ruta conserva el calendario plegado, muestra acciones táctiles con etiquetas accesibles y agrupa documentos consecutivos solo si comparten un identificador de cliente y dirección. Las acciones de cada documento y la fecha de entrega conservan sus controles existentes. La campana abre el centro de avisos de ruta, con contador y acceso a la fecha de la operación.

Web Push utiliza un service worker, suscripciones individuales, VAPID y una cola privada. La función programada revisa la cola cada dos minutos. Al reclamar trabajos comprueba la autorización del destinatario, la asignación vigente cuando corresponde y el estado de la suscripción. Los mensajes de pantalla bloqueada son genéricos. Los avisos internos siguen disponibles si una notificación push no llega.

## Activación en iPhone

1. Usa un iPhone con iOS 16.4 o posterior. Abre el portal Employee de EVA en Safari con el dominio de producción que usas normalmente.
2. En Safari toca **Compartir → Añadir a pantalla de inicio**. Si aparece **Abrir como app web**, déjalo activado. Toca **Añadir**.
3. Abre EVA desde el icono nuevo e inicia sesión. En **Menú → Notificaciones push**, toca **Activar notificaciones** y elige **Permitir**.
4. Cuando se muestre **Notificaciones activadas en este dispositivo**, toca **Enviar prueba**. Sal a la pantalla de inicio o bloquea el teléfono y espera el próximo ciclo de envío. Toca **EVA · Notificación de prueba**. Debe abrir Employee.
5. En una segunda prueba, guarda una hoja válida para ese conductor. Comprueba que el aviso genérico abra Mi ruta en la fecha de la hoja y que el buzón interno conserve el aviso.
6. Si el permiso está denegado, revisa **Ajustes → Notificaciones → EVA Business**. Comprueba también los modos de concentración si el aviso aparece en el centro de notificaciones sin banner.

[Compatibilidad Web Push en iPhone y iPad](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

En Android, abre EVA en un navegador compatible, instala la app si deseas la experiencia PWA y usa el mismo control de activación. La entrega en iPhone y Android físicos requiere comprobación en esos dispositivos. Las pruebas del paquete usan emulación táctil, cifrado VAPID de prueba, proveedor simulado y eventos PushEvent sintéticos.

## Instalación y reversión

1. Aplica `supabase/migrations/20261215120000_eva_web_push.sql` mediante la conexión administrativa SSL aprobada. Provéase únicamente el SHA-256 del token del emisor en `private.eva_push_worker_config`. En Netlify, el servidor usa `EVA_PUSH_WORKER_TOKEN`, `EVA_PUSH_VAPID_PUBLIC_KEY`, `EVA_PUSH_VAPID_PRIVATE_KEY`, `EVA_PUSH_VAPID_SUBJECT`, `EVA_PUSH_SUPABASE_URL` y `EVA_PUSH_SUPABASE_KEY`. El endpoint público de configuración entrega exclusivamente la clave pública.
2. Ejecuta `diagnostics/eva-web-push-verify.sql` y publica el frontend y la función programada mediante PR.
3. Para revertir, restaura el frontend previo y ejecuta `diagnostics/eva-web-push-rollback.sql`. La reversión elimina la cola y suscripciones de Web Push. Conserva los avisos internos, las rutas y las operaciones existentes. Los teléfonos deberán volver a suscribirse si se reinstala.

[Funciones programadas en Netlify](https://docs.netlify.com/build/functions/scheduled-functions/)

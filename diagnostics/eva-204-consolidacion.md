# EVA CAD 2.0.4 — distribución y control de saldos

La rama estable es `release/eva-fase-1`. Chrome carga el directorio `integrations/netsuite-browser`. El identificador esperado es `lpedhhlohcnjfpofillphffdikpkdpaa`. La carpeta de una instalación anterior puede tener otro nombre.

## Actualizar un equipo

1. Identificar el perfil que mantiene la sesión de NetSuite y la ruta cargada en chrome://extensions. Comprobar en ev-import que el turno terminó. Evitar iniciar un segundo importador.
2. En un clon limpio de la rama estable comprobar `git status -sb` y ejecutar `git pull --ff-only origin release/eva-fase-1`. Si hay cambios locales o se trabaja en otra rama, conservarlos y utilizar un clon separado.
3. Si Chrome carga otra ruta, respaldar esa carpeta y actualizar los archivos de la extensión allí desde el clon estable. Un pull en otro directorio no actualiza la ruta activa. Mantener el perfil, la clave del manifiesto, el almacenamiento local y la instalación existente. No desinstalar.
4. Recargar la extensión existente. Comprobar versión 2.0.4, coordinador hf3.1, protocolo 7, identidad, permisos, conexión y alarma de 30 segundos. El panel avisa de versiones anteriores. No habilitar perfiles antiguos o duplicados. La reserva por compañía impide turnos simultáneos, pero no autentica la versión del navegador.
5. Validación aislada disponible mediante `node diagnostics/eva-204-extension.mjs RUTA_ANTERIOR` con EVA_TEST_CHROMIUM y EVA_PLAYWRIGHT_TEST_MODULE. No usar perfiles operativos para las pruebas.

## Control financiero

Aplicar en orden 20261217051000, 20261217052900 y 20261217055000 solo donde falten. Conservar el historial de cada instalación. El último cambio reutiliza eva_score_preview_refresh con la reserva y las reglas financieras existentes. No requiere otra tarea programada.
La cola privada eva_projection_pending recoge cambios entre cortes y observaciones de Score. Cada llamada comprueba hasta 48 clientes contra un corte compatible. eva_projection_incidents registra componente, recibo, recurrencia y recuperación. Las diferencias de exposición se contrastan con documentos abiertos admitidos en Cuentas por cobrar. Nunca se compara el total bruto de facturas con el saldo neto como si fueran equivalentes. El dashboard toma el saldo oficial y los reportes de ventas y créditos tienen conceptos propios. Los controles de contrato detectan cambios en sus funciones SQL, no en el HTML, exportaciones ni filtros de cada usuario. Revisar cualquier cambio de contrato antes de actualizar las huellas.
La recuperación recalcula únicamente la proyección de Score con el mecanismo existente. Los lectores dinámicos vuelven a consultar el corte publicado. Un conflicto real del origen exige investigación. No corregir registros contables desde este control.
Para revertir únicamente el control usar diagnostics/eva-projection-guard-revert.sql. Se conserva la cola y la evidencia. Ejecutar `node --test tests/eva-204.test.mjs` para comprobar instalación, idempotencia, aislamiento, recuperación y reversión con datos locales.

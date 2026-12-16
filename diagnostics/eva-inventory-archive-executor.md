# Archivado de inventario con una identidad dedicada

La migración 20261216196000 crea el rol de permisos `eva_inventory_archive_executor` sin acceso directo a staging. El rol habilita únicamente la consulta de candidatos, la exportación, la verificación de WAL y el retiro auditado. El servidor valida la empresa contra `session_user`.

## Alta y comprobación

1. Ejecutar la prueba aislada `eva-inventory-archive-executor-lab.sql`, la migración y el verificador. Ejecutar la instalación mediante una conexión administrativa autorizada.
2. Crear un login PostgreSQL dedicado `eva_inv_archive_<empresa>` con `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`. Establecer su secreto con el comando interactivo `\password` de psql. Otorgarle el rol de permisos y registrar el nombre de login y el UUID de empresa en `eva_archive.company_access`. Conectar como ese login y comprobar el rechazo para una empresa ajena.
3. Usar una cuenta Windows dedicada con inicio de sesión por lotes, acceso de lectura al código y al certificado, y acceso de escritura a la carpeta de respaldo autorizada. Proteger el secreto de base de datos con DPAPI mediante `Read-Host -AsSecureString` y `Export-Clixml` desde esa misma identidad. Mantener el archivo cifrado fuera de Git.
4. Registrar el trabajo con `scripts/eva-register-inventory-archive.ps1`, usando el login dedicado, su certificado y la credencial de la cuenta Windows. El instalador ejecuta una pasada acotada, valida TLS y registra la tarea horaria con nivel limitado. Confirmar una ejecución programada con la cuenta Windows desconectada.

El retiro exige evidencia de publicación y cobertura posterior, reconciliación sin errores, recuento exacto y SHA-256 de los datos archivados. La tarea conserva los manifiestos y respaldos existentes y limita cada ejecución a cuatro candidatos.

## Reversión

Deshabilitar la tarea de Windows y bloquear el login dedicado. Ejecutar `eva-inventory-archive-executor-revert.sql`. Los archivos de respaldo y la auditoría existente se conservan.

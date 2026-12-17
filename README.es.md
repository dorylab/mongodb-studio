# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

Espacio de trabajo de solo lectura de Dory para MongoDB 7 / 8.

Explora colecciones, tipos de campos inferidos e índices. Ejecuta Find y agregaciones. Usa una URI (incluido Atlas SRV) o configura servidores, SCRAM y TLS. Sin SRV incluye todos los miembros del conjunto de réplicas. Usa JSON extendido para BSON. Se bloquean JavaScript, uniones entre colecciones y escrituras.

![MongoDB Studio](docs/workspace.png)

## Instalación

Usa Dory con la API remota v2. En el centro de aplicaciones instala el archivo `local.*.doryapp` de `dist/local` correspondiente a la plataforma y aprueba el controlador tras revisarlo. En Desktop crea y prueba la conexión. En Web autohospedada el administrador configura la fuente remota y la asigna a una organización. Los miembros seleccionan la fuente asignada.

Usa permisos de solo lectura en la base de datos y TLS. Habilita la red privada solo en entornos de confianza. Vuelve a introducir los ajustes al editar. Comprueba la conexión a la nube en tu entorno.

Selecciona un recurso y ejecuta los ejemplos en el editor correspondiente con Ctrl/Cmd + Enter. La imagen usa datos de ejemplo.

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## Desarrollo

Usa Node.js 24 y npm. `vendor/` incluye paquetes preliminares de Dory. Compila en la plataforma de destino. `npm run preview` usa datos de ejemplo. Pulsa Ctrl+C para salir. `npm run package` prepara un borrador de catálogo sin firma. La versión local tiene sus propios identificadores de aplicación y controlador.

```sh
npm ci
npm ci --prefix driver --ignore-scripts
npm run typecheck
npm run lint
npm run format:check
npm test
npm run check
npx playwright install chromium
npm run test:e2e
npm run build
npm run package:local
```

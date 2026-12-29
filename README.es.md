# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

Espacio de trabajo de solo lectura de Dory para MongoDB 7 / 8.

En Documentos puedes filtrar por tipo BSON, inspeccionar campos anidados, comparar dos documentos y graficar una página. Edita JSON extendido o convierte Find en una canalización. Las vistas y los favoritos se guardan por conexión. El historial se limita a la sesión actual.

![MongoDB Studio](docs/workspace.png)

En «Árbol», pulsa Intro o Espacio para expandir un campo. Selecciona un valor para copiar su JSON extendido o filtrar por su ruta anidada. El árbol usa `react-json-tree`. El visor JSON de solo lectura usa Monaco Editor y permite plegar el contenido y buscar con Ctrl/Cmd + F.

Reordena, desactiva y duplica etapas. La vista previa ejecuta la entrada y la salida por separado y muestra hasta diez documentos de cada una. Esquema analiza hasta 1.000 documentos y permite filtrar por tipo o valor. Explain usa `queryPlanner` por defecto. Elige `executionStats` para ejecutar el plan ganador. Resumen y Rendimiento requieren los permisos para `collStats` y `serverStatus`.

![Vista previa de una etapa](docs/pipeline.png)

Se permite `$lookup` de igualdad entre colecciones autorizadas de la misma base de datos. Se bloquean las subconsultas en uniones, JavaScript y las escrituras. Usa una URI (incluido Atlas SRV) o configura servidores, SCRAM y TLS. Sin SRV incluye todos los miembros del conjunto de réplicas.

Los hosts compatibles permiten exportar la página en CSV (columnas visibles), JSON o JSONL (JSON extendido). La vista previa usa datos locales y métricas simuladas.

## Instalación

Usa Dory con la API remota v2. En el centro de aplicaciones instala el archivo `local.*.doryapp` de `dist/local` correspondiente a la plataforma y aprueba el controlador tras revisarlo. En Desktop crea y prueba la conexión. En Web autohospedada el administrador configura la fuente remota y la asigna a una organización. Los miembros seleccionan la fuente asignada.

Este controlador requiere un host compatible con las operaciones estándar de registros. La interfaz y la vista previa son de solo lectura. Con la aprobación del host y permisos en la base de datos, Work puede insertar, actualizar o eliminar un documento por ID. Limita los permisos de escritura a la colección necesaria. Para insertar, usa un ID nuevo. Para actualizar o eliminar, consulta primero `query` y envía su `version`. Si el documento cambió, revísalo antes de volver a solicitar la escritura.

Para consultas, usa permisos de solo lectura en la base de datos y TLS. Habilita la red privada solo en entornos de confianza. Vuelve a introducir los ajustes al editar. Comprueba la conexión a la nube en tu entorno.

Selecciona un recurso y ejecuta los ejemplos en el editor correspondiente con Ctrl/Cmd + Enter. La imagen usa datos de ejemplo.

### Work · Chart · Report · Knowledge

Work usa `findTable` para documentos y `aggregateTable` para canalizaciones de solo lectura. Ambos reciben `{database, collection, body}`. Para totales usa `$group` y un orden estable con `$sort`. Para obtener todos los datos evita las muestras, los límites y los desplazamientos. Knowledge llama a `describeMetadata` con un nombre como `shop.orders`. La ausencia de un campo en una muestra no demuestra que se haya eliminado.

Requiere Dory 0.45.0 o posterior. Work comprueba la consulta y la versión del contenido entre páginas. Una actualización manual de una lectura repetible crea otra instantánea.

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## Desarrollo

En `driver/src`, `defineDriver` lee las capacidades de `dory.manifest.json`, gestiona las conexiones y valida las solicitudes. El controlador ejecuta las operaciones de base de datos. Dory gestiona la aprobación y la verificación mediante una nueva lectura en Work.

Usa Node.js 24 y npm. `vendor/` fija App Kit y el protocolo del controlador en la versión 1.2.0. Studio conserva la interfaz y el SDK del navegador 1.0.0 para el editor Monaco y la navegación lateral. La configuración de npm permite compartir el protocolo 1.2.0. Compila en la plataforma de destino. `npm run preview` usa datos de ejemplo. Pulsa Ctrl+C para salir. `npm run package` prepara un borrador de catálogo sin firma. La versión local tiene sus propios identificadores de aplicación y controlador.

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

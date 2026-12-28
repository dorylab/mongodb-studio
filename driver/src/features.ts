import type { Features } from '@getdory/app-protocol';
export const features: Features = {
    methods: [
        'listDatabases',
        'listCollections',
        'find',
        'aggregate',
        'inferSchema',
        'listIndexes',
        'nextPage',
        'closeCursor',
        'explain',
        'overview',
        'performance',
        'previewStage',
    ],
    capabilities: ['catalog.list', 'schema.read', 'data.scan', 'data.query', 'data.insert', 'data.update', 'data.delete'],
};
export const hello = () => ({ protocolVersion: 1 as const, ...features });

import type { Features } from '@getdory/app-protocol';
export const features: Features = {
    methods: ['listDatabases', 'listCollections', 'find', 'aggregate', 'inferSchema', 'listIndexes', 'nextPage', 'closeCursor'],
    capabilities: ['catalog.list', 'schema.read', 'data.scan'],
};
export const hello = () => ({ protocolVersion: 1 as const, ...features });

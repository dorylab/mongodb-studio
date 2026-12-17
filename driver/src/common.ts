import { isIP, BlockList } from 'node:net';
import { lookup } from 'node:dns/promises';
import type { RemoteValues } from '@getdory/app-protocol';
export type Row = Record<string, unknown>;
export function valid(ok: unknown, code = 'INVALID_QUERY'): asserts ok {
    if (!ok) throw Error(code);
}
export function record(v: unknown): v is Row {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function check(value: unknown, forbidden: Set<string>, depth = 0) {
    valid(depth <= 50);
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        valid(!['__proto__', 'prototype', 'constructor'].includes(key) && !forbidden.has(key));
        check(child, forbidden, depth + 1);
    }
}
export function timeout(options: RemoteValues) {
    const n = Number(options.timeout || 20);
    valid(Number.isInteger(n) && n > 0 && n <= 20, 'INVALID_REQUEST');
    return n * 1000;
}
const privateIPs = new BlockList();
for (const [addr, bits] of [
    ['127.0.0.0', 8],
    ['10.0.0.0', 8],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
    ['100.64.0.0', 10],
    ['::1', 128],
    ['fc00::', 7],
] as const)
    privateIPs.addSubnet(addr, bits, isIP(addr) === 6 ? 'ipv6' : 'ipv4');
const denied = new BlockList();
for (const [addr, bits] of [
    ['169.254.0.0', 16],
    ['0.0.0.0', 8],
    ['224.0.0.0', 3],
    ['::', 128],
    ['fe80::', 10],
    ['ff00::', 8],
] as const)
    denied.addSubnet(addr, bits, isIP(addr) === 6 ? 'ipv6' : 'ipv4');
export async function resolveHost(host: string, options: RemoteValues) {
    const results = await lookup(host, { all: true }).catch(() => {
        throw Error('NETWORK_UNREACHABLE');
    });
    valid(results.length, 'NETWORK_UNREACHABLE');
    for (const { address, family } of results) {
        const kind = family === 6 ? 'ipv6' : 'ipv4';
        valid(!denied.check(address, kind) && (options.privateNetwork === 'true' || !privateIPs.check(address, kind)), 'FORBIDDEN');
    }
    return results;
}
export function bounded<T>(result: T) {
    valid(Buffer.byteLength(JSON.stringify(result)) < 3_900_000, 'MESSAGE_TOO_LARGE');
    return result;
}
export function failure(error: unknown): never {
    const message = error instanceof Error ? error.message : '';
    if (
        [
            'INVALID_QUERY',
            'INVALID_REQUEST',
            'FORBIDDEN',
            'AUTH_FAILED',
            'QUERY_TIMEOUT',
            'NETWORK_UNREACHABLE',
            'TLS_FAILED',
            'CURSOR_EXPIRED',
            'MESSAGE_TOO_LARGE',
            'CANCELLED',
        ].includes(message)
    )
        throw error;
    const code = record(error) ? error.code : null;
    if (code === 13) throw Error('FORBIDDEN');
    if (code === 18 || /authenticat|bad auth/i.test(message)) throw Error('AUTH_FAILED');
    if (code === 43) throw Error('CURSOR_EXPIRED');
    if (/tls|certificate|ssl|self.signed/i.test(message)) throw Error('TLS_FAILED');
    if (/ECONN|ENOTFOUND|EHOST|network|server selection/i.test(message)) throw Error('NETWORK_UNREACHABLE');
    if (code === 50 || /timed? ?out|timeout/i.test(message)) throw Error('QUERY_TIMEOUT');
    throw Error('INVALID_QUERY');
}

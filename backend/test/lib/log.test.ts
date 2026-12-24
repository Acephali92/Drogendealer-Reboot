import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { logSerializers } from '../../src/lib/log.js';

describe('request log without client addresses (ADR-015)', () => {
  it('logs method, url and host, but neither remoteAddress nor remotePort', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(...chunk.toString('utf8').split('\n').filter(Boolean));
        done();
      },
    });
    const app = Fastify({ logger: { level: 'info', serializers: logSerializers, stream } });
    app.get('/x', async () => ({ ok: true }));
    await app.inject({ method: 'GET', url: '/x?a=1', remoteAddress: '203.0.113.7' });
    await app.close();

    const incoming = lines.map((l) => JSON.parse(l)).find((l) => l.msg === 'incoming request');
    expect(incoming.req).toEqual({ method: 'GET', url: '/x?a=1', host: 'localhost:80' });
    expect(lines.join('\n')).not.toContain('203.0.113.7');
    expect(lines.join('\n')).not.toContain('remoteAddress');
    expect(lines.join('\n')).not.toContain('remotePort');
  });
});

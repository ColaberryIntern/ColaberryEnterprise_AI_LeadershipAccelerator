/**
 * The production transport for safeEgress.ts: one HTTPS POST with Node's https module, using the guarded
 * DNS lookup (so the address checked is the address dialed), certificate verification on (the default),
 * no redirects (https.request never follows them), a hard whole-request deadline, and at most maxBytes of the reply.
 */
import https from 'https';
import { promises as dns } from 'dns';
import type { LookupAddress } from 'dns';
import { EgressError, type EgressTransport } from './safeEgress';

export const resolveAll = (host: string): Promise<LookupAddress[]> => dns.lookup(host, { all: true, verbatim: true });

export const httpsTransport: EgressTransport = {
  post: (u, headers, body, opts) => new Promise((resolve, reject) => {
    const req = https.request({
      protocol: 'https:', hostname: u.hostname, port: 443, path: `${u.pathname}${u.search}`, method: 'POST',
      headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, lookup: opts.lookup as never, timeout: opts.timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > opts.maxBytes) { req.destroy(new EgressError('ResponseTooLarge', 'reply over the size limit')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', (e) => reject(e));
    });
    // timeout above is an IDLE timer (it restarts on every byte); this is the hard deadline for the whole request,
    // so an endpoint that drips bytes cannot hold the socket open past timeoutMs (AB3.1 attempt 2).
    const deadline = setTimeout(() => req.destroy(new EgressError('TimeoutError', 'webhook timed out')), opts.timeoutMs);
    req.on('close', () => clearTimeout(deadline));
    req.on('timeout', () => req.destroy(new EgressError('TimeoutError', 'webhook timed out')));
    req.on('error', (e: Error) => reject(e instanceof EgressError ? e : new EgressError((e as { name?: string }).name === 'PrivateAddress' ? 'PrivateAddress' : 'UpstreamUnavailable', e.message)));
    req.end(body);
  }),
};

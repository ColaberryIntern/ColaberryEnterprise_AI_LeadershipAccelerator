import express from 'express';
import { mountSynapseConnect } from '../mount';

/** SC1.1: the mount guard. Off registers nothing (kit NF-1, "off means the routes do not exist"); on registers both. */
describe('mountSynapseConnect', () => {
  const routers = () => ({ publicRouter: express.Router(), adminRouter: express.Router() });

  it('registers nothing when the flag is off', () => {
    const app = { use: jest.fn() };
    expect(mountSynapseConnect(app, routers(), false)).toEqual({ mounted: [] });
    expect(app.use).not.toHaveBeenCalled();
  });

  it('registers both routers when the flag is on, public first', () => {
    const app = { use: jest.fn() };
    const r = routers();
    expect(mountSynapseConnect(app, r, true)).toEqual({ mounted: ['public', 'admin'] });
    expect(app.use.mock.calls).toEqual([[r.publicRouter], [r.adminRouter]]);
  });

  it('on, with no routers yet (before SC1.3 / SC2.1), registers nothing and does not throw', () => {
    const app = { use: jest.fn() };
    expect(mountSynapseConnect(app, {}, true)).toEqual({ mounted: [] });
    expect(app.use).not.toHaveBeenCalled();
  });

  it('the default follows FLAGS.synapseConnect, which is off unless ENABLE_SYNAPSE_CONNECT is exactly "true"', () => {
    const prev = process.env.ENABLE_SYNAPSE_CONNECT;
    try {
      for (const [value, expected] of [[undefined, 0], ['false', 0], ['TRUE', 0], ['1', 0], ['true', 2]] as const) {
        jest.isolateModules(() => {
          if (value === undefined) delete process.env.ENABLE_SYNAPSE_CONNECT; else process.env.ENABLE_SYNAPSE_CONNECT = value;
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const { mountSynapseConnect: mount } = require('../mount') as typeof import('../mount');
          const app = { use: jest.fn() };
          mount(app, routers());
          expect(app.use).toHaveBeenCalledTimes(expected);
        });
      }
    } finally {
      if (prev === undefined) delete process.env.ENABLE_SYNAPSE_CONNECT; else process.env.ENABLE_SYNAPSE_CONNECT = prev;
    }
  });

  it.each([[false, 404], [true, 200]] as const)('a real express app: flag %s answers %s on a Connect path', async (on, status) => {
    const app = express();
    const r = routers();
    r.publicRouter.get('/api/ali/ping', (_req, res) => { res.json({ ok: true }); });
    mountSynapseConnect(app, r, on);
    const server = app.listen(0);
    try {
      const { port } = server.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${port}/api/ali/ping`);
      expect(res.status).toBe(status);
    } finally {
      server.close();
    }
  });
});

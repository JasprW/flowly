// DaemonClient options for developer scripts that talk to the local Paseo daemon, as server/local-daemon.ts connects:
// the owner socket in paseo.pid (Paseo 0.21.4+), or on older versions the listen address with the credential file.
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { WebSocket } from 'ws';

export function localDaemonOptions(home) {
  const { ownerEndpoint, listen } = JSON.parse(readFileSync(join(home, 'paseo.pid'), 'utf8'));
  if (ownerEndpoint) {
    const socketPath = ownerEndpoint.replace(/^(unix|pipe):\/\//, '');
    return {
      url: 'ws://localhost/ws',
      webSocketFactory: (url, options) => new WebSocket(url, options?.protocols, { headers: options?.headers, createConnection: () => connect(socketPath) }),
    };
  }
  const token = readFileSync(join(home, 'local-credential'), 'utf8').trim();
  return { url: `ws://${listen.replace(/^tcp:\/\//, '')}/ws`, localCredential: () => token };
}

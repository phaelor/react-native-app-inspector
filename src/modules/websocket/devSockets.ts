export interface DevSocketContext {
  /** URL the JS bundle was loaded from; anything but http(s) means no dev server. */
  scriptUrl: string | undefined;
  /** `__REACT_DEVTOOLS_PORT__`, when the app set one. */
  devToolsPort?: unknown;
}

const PACKAGER_PATHS = ['/hot', '/message', '/inspector/device'];
const DEFAULT_DEVTOOLS_PORT = 8097;
// Not `new URL()`: React Native's implementation has no hostname or port.
const ADDRESS =
  /^(https?|wss?):\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)(?::(\d+))?([^?#]*)/i;

interface Address {
  host: string;
  port: number;
  path: string;
}

function parseAddress(url: string): Address | null {
  const match = ADDRESS.exec(url);
  if (!match) {
    return null;
  }
  const [, scheme = '', host = '', port, path = ''] = match;
  const secure = /s$/i.test(scheme);
  return {
    host: host.toLowerCase(),
    port: port === undefined ? (secure ? 443 : 80) : Number(port),
    path,
  };
}

/**
 * React Native's own traffic: fast refresh and the packager on the dev
 * server's host and port, React DevTools (older releases) on the same host.
 * Another port on that host is the app's.
 */
export function isDevSocket(url: string, context: DevSocketContext): boolean {
  const { scriptUrl, devToolsPort } = context;
  if (!scriptUrl || !/^https?:/i.test(scriptUrl)) {
    return false;
  }
  const server = parseAddress(scriptUrl);
  const socket = parseAddress(url);
  if (!server || !socket || server.host !== socket.host) {
    return false;
  }
  if (socket.port === server.port && PACKAGER_PATHS.includes(socket.path)) {
    return true;
  }
  return (
    socket.port === Number(devToolsPort ?? DEFAULT_DEVTOOLS_PORT) &&
    (socket.path === '' || socket.path === '/')
  );
}

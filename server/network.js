import os from 'node:os';

/**
 * Return local non-loopback IPv4 URLs so phones/TSDs on the same Wi-Fi can connect.
 */
export function getLanUrls(port) {
  const ifaces = os.networkInterfaces();
  const urls = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        urls.push({
          interface: name,
          ip: info.address,
          url: `http://${info.address}:${port}`
        });
      }
    }
  }
  return urls;
}


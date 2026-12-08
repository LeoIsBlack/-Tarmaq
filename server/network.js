import os from 'node:os';

// Адаптеры VirtualBox, VMware, Hyper-V, Docker и WSL: телефон по Wi-Fi до них не достучится
const VIRTUAL_MAC = [/^0a:00:27/i, /^08:00:27/i, /^00:50:56/i, /^00:0c:29/i, /^00:05:69/i, /^00:1c:14/i, /^00:15:5d/i, /^02:42/i];
const VIRTUAL_NAME = /virtualbox|vmware|vethernet|hyper-v|docker|wsl|loopback|vbox|tap|tun/i;
const WIRELESS_NAME = /wi-?fi|wlan|wireless|беспровод/i;

/**
 * Адреса компьютера в локальной сети, по которым телефоны и ТСД откроют Tarmaq.
 * Первым идёт Wi-Fi: его и показывает QR-код в настройках.
 */
export function getLanUrls(port) {
  const ifaces = os.networkInterfaces();
  const urls = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal || info.address.startsWith('169.254.')) continue;
      if (VIRTUAL_NAME.test(name) || VIRTUAL_MAC.some((re) => re.test(info.mac || ''))) continue;
      urls.push({
        interface: name,
        ip: info.address,
        url: `http://${info.address}:${port}`,
        wireless: WIRELESS_NAME.test(name)
      });
    }
  }
  urls.sort((a, b) => Number(b.wireless) - Number(a.wireless));
  return urls.map(({ wireless, ...rest }) => rest);
}

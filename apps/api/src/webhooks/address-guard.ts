import { BlockList, isIP } from "node:net";

/**
 * Addresses a webhook (F5) must never reach: the server itself and every network that is not
 * the public internet, so that a webhook cannot be turned against the own network (SSRF).
 * plan step 8 lists the ranges; the ones for documentation and testing are
 * added, as they are never a real target either.
 */
// Two lists: node also matches an IPv4 address against IPv6 ranges that embed IPv4 (as
// "::ffff:0:0/96"), which would make every IPv4 address internal.
const INTERNAL_V4 = new BlockList();
const INTERNAL_V6 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and 255.255.255.255 (broadcast)
] as const) {
  INTERNAL_V4.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["::", 96], // IPv4-compatible (deprecated)
  ["::ffff:0:0", 96], // IPv4 in IPv6
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48], // local NAT64
  ["100::", 64], // discard
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
] as const) {
  INTERNAL_V6.addSubnet(network, prefix, "ipv6");
}

/** Whether an IP address lies in the own network or anywhere a webhook must not go. */
export function isInternalAddress(address: string): boolean {
  // A zone ("fe80::1%eth0") names an interface of this machine: always internal.
  if (address.includes("%")) return true;
  const family = isIP(address);
  if (family === 0) return true;
  return family === 4 ? INTERNAL_V4.check(address, "ipv4") : INTERNAL_V6.check(address, "ipv6");
}

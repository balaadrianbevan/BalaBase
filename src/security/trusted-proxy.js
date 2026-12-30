import { BlockList, isIP } from "node:net";

export function createTrustedProxyBlockList(cidrs = []) {
  if (typeof cidrs === "string") {
    cidrs = cidrs.split(",").map(value => value.trim()).filter(Boolean);
  }
  if (!Array.isArray(cidrs)) {
    throw new TypeError("Trusted proxy CIDRs must be an array or comma-separated string.");
  }

  const blockList = new BlockList();
  for (const entry of cidrs) {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new TypeError("Every trusted proxy entry must be a non-empty IP or CIDR.");
    }
    const [address, prefixText, ...extra] = entry.trim().split("/");
    const family = isIP(address);
    if (!family || extra.length > 0) {
      throw new TypeError("A trusted proxy entry must contain a valid IPv4 or IPv6 address/CIDR.");
    }
    if (prefixText === undefined) {
      blockList.addAddress(address, family === 4 ? "ipv4" : "ipv6");
      continue;
    }
    if (!/^\d+$/.test(prefixText)) {
      throw new TypeError("A trusted proxy CIDR prefix must be an integer.");
    }
    const prefix = Number(prefixText);
    const maxPrefix = family === 4 ? 32 : 128;
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) {
      throw new RangeError("A trusted proxy CIDR prefix is outside its address-family range.");
    }
    blockList.addSubnet(address, prefix, family === 4 ? "ipv4" : "ipv6");
  }
  return blockList;
}

function isTrustedProxy(address, trustedProxies) {
  const family = isIP(address);
  if (!family) return false;
  return trustedProxies.check(address, family === 4 ? "ipv4" : "ipv6");
}

export function resolveClientAddress(request, trustedProxies = new BlockList()) {
  const remoteAddress = request?.socket?.remoteAddress;
  if (typeof remoteAddress !== "string" || !isIP(remoteAddress)) return null;
  if (!isTrustedProxy(remoteAddress, trustedProxies)) return remoteAddress;

  const forwardedHeader = request.headers?.["x-forwarded-for"];
  if (typeof forwardedHeader !== "string" ||
      forwardedHeader.length > 2048) {
    return remoteAddress;
  }

  const forwarded = forwardedHeader.split(",").map(value => value.trim());
  if (forwarded.length === 0 || forwarded.length > 20 ||
      forwarded.some(address => !address || !isIP(address))) {
    return remoteAddress;
  }

  const chain = [...forwarded, remoteAddress];
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const address = chain[index];
    if (isTrustedProxy(address, trustedProxies)) continue;
    return address;
  }
  return remoteAddress;
}

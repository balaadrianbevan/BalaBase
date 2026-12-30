import assert from "node:assert/strict";
import { test } from "node:test";
import { createTrustedProxyBlockList, resolveClientAddress } from "./trusted-proxy.js";

test("trusted proxy configuration accepts IPv4 and IPv6 addresses and networks", () => {
  const list = createTrustedProxyBlockList(["127.0.0.1", "10.0.0.0/8", "::1/128", "2001:db8::/32"]);
  assert.equal(list.check("127.0.0.1"), true);
  assert.equal(list.check("10.20.30.40"), true);
  assert.equal(list.check("::1", "ipv6"), true);
  assert.equal(list.check("2001:db8::1", "ipv6"), true);
  assert.equal(list.check("192.0.2.1"), false);
});

test("trusted proxy configuration rejects malformed or out-of-range CIDRs", () => {
  for (const value of ["not-an-ip", "192.0.2.1/33", "2001:db8::1/129", "192.0.2.1/nope"]) {
    assert.throws(() => createTrustedProxyBlockList([value]));
  }
});

test("client-supplied forwarded headers are ignored when the socket peer is not trusted", () => {
  const trusted = createTrustedProxyBlockList(["10.0.0.0/8"]);
  const address = resolveClientAddress({
    socket: { remoteAddress: "192.0.2.10" },
    headers: { "x-forwarded-for": "198.51.100.99" }
  }, trusted);
  assert.equal(address, "192.0.2.10");
});

test("trusted proxy chain selects the first untrusted address from the right", () => {
  const trusted = createTrustedProxyBlockList(["10.0.0.0/8"]);
  const address = resolveClientAddress({
    socket: { remoteAddress: "10.0.0.2" },
    headers: { "x-forwarded-for": "198.51.100.10, 10.0.0.1" }
  }, trusted);
  assert.equal(address, "198.51.100.10");
});

test("malformed forwarded chains fall back to the trusted socket peer", () => {
  const trusted = createTrustedProxyBlockList(["10.0.0.0/8"]);
  for (const header of ["spoofed, 10.0.0.1", "10.0.0.1," + "1.2.3.4,".repeat(21)]) {
    assert.equal(resolveClientAddress({
      socket: { remoteAddress: "10.0.0.2" },
      headers: { "x-forwarded-for": header }
    }, trusted), "10.0.0.2");
  }
});

test("missing or invalid socket addresses are unavailable", () => {
  assert.equal(resolveClientAddress({ socket: {}, headers: {} }), null);
});

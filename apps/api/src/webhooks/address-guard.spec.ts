import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SendFailure } from "../channels/senders.js";
import { isInternalAddress } from "./address-guard.js";
import { checkTarget, guardedLookup, HttpWebhookSender } from "./webhook-sender.js";

// Webhooks (F5) never reach the own network unless the admin names the host:
// plan step 8, one test per range.

describe("addresses in the own network", () => {
  it.each([
    ["0.0.0.0", "this network"],
    ["0.1.2.3", "this network"],
    ["10.0.0.1", "private"],
    ["10.255.255.255", "private"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["100.127.255.254", "carrier-grade NAT"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["169.254.169.254", "link-local, the metadata of clouds"],
    ["172.16.0.1", "private"],
    ["172.31.255.254", "private"],
    ["192.0.0.8", "protocol assignments"],
    ["192.0.2.1", "documentation"],
    ["192.168.1.1", "private"],
    ["198.18.0.1", "benchmarking"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.9", "documentation"],
    ["224.0.0.251", "multicast"],
    ["239.255.255.250", "multicast"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "broadcast"],
    ["::", "unspecified"],
    ["::1", "loopback"],
    ["::ffff:127.0.0.1", "IPv4 in IPv6"],
    ["::ffff:8.8.8.8", "IPv4 in IPv6, also a public one"],
    ["::127.0.0.1", "IPv4-compatible"],
    ["64:ff9b::a00:1", "NAT64"],
    ["64:ff9b:1::1", "local NAT64"],
    ["2002:a00:1::1", "6to4"],
    ["2001:0:4136:e378::1", "Teredo"],
    ["2001:db8::1", "documentation"],
    ["fc00::1", "unique local"],
    ["fd12:3456:789a::1", "unique local"],
    ["fe80::1", "link-local"],
    ["fe80::1%eth0", "link-local with a zone"],
    ["fec0::1", "site-local"],
    ["ff02::1", "multicast"],
    ["kein-ip", "not an address at all"],
  ])("refuses %s (%s)", (address) => {
    expect(isInternalAddress(address)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "100.128.0.1", "172.32.0.1", "192.169.0.1", "2606:4700::1111"])(
    "lets %s through",
    (address) => {
      expect(isInternalAddress(address)).toBe(false);
    },
  );
});

describe("the target of a webhook", () => {
  const refused = (address: string, hosts: string[] = []) => {
    try {
      checkTarget(address, hosts);
    } catch (error) {
      expect(error).toBeInstanceOf(SendFailure);
      expect((error as SendFailure).final).toBe(true);
      return (error as SendFailure).reason;
    }
    return null;
  };

  it("is HTTPS on port 443 on the internet, without user and password", () => {
    expect(refused("https://hooks.example.com/hakerl")).toBe(null);
    expect(refused("https://hooks.example.com:443/x")).toBe(null);
    expect(refused("http://hooks.example.com/x")).toBe("only https");
    expect(refused("https://hooks.example.com:8443/x")).toBe("only port 443");
    expect(refused("https://user:pw@hooks.example.com/x")).toBe("address with credentials");
    expect(refused("ftp://hooks.example.com/x")).toBe("only https");
    expect(refused("kein url")).toBe("address invalid");
    expect(refused("https://127.0.0.1/x")).toBe("address in the own network");
    expect(refused("https://[::1]/x")).toBe("address in the own network");
    expect(refused("https://localhost/x")).toBe("address in the own network");
    expect(refused("https://169.254.169.254/latest/meta-data")).toBe("address in the own network");
  });

  it("may be in the own network, over HTTP and on any port, for a host the admin names", () => {
    expect(refused("http://n8n.intern:5678/webhook", ["n8n.intern"])).toBe(null);
    expect(refused("http://10.0.0.5:8080/hook", ["10.0.0.5"])).toBe(null);
    expect(refused("http://N8N.INTERN/x", ["n8n.intern"])).toBe(null);
    // Only that host: another one in the same network stays closed.
    expect(refused("http://10.0.0.6:8080/hook", ["10.0.0.5"])).toBe("only https");
    expect(refused("https://10.0.0.6/hook", ["10.0.0.5"])).toBe("address in the own network");
  });

  it("refuses a name whose addresses lie in the own network, when it is resolved", async () => {
    const result = await new Promise<{ code?: string }>((resolve) => {
      guardedLookup("localhost", {}, (error) => {
        resolve({ code: error?.code ?? "none" });
      });
    });
    expect(result.code).toBe("WEBHOOK_INTERNAL");
  });
});

describe("sending to a host the admin allows", () => {
  let server: Server;
  let port: number;
  const received: { headers: IncomingMessage["headers"]; body: string }[] = [];
  let answer = 204;

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      request.on("end", () => {
        received.push({ headers: request.headers, body });
        response.writeHead(answer, answer === 302 ? { location: "http://127.0.0.1/" } : {});
        response.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) =>
      server.close(() => {
        resolve();
      }),
    );
  });

  it("posts the body with its headers, and names the outcome", async () => {
    const sender = new HttpWebhookSender();
    const request = {
      url: `http://127.0.0.1:${String(port)}/hook`,
      headers: { "x-hakerl-event": "task.created" },
      body: '{"event":"task.created"}',
    };
    await sender.post(request, ["127.0.0.1"]);
    expect(received.at(-1)?.body).toBe('{"event":"task.created"}');
    expect(received.at(-1)?.headers["x-hakerl-event"]).toBe("task.created");
    expect(received.at(-1)?.headers["content-type"]).toBe("application/json");

    answer = 302;
    await expect(sender.post(request, ["127.0.0.1"])).rejects.toMatchObject({
      reason: "webhook 302",
      final: true,
    });
    answer = 503;
    await expect(sender.post(request, ["127.0.0.1"])).rejects.toMatchObject({
      reason: "webhook 503",
      final: false,
    });
    answer = 204;
    // Without the admin's word the same address is refused before anything is sent.
    const before = received.length;
    await expect(sender.post(request, [])).rejects.toMatchObject({ final: true });
    expect(received.length).toBe(before);
  });
});

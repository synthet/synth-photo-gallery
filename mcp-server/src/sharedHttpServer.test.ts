import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { createDriftaraServer } from "./createDriftaraServer.js";
import { DriftaraService } from "./driftara/service.js";
import { SHARED_DRIFTARA } from "./names.js";
import { HTTP_ENV_PREFIX, readSharedHttpSettings, startSharedHttpServer } from "./sharedHttpServer.js";

const TOKEN = "test-bearer";
let server: http.Server;
let port: number;

before(async () => {
    const service = new DriftaraService();
    server = await startSharedHttpServer({ port: 0, token: TOKEN }, () => createDriftaraServer({ serverName: SHARED_DRIFTARA, service }).server);
    port = (server.address() as AddressInfo).port;
});
after(() => new Promise((resolve) => server.close(resolve)));

/** fetch() does not allow a wrong Host, so this uses node:http. */
function status(path: string, headers: Record<string, string>, method = "POST"): Promise<number> {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
        });
        req.on("error", reject);
        req.end();
    });
}

async function connect(): Promise<Client> {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
            requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
        }),
    );
    return client;
}

function env(values: Record<string, string>): NodeJS.ProcessEnv {
    return Object.fromEntries(Object.entries(values).map(([k, v]) => [`${HTTP_ENV_PREFIX}_${k}`, v]));
}

test("the headers alone decide who gets in", async () => {
    const good = { Authorization: `Bearer ${TOKEN}` };
    assert.equal(await status("/mcp", { ...good, Host: "example.com" }), 421);
    assert.equal(await status("/mcp", { ...good, Origin: "http://127.0.0.1" }), 403);
    assert.equal(await status("/mcp", {}), 401);
    assert.equal(await status("/mcp", { Authorization: "Bearer wrong" }), 401);
    assert.equal(await status("/other", good), 404);
    assert.equal(await status("/mcp", good, "GET"), 405);
    assert.equal(await status("/healthCheck", {}, "GET"), 200);
    assert.equal(await status("/healthCheck", { Host: "example.com" }, "GET"), 421);
});

test("a client gets the icon, embedded and small enough for the menu of a gateway", async () => {
    const client = await connect();
    const icons = client.getServerVersion()?.icons ?? [];
    await client.close();
    assert.equal(icons.length, 1);
    assert.deepEqual(Object.keys(icons[0]).sort(), ["mimeType", "src"]);
    const [head, data] = icons[0].src.split(",");
    assert.equal(head, "data:image/png;base64");
    const png = Buffer.from(data, "base64");
    assert.equal(png.subarray(0, 8).toString("latin1"), "\x89PNG\r\n\x1a\n");
    assert.ok(png.length <= 64 * 1024);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [32, 32]);
});

test("two clients work at the same time, each with its own answers", async () => {
    const [a, b] = await Promise.all([connect(), connect()]);
    assert.equal(a.getServerVersion()?.name, SHARED_DRIFTARA);
    const ids = ["system.status", "system.categories"];
    const calls = Array.from({ length: 20 }, (_, i) =>
        (i % 2 ? b : a).callTool({ name: "resolve", arguments: { action_id: ids[i % 2] } }),
    );
    for (const [i, result] of (await Promise.all(calls)).entries()) {
        const text = (result.content as { text: string }[])[0].text;
        assert.equal(JSON.parse(text).action_id, ids[i % 2]);
    }
    await a.close();
    assert.ok((await b.listTools()).tools.length > 0, "closing one client leaves the other alone");
    await b.close();
});

test("a failed call is an error", async () => {
    const client = await connect();
    assert.equal((await client.callTool({ name: "no-such-tool", arguments: {} })).isError, true);
    await client.close();
});

test("without the variables it stays on stdio", () => {
    assert.equal(readSharedHttpSettings({}), null);
    assert.equal(readSharedHttpSettings(env({ TRANSPORT: "stdio" })), null);
});

test("HTTP mode needs a bearer, a port and the loopback address", () => {
    const good = { TRANSPORT: "http", TOKEN, PORT: "7399", HOST: "127.0.0.1" };
    const values = env(good);
    assert.deepEqual(readSharedHttpSettings(values), { port: 7399, token: TOKEN });
    assert.equal(`${HTTP_ENV_PREFIX}_TOKEN` in values, false, "programs started later must not get the bearer");
    assert.throws(() => readSharedHttpSettings(env({ ...good, TOKEN: " " })), /bearer/);
    assert.throws(() => readSharedHttpSettings(env({ ...good, PORT: "0" })), /port/);
    assert.throws(() => readSharedHttpSettings(env({ ...good, HOST: "0.0.0.0" })), /127\.0\.0\.1/);
    assert.throws(() => readSharedHttpSettings(env({ ...good, TRANSPORT: "sse" })), /stdio or http/);
});

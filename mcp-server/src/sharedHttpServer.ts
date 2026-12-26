/**
 * HTTP mode: one driftara process for all MCP clients of one user, behind a local gateway.
 * The gateway starts it with the SYNTH_PHOTO_GALLERY_MCP_* variables (see mcp-gateway.json).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

export const HTTP_ENV_PREFIX = "SYNTH_PHOTO_GALLERY_MCP";
const LOOPBACK = "127.0.0.1";

export interface SharedHttpSettings {
    port: number;
    token: string;
}

/** Null for stdio. Takes the token out of `env`, so that no program started from here gets it. */
export function readSharedHttpSettings(env: NodeJS.ProcessEnv = process.env): SharedHttpSettings | null {
    const mode = env[`${HTTP_ENV_PREFIX}_TRANSPORT`] ?? "stdio";
    const token = env[`${HTTP_ENV_PREFIX}_TOKEN`];
    delete env[`${HTTP_ENV_PREFIX}_TOKEN`];
    if (mode === "stdio") return null;
    if (mode !== "http") throw new Error(`${HTTP_ENV_PREFIX}_TRANSPORT must be stdio or http.`);
    if (!token?.trim()) throw new Error(`HTTP mode needs a bearer in ${HTTP_ENV_PREFIX}_TOKEN.`);
    const port = Number(env[`${HTTP_ENV_PREFIX}_PORT`]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`HTTP mode needs a port in ${HTTP_ENV_PREFIX}_PORT.`);
    }
    if ((env[`${HTTP_ENV_PREFIX}_HOST`] ?? LOOPBACK) !== LOOPBACK) {
        throw new Error(`${HTTP_ENV_PREFIX}_HOST must be ${LOOPBACK}.`);
    }
    return { port, token };
}

/** The answer for a request that goes no further. Looks only at the headers, before the body is read. */
function answerFromHeaders(req: http.IncomingMessage, port: number, token: string): [number, string] | null {
    const digest = (text: string) => createHash("sha256").update(text).digest();
    if (req.headers.host !== `${LOOPBACK}:${port}`) return [421, "wrong host"];
    if (req.headers.origin !== undefined) return [403, "no web pages"];
    if (req.url === "/healthCheck") return [200, "ok"];
    if (!timingSafeEqual(digest(req.headers.authorization ?? ""), digest(`Bearer ${token}`))) return [401, "wrong bearer"];
    if (req.url !== "/mcp") return [404, "not found"];
    // Without sessions there is nothing to stream or to delete.
    if (req.method !== "POST") return [405, "only POST"];
    return null;
}

/** `build` makes a server for each request, so that nothing of one client can reach another. */
export async function startSharedHttpServer(settings: SharedHttpSettings, build: () => Server): Promise<http.Server> {
    let port = settings.port;
    const httpServer = http.createServer(async (req, res) => {
        const answer = answerFromHeaders(req, port, settings.token);
        if (answer) {
            res.writeHead(answer[0], { "Content-Type": "text/plain" }).end(answer[1]);
            return;
        }
        try {
            const server = build();
            const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
            res.on("close", () => void server.close().catch(() => undefined));
            await server.connect(transport);
            await transport.handleRequest(req, res);
        } catch (error) {
            console.error("[driftara-http]", error);
            if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" }).end("internal error");
        }
    });
    await new Promise<void>((resolve, reject) => {
        httpServer.once("error", reject);
        httpServer.listen(settings.port, LOOPBACK, resolve);
    });
    port = (httpServer.address() as AddressInfo).port;
    return httpServer;
}

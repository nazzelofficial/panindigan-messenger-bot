import Fastify, { type FastifyInstance } from "fastify";
import { WebSocketServer } from "ws";
import type { Server } from "node:http";
import type { AppConfig, ResolvedSecrets } from "../config/index.js";
import type { AppLogger } from "../logging/logger.js";
import type { Services } from "../services/container.js";
import type { MessengerGateway } from "../messenger/client.js";
import type { DatabaseManager } from "../databases/index.js";
import { hmacSha256, safeEqual } from "../utils/crypto.js";
import { readEnvironment } from "../utils/env.js";

export interface OptionalServers {
  stop(): Promise<void>;
}

/** Hosting platforms inject the bind port via SERVER_PORT (Bot-Hosting.net) or PORT. */
export function resolveUptimePort(config: AppConfig): number {
  const injected = readEnvironment("SERVER_PORT") ?? readEnvironment("PORT");
  if (injected === undefined) return config.uptimeEndpoint.port;
  const parsed = Number(injected);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535
    ? parsed
    : config.uptimeEndpoint.port;
}

/** Uptime server must bind to 0.0.0.0 for container/hosting platforms. */
export function resolveUptimeHost(_config: AppConfig): string {
  return "0.0.0.0";
}

/**
 * Registers the uptime server's HTTP routes on a Fastify instance. Exported
 * so the root/health/uptime behaviour can be verified in isolation.
 */
export function registerUptimeRoutes(
  app: FastifyInstance,
  dependencies: {
    messenger: MessengerGateway;
    databases: DatabaseManager;
  },
): void {
  // The root path is what browsers, uptime probes, and platform health
  // checks hit first. Without it every visit returned a 404 JSON body like
  // {"message":"Route GET:/ not found","error":"Not Found","statusCode":404}.
  // Serve a small status overview there instead.
  app.get("/", async () => ({
    ok: true,
    service: "panindigan-messenger-bot",
    endpoints: ["/health", "/uptime"],
    timestamp: Date.now(),
  }));
  app.get("/health", async () => ({ ok: true, timestamp: Date.now() }));
  app.get("/uptime", async () => ({
    ok: true,
    uptimeSeconds: Math.floor(process.uptime()),
    messenger: dependencies.messenger.health().state,
    databases: (await dependencies.databases.health()).map((entry) => ({
      name: entry.name,
      state: entry.state,
    })),
  }));
  // Any other unknown path still returns a real 404, but with a consistent
  // body instead of Fastify's bare "Route not found" message.
  app.setNotFoundHandler(async (_request, reply) => {
    await reply.code(404).send({
      error: "Not Found",
      message: "The requested endpoint does not exist. Available: /, /health, /uptime.",
      statusCode: 404,
    });
  });
}

export async function startOptionalServers(
  config: AppConfig,
  secrets: ResolvedSecrets,
  databases: DatabaseManager,
  services: Services,
  messenger: MessengerGateway,
  logger: AppLogger,
): Promise<OptionalServers> {
  const instances: FastifyInstance[] = [];
  const sockets: WebSocketServer[] = [];

  if (config.webDashboard.enabled) {
    const uptimePort = resolveUptimePort(config);
    const dashboardHost = config.webDashboard.host === "127.0.0.1" ? "0.0.0.0" : config.webDashboard.host;
    if (
      config.uptimeEndpoint.enabled &&
      dashboardHost === resolveUptimeHost(config) &&
      config.webDashboard.port === uptimePort
    ) {
      logger.warn(
        { host: dashboardHost, port: config.webDashboard.port },
        "Web dashboard skipped because it conflicts with the uptime endpoint port",
      );
    } else {
      const app = Fastify({ logger: false });
      const secret = secrets.dashboardSessionSecret!;
      const sign = (value: string) => hmacSha256(secret, value);
      app.post("/api/session", async (request, reply) => {
        const header = request.headers.authorization ?? "";
        const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
        if (!safeEqual(supplied, secret)) {
          await reply.code(401).send({ error: "unauthorized" });
          return;
        }
        const issued = Date.now().toString();
        const token = `${issued}.${sign(issued)}`;
        await reply.send({ token, expiresAt: Date.now() + config.webDashboard.sessionLifetimeMs });
      });
      app.addHook("onRequest", async (request, reply) => {
        if (request.url === "/api/session") return;
        const header = request.headers.authorization ?? "";
        const raw = header.startsWith("Bearer ") ? header.slice(7) : "";
        const dot = raw.lastIndexOf(".");
        const issuedAt = Number(raw.slice(0, dot));
        const expired = Date.now() - issuedAt > config.webDashboard.sessionLifetimeMs;
        if (
          dot < 1 ||
          !Number.isFinite(issuedAt) ||
          expired ||
          !safeEqual(raw.slice(dot + 1), sign(raw.slice(0, dot)))
        ) {
          await reply.code(401).send({ error: "unauthorized" });
        }
      });
      app.get("/api/status", async () => ({
        maintenance: await services.maintenance.currentStatus(),
        databases: await databases.health(),
        messenger: messenger.health(),
      }));
      app.get("/api/commands", async () => ({
        categories: Object.keys(config.modules),
        registry: "validated at startup",
      }));
      try {
        await app.listen({ host: dashboardHost, port: config.webDashboard.port });
        instances.push(app);
        logger.info({ host: dashboardHost, port: config.webDashboard.port }, "Local web dashboard started");
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        logger.error(
          { host: dashboardHost, port: config.webDashboard.port, error: detail },
          "Web dashboard failed to start; bot process will continue",
        );
        try {
          await app.close();
        } catch {
          // ignore close-after-failed-listen
        }
      }
    }
  }

  if (config.uptimeEndpoint.enabled) {
    const uptimePort = resolveUptimePort(config);
    const uptimeHost = resolveUptimeHost(config);
    const app = Fastify({ logger: false });
    registerUptimeRoutes(app, { messenger, databases });

    try {
      await app.listen({ host: uptimeHost, port: uptimePort });
      instances.push(app);
      logger.info(
        { host: uptimeHost, port: uptimePort, endpoints: ["/", "/health", "/uptime"] },
        "Uptime HTTP server started",
      );

      if (config.uptimeEndpoint.websocket.enabled) {
        const server = WebSocketServer as unknown as new (options: {
          noServer: boolean;
        }) => WebSocketServer;
        const wss = new server({ noServer: true });
        const httpServer = app.server as Server;
        httpServer.on("upgrade", (request, socket, head) => {
          const url = new URL(request.url ?? "/", "http://localhost");
          if (url.pathname !== config.uptimeEndpoint.websocket.path) {
            socket.destroy();
            return;
          }
          const supplied = url.searchParams.get("token") ?? "";
          if (!secrets.uptimeSocketToken || !safeEqual(supplied, secrets.uptimeSocketToken)) {
            socket.destroy();
            return;
          }
          wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
        });
        wss.on("connection", (socket) => {
          const timer = setInterval(() => {
            if (socket.readyState === socket.OPEN) {
              socket.send(
                JSON.stringify({
                  uptimeSeconds: Math.floor(process.uptime()),
                  timestamp: Date.now(),
                }),
              );
            }
          }, 5000);
          socket.on("close", () => clearInterval(timer));
        });
        sockets.push(wss);
        logger.info({ host: uptimeHost, port: uptimePort, path: config.uptimeEndpoint.websocket.path }, "Uptime websocket started");
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      logger.error(
        { host: uptimeHost, port: uptimePort, error: detail },
        "Uptime HTTP server failed to start; bot process will continue without the uptime endpoint",
      );
      try {
        await app.close();
      } catch {
        // ignore close-after-failed-listen
      }
    }
  }

  return {
    stop: async () => {
      for (const socket of sockets)
        await new Promise<void>((resolve) => socket.close(() => resolve()));
      await Promise.all(instances.map((instance) => instance.close()));
    },
  };
}

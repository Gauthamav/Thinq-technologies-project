import { randomUUID } from "node:crypto";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { rolesRoutes } from "./modules/roles/routes.js";
import { authRoutes } from "./modules/auth/routes.js";

export function createApp(config?: { sessionSecret: string; trustedOrigin: string }) {
  const app = express();
  app.disable("x-powered-by");

  app.use((_request, response, next) => {
    response.setHeader("X-Request-Id", randomUUID());
    next();
  });

  if (config) {
    app.use("/api/v1/auth", express.json({ limit: "16kb" }), authRoutes(config.sessionSecret, config.trustedOrigin));
    app.use("/api/v1", express.json({ limit: "16kb" }), rolesRoutes(config.sessionSecret, config.trustedOrigin));
  }

  app.get("/api/v1/health", (_request, response) => {
    response.json({ success: true });
  });

  app.use((_request, response) => {
    response.status(404).json({
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Endpoint not found.",
        requestId: response.getHeader("X-Request-Id"),
      },
    });
  });

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const tooLarge = error.type === "entity.too.large";
    const badJson = error.type === "entity.parse.failed";
    const status = tooLarge ? 413 : badJson ? 400 : 503;
    response.status(status).json({
      success: false,
      error: {
        code: tooLarge ? "REQUEST_TOO_LARGE" : badJson ? "VALIDATION_ERROR" : "AUTHORIZATION_UNAVAILABLE",
        message: tooLarge ? "Request body is too large." : badJson ? "Request body must be valid JSON." : "Unable to verify access.",
        requestId: response.getHeader("X-Request-Id"),
      },
    });
  };
  app.use(handleError);

  return app;
}

import { randomUUID } from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import type { ErrorRequestHandler } from "express";
import { adminRoutes } from "./modules/admin/routes.js";
import { demoRoutes } from "./modules/demo/routes.js";
import { rolesRoutes } from "./modules/roles/routes.js";
import { AccessDenied, authRoutes, respondError } from "./modules/auth/routes.js";

export function createApp(config?: { sessionSecret: string; trustedOrigin: string; trustLocalProxy?: boolean }) {
  const app = express();
  app.disable("x-powered-by");
  if (config?.trustLocalProxy) app.set("trust proxy", "loopback");

  app.use((_request, response, next) => {
    response.setHeader("X-Request-Id", randomUUID());
    next();
  });

  if (config) {
    app.use("/api/v1/auth", express.json({ limit: "16kb" }), authRoutes(config.sessionSecret, config.trustedOrigin));
    app.use("/api/v1", express.json({ limit: "16kb" }), rolesRoutes(config.sessionSecret, config.trustedOrigin), adminRoutes(config.sessionSecret, config.trustedOrigin), demoRoutes(config.sessionSecret, config.trustedOrigin));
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
    if (error instanceof AccessDenied) {
      respondError(response, error.status, error.code, error.message);
      return;
    }
    const tooLarge = error.type === "entity.too.large";
    const badJson = error.type === "entity.parse.failed";
    const unavailable = error instanceof mongoose.Error.MongooseServerSelectionError ||
      error instanceof mongoose.mongo.MongoNetworkError || error instanceof mongoose.mongo.MongoServerSelectionError ||
      error instanceof mongoose.mongo.MongoNotConnectedError ||
      (error instanceof mongoose.Error && /buffering timed out|connection is not open/.test(error.message));
    const status = tooLarge ? 413 : badJson ? 400 : unavailable ? 503 : 500;
    const code = tooLarge ? "REQUEST_TOO_LARGE" : badJson ? "VALIDATION_ERROR" : unavailable ? "DATABASE_UNAVAILABLE" : "INTERNAL_ERROR";
    const message = tooLarge ? "Request body is too large." : badJson ? "Request body must be valid JSON."
      : unavailable ? "The database is temporarily unavailable." : "Unable to complete the request.";
    response.status(status).json({
      success: false,
      error: {
        code, message, requestId: response.getHeader("X-Request-Id"),
        ...(badJson && { details: [{ field: "body", message }] }),
      },
    });
  };
  app.use(handleError);

  return app;
}

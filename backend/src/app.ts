import { randomUUID } from "node:crypto";
import express from "express";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  app.use((_request, response, next) => {
    response.setHeader("X-Request-Id", randomUUID());
    next();
  });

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

  return app;
}

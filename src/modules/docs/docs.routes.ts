import { Router } from "express";
import { openApiSpec } from "./openapi";

// Swagger UI dimuat dari CDN dengan versi dipin dan SRI agar binary tidak membengkak.
// Konsekuensi: halaman /docs butuh akses internet dari browser.
const SWAGGER_VERSION = "5.36.0";
const CSS_SRI = "sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc";
const JS_SRI = "sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+";
const CDN = `https://unpkg.com/swagger-ui-dist@${SWAGGER_VERSION}`;

const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <title>Kulakan API - Docs</title>
  <link rel="stylesheet" href="${CDN}/swagger-ui.css" integrity="${CSS_SRI}" crossorigin="anonymous">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="${CDN}/swagger-ui-bundle.js" integrity="${JS_SRI}" crossorigin="anonymous"></script>
  <script src="/docs/init.js"></script>
</body>
</html>`;

const initJs = `window.ui = SwaggerUIBundle({
  url: "/docs/openapi.json",
  dom_id: "#swagger-ui",
  deepLinking: true,
  persistAuthorization: false
});`;

export function docsRoutes(): Router {
  const r = Router();
  r.use((_req, res, next) => {
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        `script-src 'self' ${CDN}/`,
        `style-src ${CDN}/ 'unsafe-inline'`,
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
    next();
  });
  r.get("/", (_req, res) => void res.type("html").send(html));
  r.get("/init.js", (_req, res) => void res.type("application/javascript").send(initJs));
  r.get("/openapi.json", (_req, res) => void res.json(openApiSpec));
  return r;
}

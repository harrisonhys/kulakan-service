const requestId = { type: "string", format: "uuid" } as const;

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
});

// Hanya endpoint yang sudah diimplementasikan. Tambahkan path baru bersama modulnya.
export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Kulakan API",
    version: "0.1.0",
    description:
      "Backend bisnis Kulakan. Autentikasi memakai access token dari service Google Auth terpisah (Bearer). Semua endpoint /api/v1 mengembalikan Cache-Control: no-store.",
  },
  servers: [{ url: "/" }],
  tags: [{ name: "Health" }],
  paths: {
    "/health/live": {
      get: {
        tags: ["Health"],
        summary: "Proses hidup",
        responses: {
          "200": {
            description: "OK",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    data: { type: "object", properties: { status: { type: "string", example: "ok" } } },
                    request_id: requestId,
                  },
                },
              },
            },
          },
        },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        summary: "Database siap dan status service auth",
        description: "503 bila database tidak siap. Status auth di-cache 10 detik dan tidak memengaruhi kode HTTP.",
        responses: {
          "200": {
            description: "Siap",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    data: {
                      type: "object",
                      properties: {
                        status: { type: "string", example: "ok" },
                        database: { type: "boolean" },
                        auth: { type: "boolean" },
                      },
                    },
                    request_id: requestId,
                  },
                },
              },
            },
          },
          "503": errorResponse("Database belum siap"),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "Access token dari service auth." },
    },
    schemas: {
      Error: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: { type: "string", example: "UNAUTHENTICATED" },
              message: { type: "string" },
              details: { type: "array", items: { type: "object" } },
            },
          },
          request_id: requestId,
        },
      },
    },
  },
} as const;

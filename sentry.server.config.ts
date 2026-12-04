// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

Sentry.init({
  enabled: process.env.NODE_ENV === "production",
  dsn: "https://33f8c779fb7aab75f88af4fce4f118a2@o4510755859922944.ingest.de.sentry.io/4510755861495888",

  sendDefaultPii: false,
});

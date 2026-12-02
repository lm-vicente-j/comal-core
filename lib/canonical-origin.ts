// Shared with the Node HTTP entry point, before Next.js routing runs.
export {
  absoluteUrl,
  canonicalOrigin,
  canonicalRequestHeaders,
  requestOriginStatus,
  trustHost,
  validateRequestHost,
  validateRequestOrigin,
} from "./canonical-origin.mjs";

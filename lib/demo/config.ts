/** Server-only opt in. Demo credentials and embedding must never be enabled implicitly. */
export function demoEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.COMAL_DEMO === "true";
}

export function amplifyDatabaseEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return demoEnabled(env) && Boolean(env.AMPLIFY_BACKEND_BRANCH_ARN || env.AMPLIFY_BACKEND_URL);
}

// These accounts contain fictitious data and are deliberately public in demo mode.
export const DEMO_ACCOUNTS = {
  owner: { name: "Propietaria Demo", email: "admin@demo.com", password: "demopass123456" },
  staff: { name: "Mesero Demo", username: "mesero", pin: "123456" },
  supervisor: { name: "Supervisora Demo", username: "supervisor", pin: "654321" },
} as const;

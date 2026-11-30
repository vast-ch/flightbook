// Shared between stack/seed.mjs (which creates this data) and the specs
// (which assert against it).
// Not 8282, so a local dev API can keep running. The app gets this URL at
// serve time (serve.mjs fills the build's REPLACE_API_URL placeholder).
export const API_PORT = Number(process.env.E2E_API_PORT ?? 8283);
export const API_URL = `http://localhost:${API_PORT}`;
export const KEYCLOAK_URL = `http://localhost:${Number(process.env.E2E_KEYCLOAK_PORT ?? 8284)}`;
export const PG_CONTAINER = 'fb-e2e-instructor-pg';

export const SEED = {
  // The token holder: admin team member of the school.
  instructor: { email: 'instructor@local.test', firstname: 'Ivo', lastname: 'Instructor' },
  school: { name: 'Test Flight School' },
  // Tandem module is on so the tandem-pilots screen is reachable.
  tandemPilot: { email: 'tandem@local.test', firstname: 'Tina', lastname: 'Tandem' },
  // Has a Flightbook account (and a password, in the fake Keycloak) but no role
  // at the school yet: the enrollment use cases invite it as student and as
  // tandem pilot. Not payment-exempted, so the payment step is shown.
  existingPilot: { email: 'existing.pilot@local.test', firstname: 'Erika', lastname: 'Existing', password: 'Secret-123' },
  // 17 students, as in the reported case (17 registered, max 12, 5 waiting).
  students: Array.from({ length: 17 }, (_, i) => ({
    email: `student${String(i + 1).padStart(2, '0')}@local.test`,
    firstname: `Student${String(i + 1).padStart(2, '0')}`,
    lastname: 'Pilot',
  })),
};

// Shared between stack/seed.mjs (which creates this data) and the specs
// (which assert against it).
// Not 8282, so a local dev API can keep running. The app gets this URL at
// serve time (serve.mjs fills the build's REPLACE_API_URL placeholder).
export const API_PORT = Number(process.env.E2E_API_PORT ?? 8283);
export const API_URL = `http://localhost:${API_PORT}`;
export const KEYCLOAK_URL = `http://localhost:${Number(process.env.E2E_KEYCLOAK_PORT ?? 8284)}`;
export const PG_CONTAINER = 'fb-e2e-instructor-pg';
// The API's JWT_SECRET (stack/api.env): legacy tokens signed with it are
// accepted. seed.mjs mints the instructor's, the specs a student's.
export const JWT_SECRET = 'local-e2e-secret';

export const SEED = {
  // The token holder: admin team member of the school.
  instructor: { email: 'instructor@local.test', firstname: 'Ivo', lastname: 'Instructor' },
  // A second team member (not admin): the appointment use case filters by instructor.
  coInstructor: { email: 'co.instructor@local.test', firstname: 'Corinne', lastname: 'Coach' },
  school: { name: 'Test Flight School' },
  // Owned by the co-instructor, who is also a team member of the first school:
  // the configuration use case switches between the two as the co-instructor,
  // so the instructor (every other spec) keeps a single school. No tandem
  // module, no flight validation, its own appointment type and student.
  secondSchool: {
    name: 'Second Flight School',
    appointmentType: 'Windenschlepp',
    student: { email: 'second.student@local.test', firstname: 'Sandra', lastname: 'Second' },
  },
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
  // Flights of the first three students (index into `students`), logged with
  // their own glider between their own places. The school validates flights:
  // `validated` ones count in the statistics, the others are "to check".
  // Student01: three to check. Student02: one validated, one to check.
  // Student03: one to check. The student use case works on these.
  glider: { brand: 'Advance', name: 'Alpha 7' },
  places: { start: 'Niederbauen', landing: 'Emmetten' },
  flights: [
    { student: 0, date: '2026-09-05', time: '00:08:00', km: 2, description: 'Erster Höhenflug, ruhige Bedingungen.' },
    { student: 0, date: '2026-09-12', time: '00:11:00', km: 3, description: 'Kreise links und rechts geübt.' },
    { student: 0, date: '2026-09-19', time: '00:14:00', km: 4, description: 'Landevolte mit Seitenwind.' },
    { student: 1, date: '2026-08-29', time: '00:09:00', km: 2, description: 'Ohren anlegen geübt.', validated: true },
    { student: 1, date: '2026-09-06', time: '00:12:00', km: 3, description: 'Thermik am Hang.' },
    { student: 2, date: '2026-09-13', time: '00:10:00', km: 2, description: 'Erster Flug der Saison.' },
  ],
};

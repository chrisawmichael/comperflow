/**
 * Dev proxy shared by the public app (:4200) and the backoffice (:4300).
 * The apps call relative /api/... URLs; this routes each path to the service that owns it.
 * The first matching entry wins, so the specific paths come before the /api fallback.
 * Override the targets with READ_API_URL, INGEST_API_URL and CAPTURE_API_URL.
 */
const read = process.env.READ_API_URL || 'http://127.0.0.1:3300';
const ingest = process.env.INGEST_API_URL || 'http://127.0.0.1:3200';
const capture = process.env.CAPTURE_API_URL || 'http://127.0.0.1:3100';

const to = (target) => ({ target, secure: false, changeOrigin: false });

module.exports = {
  '/api/review/read-terms': to(capture),
  '/api/review/capture-retry': to(capture),
  '/api/review/capture-clear': to(capture),
  '/api/review/captures': to(read),
  '/api/review/capture-page': to(read),
  '/api/review/competition-captures': to(read),
  // The plural list is matched before the singular resolve route, so it must stay above it.
  '/api/review/reports': to(read),
  '/api/review/report': to(ingest),
  '/api/review/action': to(ingest),
  '/api/review/delete': to(ingest),
  '/api/tracking': to(ingest),
  '/api/comments': to(ingest),
  '/api/reports': to(ingest),
  '/api/me/delete': to(ingest),
  '/api/extension': to(capture),
  '/api/competitions/summary': to(read),
  '/api': to(read),
};

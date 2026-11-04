import { runPhotoJob } from '../lib/photo-jobs.js';

// Supported filename convention ensures background mode with the installed Netlify tooling.
export default async function handler(request:Request) { await runPhotoJob(request); }

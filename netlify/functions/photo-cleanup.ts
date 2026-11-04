import { photoDb } from '../lib/photo-jobs.js';

export default async function handler() {
  const {error}=await photoDb().rpc('ms_photo_cleanup');
  if(error) throw new Error('Expired photo cleanup failed');
}
export const config={schedule:'0 * * * *'};

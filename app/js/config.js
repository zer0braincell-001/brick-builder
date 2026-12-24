// Where model files from the OMR are read from: api/omr.js next to the app, as on Vercel. GitHub Pages cannot run it, so the
// copy there asks the one on Vercel (which allows that address, see PAGES in api/omr.js). If it fails, files are added by hand.
export const OMR_RELAY = location.hostname.endsWith('.github.io') ? 'https://brick-builder-taupe.vercel.app/api/omr/file' : 'api/omr/file';

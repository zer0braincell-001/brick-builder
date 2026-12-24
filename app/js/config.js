// Where model files from the OMR are read from: api/omr.js next to the app, as on Vercel. GitHub Pages cannot run it, so there
// it is empty (sets are downloaded first, then added by hand) unless you fill in the address of a copy that can.
export const OMR_RELAY = location.hostname.endsWith('.github.io') ? '' : 'api/omr/file';

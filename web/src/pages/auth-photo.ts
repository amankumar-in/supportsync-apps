// The photograph of the sign-in pages, in two sizes, so that a phone does not fetch the large one. Source: site/src/img/SOURCES.md.
import small from '../assets/signin/partner-meeting-760.webp';
import large from '../assets/signin/partner-meeting-1300.webp';

export const AUTH_PHOTO = { src: large, srcSet: `${small} 760w, ${large} 1300w`, sizes: '(max-width: 900px) 100vw, 58vw' };

const SIGN_IN = /^\/(sign-in|forgot-password|reset-password|invite\/|choose|my\/(sign-in|forgot-password|new-password|cant-sign-in|start))/;
/** Asks for the photograph as soon as the app starts on a sign-in page, before the page itself has arrived. An agency with a picture of its own does not need ours. */
export function fetchAuthPhotoEarly() {
  if (!SIGN_IN.test(location.pathname) || new URLSearchParams(location.search).has('agency') || localStorage.getItem('supportsync.signInAgency')) return;
  const link = document.createElement('link');
  Object.assign(link, { rel: 'preload', as: 'image', imageSrcset: AUTH_PHOTO.srcSet, imageSizes: AUTH_PHOTO.sizes, fetchPriority: 'high' });
  document.head.append(link);
}

/* Where the Yandex Games archive runs. The game there is uploaded to them, so
   its pages come from their servers while the match server and the API stay
   here: their origin has to be let in to both. Only their hosts — anything
   else is treated exactly as before. */
const YANDEX_HOSTS = [
  /(^|\.)games\.s3\.yandex\.net$/,
  /(^|\.)yandex\.(ru|com|net|by|kz|uz|com\.tr|com\.am|com\.ge|az|co\.il)$/,
  /(^|\.)playhop\.com$/,
];

// for trying the archive on a laptop: one exact origin, set by hand, never in production
const DEV_ORIGIN = process.env.YANDEX_DEV_ORIGIN || '';

export function isYandexOrigin(origin) {
  if (!origin) return false;
  if (DEV_ORIGIN && origin === DEV_ORIGIN) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' && YANDEX_HOSTS.some(re => re.test(u.hostname));
  } catch { return false; }
}

const {
  searchTracks,
  resolveStream,
  getAlbumDetails,
  getArtistDetails,
  resolveIsrcOnTidal
} = require('./src/tidalCore');

const MANIFEST = {
  id: 'com.geolier2.tidal',
  name: 'Geolier Tidal (Hi-Res & Atmos)',
  version: '3.2.5',
  description: 'Tidal Hi-Res Lossless (up to 24-bit/192kHz) and Dolby Atmos spatial audio streaming ported from 8SPINE Geolier module with Apple Music metadata enrichment.',
  icon: 'https://raw.githubusercontent.com/KissAnotherDay/Geolier2-8spine/main/icon.png',
  resources: ['search', 'stream', 'isrc', 'album', 'artist'],
  types: ['track', 'album', 'artist'],
  contentType: 'music',
  settings: [
    {
      id: 'quality',
      name: 'Audio Quality',
      type: 'select',
      options: [
        { label: 'Hi-Res Lossless (24-bit/192kHz FLAC)', value: 'FLAC_HIRES' },
        { label: 'Lossless FLAC (16-bit/44.1kHz)', value: 'FLAC' },
        { label: 'Dolby Atmos (Spatial Audio)', value: 'EAC3_JOC' },
        { label: 'High Quality (AAC 320kbps)', value: 'AACLC' },
        { label: 'Low Quality (AAC 96kbps)', value: 'HEAACV1' }
      ],
      default: 'FLAC_HIRES'
    },
    {
      id: 'preferAtmos',
      name: 'Prefer Dolby Atmos',
      type: 'boolean',
      default: false
    }
  ]
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range, User-Agent',
  'Content-Type': 'application/json'
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const searchParams = url.searchParams;

    try {
      // 1. Manifest
      if (pathname === '/manifest.json') {
        return jsonResponse(MANIFEST, 200, { 'Cache-Control': 'public, max-age=3600' });
      }

      // 2. Search
      if (pathname === '/search') {
        const query = searchParams.get('q') || searchParams.get('query') || '';
        if (!query.trim()) {
          return jsonResponse({ tracks: [], albums: [], artists: [], playlists: [] });
        }

        const quality = searchParams.get('quality') || searchParams.get('tidalQuality') || 'FLAC_HIRES';
        const preferAtmos = searchParams.get('preferAtmos') === 'true' || quality === 'EAC3_JOC';
        const limit = Math.min(parseInt(searchParams.get('limit'), 10) || 20, 50);

        const results = await searchTracks(query.trim(), { quality, preferAtmos, limit });
        return jsonResponse({
          tracks: results.tracks || [],
          albums: results.albums || [],
          artists: results.artists || [],
          playlists: []
        }, 200, { 'Cache-Control': 'public, max-age=300' });
      }

      // 3. Stream
      if (pathname.startsWith('/stream/')) {
        const trackId = decodeURIComponent(pathname.replace('/stream/', ''));
        if (!trackId) {
          return jsonResponse({ error: 'Missing track id' }, 400);
        }

        const quality = searchParams.get('quality') || searchParams.get('tidalQuality') || 'FLAC_HIRES';
        const preferAtmos = searchParams.get('preferAtmos') === 'true' || quality === 'EAC3_JOC';
        const fallbackQuality = searchParams.get('fallbackQuality') || searchParams.get('tidalFallbackQuality') || 'FLAC_HIRES';

        const stream = await resolveStream(trackId, { quality, preferAtmos, fallbackQuality });
        return jsonResponse(stream, 200, { 'Cache-Control': 'public, max-age=1800' });
      }

      // 4. Album
      if (pathname.startsWith('/album/')) {
        const albumId = decodeURIComponent(pathname.replace('/album/', ''));
        const album = await getAlbumDetails(albumId);
        if (!album) return jsonResponse({ error: 'Album not found' }, 404);
        return jsonResponse(album, 200, { 'Cache-Control': 'public, max-age=86400' });
      }

      // 5. Artist
      if (pathname.startsWith('/artist/')) {
        const artistId = decodeURIComponent(pathname.replace('/artist/', ''));
        const artist = await getArtistDetails(artistId);
        if (!artist) return jsonResponse({ error: 'Artist not found' }, 404);
        return jsonResponse(artist, 200, { 'Cache-Control': 'public, max-age=86400' });
      }

      // 6. ISRC Lookup
      if (pathname === '/resolve-isrc') {
        const isrc = searchParams.get('isrc');
        if (!isrc) return jsonResponse({ error: 'Missing isrc' }, 400);

        const items = await resolveIsrcOnTidal(isrc);
        if (items && items.length > 0) {
          const matchId = String(items[0].id);
          return jsonResponse({ trackId: matchId, id: matchId }, 200, { 'Cache-Control': 'public, max-age=86400' });
        }
        return jsonResponse({ trackId: null, error: 'ISRC not found' }, 404);
      }

      // 7. General Resolve
      if (pathname === '/resolve') {
        const isrc = searchParams.get('isrc');
        const title = searchParams.get('title');
        const artist = searchParams.get('artist');

        if (isrc) {
          const items = await resolveIsrcOnTidal(isrc, title, artist);
          if (items && items.length > 0) {
            const matchId = String(items[0].id);
            return jsonResponse({ trackId: matchId, id: matchId });
          }
        }

        if (title) {
          const query = `${title} ${artist || ''}`.trim();
          const results = await searchTracks(query, { limit: 5 });
          if (results.tracks && results.tracks.length > 0) {
            return jsonResponse({
              trackId: results.tracks[0].id,
              id: results.tracks[0].id,
              title: results.tracks[0].title,
              artist: results.tracks[0].artist
            });
          }
        }

        return jsonResponse({ trackId: null, error: 'Track not found' }, 404);
      }

      // Root info
      if (pathname === '/' || pathname === '/health') {
        return jsonResponse({
          status: 'online',
          name: MANIFEST.name,
          version: MANIFEST.version,
          manifest: '/manifest.json'
        });
      }

      return jsonResponse({ error: 'Not found' }, 404);
    } catch (err) {
      return jsonResponse({ error: err.message }, 500);
    }
  }
};

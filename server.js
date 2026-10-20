const express = require('express');
const cors = require('cors');
const {
  searchTracks,
  resolveStream,
  getAlbumDetails,
  getArtistDetails,
  resolveIsrcOnTidal,
  findExactTidalMatch
} = require('./src/tidalCore');

const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// Enable CORS for all incoming requests (required for Eclipse Music)
app.use(cors({
  origin: '*',
  methods: ['GET', 'HEAD', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Range', 'User-Agent']
}));

// Request logger
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl} - ${res.statusCode} (${duration}ms)`);
  });
  next();
});

// ---------------------------------------------------------------------------
// 1. Addon Manifest
// ---------------------------------------------------------------------------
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

app.get('/manifest.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(MANIFEST);
});

// ---------------------------------------------------------------------------
// 2. Search Endpoints
// ---------------------------------------------------------------------------
app.get('/search', async (req, res) => {
  const query = req.query.q || req.query.query || '';
  if (!query.trim()) {
    return res.json({ tracks: [], albums: [], artists: [], playlists: [] });
  }

  const quality = req.query.quality || req.query.tidalQuality || 'FLAC_HIRES';
  const preferAtmos = req.query.preferAtmos === 'true' || req.query.preferAtmos === true || quality === 'EAC3_JOC';
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);

  try {
    const results = await searchTracks(query.trim(), {
      quality,
      preferAtmos,
      limit
    });

    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({
      tracks: results.tracks || [],
      albums: results.albums || [],
      artists: results.artists || [],
      playlists: []
    });
  } catch (err) {
    console.error(`[Search Error] "${query}":`, err.message);
    return res.status(500).json({
      error: 'Search failed',
      message: err.message,
      tracks: [],
      albums: [],
      artists: []
    });
  }
});

// ---------------------------------------------------------------------------
// 3. Stream Resolution
// ---------------------------------------------------------------------------
app.get('/stream/:id', async (req, res) => {
  const trackId = req.params.id;
  if (!trackId) {
    return res.status(400).json({ error: 'Missing track id parameter' });
  }

  const quality = req.query.quality || req.query.tidalQuality || 'FLAC_HIRES';
  const preferAtmos = req.query.preferAtmos === 'true' || req.query.preferAtmos === true || quality === 'EAC3_JOC';
  const fallbackQuality = req.query.fallbackQuality || req.query.tidalFallbackQuality || 'FLAC_HIRES';

  try {
    const stream = await resolveStream(trackId, {
      quality,
      preferAtmos,
      fallbackQuality
    });

    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.json({
      url: stream.url,
      format: stream.format,
      quality: stream.quality,
      codec: stream.codec,
      container: stream.container,
      manifest: stream.manifest,
      sampleRate: stream.sampleRate,
      bitDepth: stream.bitDepth,
      encrypted: false,
      expiresAt: stream.expiresAt
    });
  } catch (err) {
    console.error(`[Stream Error] trackId=${trackId}:`, err.message);
    return res.status(404).json({
      error: 'Stream resolution failed',
      message: err.message
    });
  }
});

// ---------------------------------------------------------------------------
// 4. Album Details
// ---------------------------------------------------------------------------
app.get('/album/:id', async (req, res) => {
  const albumId = req.params.id;
  if (!albumId) {
    return res.status(400).json({ error: 'Missing album id parameter' });
  }

  try {
    const album = await getAlbumDetails(albumId);
    if (!album) {
      return res.status(404).json({ error: 'Album not found' });
    }

    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json(album);
  } catch (err) {
    console.error(`[Album Error] albumId=${albumId}:`, err.message);
    return res.status(500).json({ error: 'Failed to retrieve album details', message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 5. Artist Details
// ---------------------------------------------------------------------------
app.get('/artist/:id', async (req, res) => {
  const artistId = req.params.id;
  if (!artistId) {
    return res.status(400).json({ error: 'Missing artist id parameter' });
  }

  try {
    const artist = await getArtistDetails(artistId);
    if (!artist) {
      return res.status(404).json({ error: 'Artist not found' });
    }

    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.json(artist);
  } catch (err) {
    console.error(`[Artist Error] artistId=${artistId}:`, err.message);
    return res.status(500).json({ error: 'Failed to retrieve artist details', message: err.message });
  }
});

// ---------------------------------------------------------------------------
// 6. Playlist Details (Placeholder)
// ---------------------------------------------------------------------------
app.get('/playlist/:id', (req, res) => {
  return res.status(404).json({ error: 'Playlists not supported by this addon' });
});

// ---------------------------------------------------------------------------
// 7. ISRC Lookup (Required for seamless Apple Music / Eclipse Home matching)
// ---------------------------------------------------------------------------
app.get('/resolve-isrc', async (req, res) => {
  const isrc = req.query.isrc;
  if (!isrc) {
    return res.status(400).json({ error: 'Missing isrc query parameter' });
  }

  try {
    const items = await resolveIsrcOnTidal(isrc);
    if (items && items.length > 0) {
      const matchId = String(items[0].id);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.json({
        trackId: matchId,
        id: matchId
      });
    }

    return res.status(404).json({
      trackId: null,
      error: 'Track with specified ISRC not found in catalog'
    });
  } catch (err) {
    console.error(`[ISRC Error] isrc=${isrc}:`, err.message);
    return res.status(500).json({
      trackId: null,
      error: 'ISRC resolution error',
      message: err.message
    });
  }
});

// ---------------------------------------------------------------------------
// 8. General Resolve (Exact title / artist / isrc match)
// ---------------------------------------------------------------------------
app.get('/resolve', async (req, res) => {
  const { isrc, title, artist, album } = req.query;

  // Try ISRC first if provided
  if (isrc) {
    try {
      const items = await resolveIsrcOnTidal(isrc, title, artist);
      if (items && items.length > 0) {
        const matchId = String(items[0].id);
        return res.json({
          trackId: matchId,
          id: matchId
        });
      }
    } catch (_) {}
  }

  // Try text search match
  if (title) {
    try {
      const searchQuery = `${title} ${artist || ''}`.trim();
      const searchRes = await searchTracks(searchQuery, { limit: 10 });
      if (searchRes.tracks && searchRes.tracks.length > 0) {
        const topMatch = searchRes.tracks[0];
        return res.json({
          trackId: topMatch.id,
          id: topMatch.id,
          title: topMatch.title,
          artist: topMatch.artist
        });
      }
    } catch (_) {}
  }

  return res.status(404).json({
    trackId: null,
    error: 'Could not resolve track'
  });
});

// ---------------------------------------------------------------------------
// 9. Root / Health Check
// ---------------------------------------------------------------------------
app.get('/', (req, res) => {
  if (req.accepts('html') && !req.accepts('json')) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  res.json({
    status: 'online',
    name: MANIFEST.name,
    version: MANIFEST.version,
    description: MANIFEST.description,
    manifest: '/manifest.json',
    endpoints: {
      manifest: 'GET /manifest.json',
      search: 'GET /search?q={query}',
      stream: 'GET /stream/{id}',
      album: 'GET /album/{id}',
      artist: 'GET /artist/{id}',
      resolveIsrc: 'GET /resolve-isrc?isrc={isrc}',
      resolve: 'GET /resolve?isrc={isrc}&title={title}&artist={artist}'
    },
    uptime: process.uptime()
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// Start listening
if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log(`=======================================================`);
    console.log(` Geolier Tidal Addon for Eclipse Music`);
    console.log(` Version: ${MANIFEST.version}`);
    console.log(` Listening on: http://${HOST}:${PORT}`);
    console.log(` Manifest URL: http://${HOST}:${PORT}/manifest.json`);
    console.log(`=======================================================`);
  });
}

module.exports = app;

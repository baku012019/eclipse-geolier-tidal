/**
 * Geolier Tidal Core Service
 * Ported from 8SPINE Geolier_tidal.8spine (v3.2.5) by Geolier2 / Esposito
 * Provides Hi-Res Lossless, Dolby Atmos, and Apple Music metadata enrichment
 */

const TIDAL_API_NODES = [
  "https://hifi-api.naplespoiler.workers.dev",
  "https://hifi-api.nikushgang.workers.dev",
  "https://hifi-api.francescone.workers.dev"
];

const TIDAL_SEARCH_NODES = [
  "https://search-api.naplespoiler.workers.dev",
  "https://search-api.nikushgang.workers.dev",
  "https://search-api.francescone.workers.dev"
];

const MONOCHROME_BASE = "https://tracks.monochrome.st";
const APPLE_API_PRIMARY = "https://stop-using-my-instance.anothermoumen4.workers.dev/global/search";
const ITUNES_API = "https://itunes.apple.com/search";

const LOG_PREFIX = "[Eclipse/GeolierTidal]";
const PROXY_USER_AGENT = "8SPINE";

const memoryCache = new Map();
const trackDetailCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getTidalApiNode(index = 0) {
  return TIDAL_API_NODES[index % TIDAL_API_NODES.length];
}

function getTidalSearchNode(index = 0) {
  return TIDAL_SEARCH_NODES[index % TIDAL_SEARCH_NODES.length];
}

// ---------------------------------------------------------------------------
// Network Helpers with Node Failover & Backoff
// ---------------------------------------------------------------------------
async function fetchWithTimeout(url, opts = {}) {
  const timeout = opts.timeout || 12000;
  const headers = {
    "User-Agent": opts.userAgent || PROXY_USER_AGENT,
    Accept: "application/json",
    ...(opts.headers || {})
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchJsonWithFailover(nodeList, path, opts = {}) {
  let lastError = null;

  for (let i = 0; i < nodeList.length; i++) {
    const base = nodeList[i];
    const url = `${base}${path}`;

    try {
      const res = await fetchWithTimeout(url, opts);
      if (!res.ok) {
        // If rate limited or internal error on node, continue to next
        if (res.status === 429 || res.status === 500 || res.status === 403) {
          console.warn(`${LOG_PREFIX} Node ${base} returned HTTP ${res.status}, trying next node...`);
          continue;
        }
        return null;
      }
      const data = await res.json();
      return data;
    } catch (e) {
      lastError = e;
      console.warn(`${LOG_PREFIX} Request to ${url} failed: ${e.message}, trying next node...`);
    }
  }

  if (lastError) {
    console.error(`${LOG_PREFIX} All nodes failed for path ${path}: ${lastError.message}`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Text & Metadata Matching Logic
// ---------------------------------------------------------------------------
const STOPWORDS = { with: 1, feat: 1, featuring: 1, ft: 1, and: 1, the: 1, a: 1, an: 1 };

function normalizeText(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const TITLE_SPLIT_PATTERNS = [
  /\(/,
  /\[/,
  /\bfeat\.?\b/i,
  /\bft\.?\b/i,
  /\bfeaturing\b/i,
  /\bwith\b/i,
  /\s\+\s/,
  /\s×\s/
];

function splitTitle(title) {
  const s = String(title || "");
  let minIdx = -1;
  for (let i = 0; i < TITLE_SPLIT_PATTERNS.length; i++) {
    const m = s.match(TITLE_SPLIT_PATTERNS[i]);
    if (m && m.index !== undefined && (minIdx === -1 || m.index < minIdx)) {
      minIdx = m.index;
    }
  }
  if (minIdx === -1) return { core: s, extra: "" };
  return { core: s.slice(0, minIdx), extra: s.slice(minIdx) };
}

function coreTitle(title) {
  return normalizeText(splitTitle(title).core);
}

function extraTokensFromTitle(title) {
  const extra = splitTitle(title).extra;
  return normalizeText(extra).split(" ").filter(Boolean);
}

function artistTokenSet(artist, title) {
  const tokens = normalizeText(artist).split(" ").concat(extraTokensFromTitle(title));
  const set = {};
  tokens.forEach((t) => {
    if (t && !STOPWORDS[t]) set[t] = true;
  });
  return set;
}

function hasArtistOverlap(setA, setB) {
  const keys = Object.keys(setA);
  if (keys.length === 0) return true;
  let matches = 0;
  keys.forEach((k) => {
    if (setB[k]) matches++;
  });
  return matches > 0 && matches / keys.length >= 0.8;
}

function tidalItemTitle(it) {
  return it?.title || it?.name || it?.trackName || "";
}

function tidalItemArtist(it) {
  if (it?.artists?.length > 0) return it.artists.map((a) => a.name).join(", ");
  return it?.artist?.name || it?.artistName || "";
}

function tidalArtworkUrl(coverId, size = "640x640") {
  if (!coverId) return null;
  const path = String(coverId).replace(/-/g, "/");
  return `https://resources.tidal.com/images/${path}/${size}.jpg`;
}

function findExactTidalMatch(items, title, artist) {
  const cTitle = coreTitle(title);
  if (!cTitle) return null;
  const appleArtistSet = artistTokenSet(artist, title);

  const origTitleLower = String(title || "").toLowerCase();
  const origArtistLower = String(artist || "").toLowerCase();

  const reqRemix = origTitleLower.includes("remix");
  const reqLive = origTitleLower.includes("live");
  const reqAcoustic = origTitleLower.includes("acoustic");
  const reqInst = origTitleLower.includes("instrumental");
  const reqSpedUp = origTitleLower.includes("sped up");

  const origHasFeat = /feat\.?|ft\.?|featuring|\bwith\b/i.test(origTitleLower);
  const origIsMultiArtist =
    origArtistLower.includes(",") ||
    origArtistLower.includes("&") ||
    origArtistLower.includes(" e ") ||
    origArtistLower.includes(" x ");

  const bannedWords = ["karaoke", "tribute", "cover"];
  let bestMatch = null;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const fullItemTitleLower = String(tidalItemTitle(it)).toLowerCase();
    const tidalArtistLower = String(tidalItemArtist(it)).toLowerCase();

    let isBanned = false;
    for (let b = 0; b < bannedWords.length; b++) {
      if (
        (fullItemTitleLower.includes(bannedWords[b]) && !origTitleLower.includes(bannedWords[b])) ||
        (tidalArtistLower.includes(bannedWords[b]) && !origArtistLower.includes(bannedWords[b]))
      ) {
        isBanned = true;
        break;
      }
    }
    if (isBanned) continue;

    if (!reqRemix && fullItemTitleLower.includes("remix")) continue;
    if (!reqLive && fullItemTitleLower.includes("live")) continue;
    if (!reqAcoustic && fullItemTitleLower.includes("acoustic")) continue;
    if (!reqInst && fullItemTitleLower.includes("instrumental")) continue;
    if (!reqSpedUp && fullItemTitleLower.includes("sped up")) continue;

    const tidalHasFeat = /feat\.?|ft\.?|featuring|\bwith\b/i.test(fullItemTitleLower);
    const tidalIsMultiArtist = it.artists && it.artists.length > 1;

    if (!origHasFeat && !origIsMultiArtist) {
      if (tidalHasFeat) continue;
      if (tidalIsMultiArtist) {
        let hasFeatured = false;
        for (let j = 1; j < it.artists.length; j++) {
          if (it.artists[j].type === "FEATURED") {
            hasFeatured = true;
            break;
          }
        }
        if (hasFeatured) continue;
      }
    }

    const itTitle = coreTitle(fullItemTitleLower);
    if (itTitle !== cTitle) continue;

    const itArtistSet = artistTokenSet(tidalItemArtist(it), tidalItemTitle(it));
    if (hasArtistOverlap(appleArtistSet, itArtistSet)) {
      if (origTitleLower === fullItemTitleLower) return it;
      if (!bestMatch) bestMatch = it;
    }
  }

  return bestMatch;
}

// ---------------------------------------------------------------------------
// Tidal Audio Info & Hi-Res Selection
// ---------------------------------------------------------------------------
async function fetchTrackDetail(id) {
  const cacheKey = String(id);
  if (trackDetailCache.has(cacheKey)) return trackDetailCache.get(cacheKey);

  const res = await fetchJsonWithFailover(
    TIDAL_SEARCH_NODES,
    `/audioinfo/?id=${encodeURIComponent(id)}&quality=HI_RES_LOSSLESS`,
    { timeout: 8000 }
  );

  const detail = res?.data || res;
  if (detail && !detail.error) {
    trackDetailCache.set(cacheKey, detail);
  }
  return detail;
}

function isHiRes(item) {
  if (!item) return false;
  if (item.audioQuality === "HI_RES_LOSSLESS" || item.audioQuality === "HI_RES") return true;
  const tags = item.mediaMetadata?.tags || item.media_metadata?.tags || [];
  return tags.includes("HIRES_LOSSLESS") || tags.includes("HI_RES_LOSSLESS");
}

async function pickBestHiResTidalItem(items) {
  if (!items || items.length === 0) return { item: null, audioInfo: null };

  const sortedItems = items.slice().sort((a, b) => {
    const aHiRes = isHiRes(a);
    const bHiRes = isHiRes(b);
    if (aHiRes && !bHiRes) return -1;
    if (bHiRes && !aHiRes) return 1;
    return 0;
  });

  const itemsToCheck = sortedItems.slice(0, 3);
  const details = [];
  for (let i = 0; i < itemsToCheck.length; i++) {
    const detail = await fetchTrackDetail(itemsToCheck[i].id);
    details.push(detail);
  }

  let bestItem = null;
  let bestAudioInfo = null;
  let maxScore = -1;

  for (let i = 0; i < itemsToCheck.length; i++) {
    const info = details[i];
    const bd = info?.bitDepth || itemsToCheck[i].bitDepth || 0;
    let sr = info?.sampleRate || itemsToCheck[i].sampleRate || 0;
    const aq = info?.audioQuality || itemsToCheck[i].audioQuality || "";

    if (sr >= 1000) sr = sr / 1000;

    let score = 0;
    const isActuallyHiRes = isHiRes(info) || isHiRes(itemsToCheck[i]);
    if (isActuallyHiRes) score += 10000;
    else if (aq === "LOSSLESS") score += 1000;

    score += bd * 10 + sr;

    if (score > maxScore) {
      maxScore = score;
      bestItem = itemsToCheck[i];
      bestAudioInfo = {
        bitDepth: bd || (score >= 10000 ? 24 : 16),
        sampleRate: sr || (score >= 10000 ? 96 : 44.1),
        audioQuality: isActuallyHiRes ? "HI_RES_LOSSLESS" : aq
      };
    }
  }

  return { item: bestItem || itemsToCheck[0], audioInfo: bestAudioInfo };
}

function extractTidalItems(res) {
  const items = res?.items || res?.data?.items || res?.data?.tracks?.items || res?.tracks?.items || res?.data || [];
  if (!Array.isArray(items) && Array.isArray(res)) return res;
  if (!Array.isArray(items)) return [];
  return items;
}

function filterIsrcDuplicates(items, title, artist) {
  if (items.length <= 1) return items;

  const refTitle = title || tidalItemTitle(items[0]);
  const refArtist = artist || tidalItemArtist(items[0]);

  const reqTitle = coreTitle(refTitle);
  const reqArtistSet = artistTokenSet(refArtist, refTitle);

  const filtered = items.filter((it) => {
    const itTitle = coreTitle(tidalItemTitle(it));
    const itArtistSet = artistTokenSet(tidalItemArtist(it), tidalItemTitle(it));
    return itTitle === reqTitle || hasArtistOverlap(reqArtistSet, itArtistSet);
  });

  return filtered.length > 0 ? filtered : items;
}

// ---------------------------------------------------------------------------
// ISRC Resolution
// ---------------------------------------------------------------------------
async function resolveIsrcOnTidal(isrc, title, artist) {
  if (!isrc) return [];

  const directRes = await fetchJsonWithFailover(
    TIDAL_SEARCH_NODES,
    `/search/?i=${encodeURIComponent(isrc)}`,
    { timeout: 8000 }
  );
  const directItems = filterIsrcDuplicates(extractTidalItems(directRes), title, artist);
  if (directItems.length > 0) return directItems;

  if (!title) return [];
  const query = `${String(title)} ${String(artist || "")}`.trim();
  if (!query) return [];

  const textRes = await fetchJsonWithFailover(
    TIDAL_SEARCH_NODES,
    `/search/?s=${encodeURIComponent(query)}&limit=15`,
    { timeout: 8000 }
  );
  const textItems = extractTidalItems(textRes);
  if (textItems.length === 0) return [];

  const exactMatch = findExactTidalMatch(textItems, title, artist);
  if (!exactMatch) return [];

  const foundIsrc = exactMatch.isrc;
  if (!foundIsrc) return [exactMatch];

  const isrcRes = await fetchJsonWithFailover(
    TIDAL_SEARCH_NODES,
    `/search/?i=${encodeURIComponent(foundIsrc)}`,
    { timeout: 8000 }
  );
  const isrcItems = filterIsrcDuplicates(extractTidalItems(isrcRes), title, artist);
  return isrcItems.length > 0 ? isrcItems : [exactMatch];
}

// ---------------------------------------------------------------------------
// Search Flow (Apple Music enrichment + Tidal mapping)
// ---------------------------------------------------------------------------
async function searchTracks(query, options = {}) {
  const limit = options.limit || 20;
  const rawQuality = options.quality || "FLAC_HIRES";
  const preferAtmos = options.preferAtmos === true || rawQuality === "EAC3_JOC";
  const fallbackQuality = preferAtmos ? "FLAC_HIRES" : rawQuality;

  const cacheKey = `search_${query}_${limit}_${rawQuality}_${preferAtmos}`;
  if (memoryCache.has(cacheKey)) return memoryCache.get(cacheKey);

  let appleData = null;
  try {
    const res = await fetchWithTimeout(`${APPLE_API_PRIMARY}?term=${encodeURIComponent(query)}`, {
      timeout: 6000,
      userAgent: "Mozilla/5.0"
    });
    if (res.ok) appleData = await res.json();
  } catch (_) {}

  // Fallback to iTunes API if custom Apple worker is unresponsive
  if (!appleData || (!appleData.tracks && !appleData.results)) {
    try {
      const res = await fetchWithTimeout(
        `${ITUNES_API}?term=${encodeURIComponent(query)}&media=music&limit=${limit}`,
        { timeout: 5000, userAgent: "Mozilla/5.0" }
      );
      if (res.ok) appleData = await res.json();
    } catch (_) {}
  }

  let songs = appleData?.tracks || appleData?.results?.songs?.data || appleData?.songs?.data || [];
  if (Array.isArray(appleData?.results)) {
    songs = appleData.results.filter(
      (i) => i.wrapperType === "track" || i.kind === "song" || i.type === "songs"
    );
  }

  // If Apple Music returned results, match them to Tidal
  if (songs && songs.length > 0) {
    songs = songs.slice(0, limit);

    const tasks = songs.map((song) => async () => {
      const attrs = song.attributes || {};
      const isrc = attrs.isrc || song.isrc;

      let artworkUrl = null;
      if (attrs.artwork?.url) {
        artworkUrl = attrs.artwork.url.replace("{w}x{h}bb", "1000x1000bb.jpg");
      } else if (song.artworkUrl100) {
        artworkUrl = song.artworkUrl100.replace("100x100bb", "1000x1000bb.jpg");
      } else if (song.artwork) {
        artworkUrl = song.artwork.replace("600x600bb", "1000x1000bb.jpg");
      }

      const appleMaster = {
        title: attrs.name || song.trackName || song.title,
        artist: attrs.artistName || song.artistName || song.artist,
        album: attrs.albumName || song.collectionName || song.album,
        cover: artworkUrl,
        isrc: isrc
      };

      let tidalItems = [];
      if (isrc) {
        tidalItems = await resolveIsrcOnTidal(isrc, appleMaster.title, appleMaster.artist);
      }

      if (preferAtmos) {
        const isrcAtmosItem = tidalItems.find(
          (it) => it.audioModes && it.audioModes.includes("DOLBY_ATMOS")
        );
        if (isrcAtmosItem) {
          return mapToEclipseTrack(isrcAtmosItem, "EAC3_JOC", appleMaster, null);
        }

        if (appleMaster.title && appleMaster.artist) {
          const atmosQuery = `${appleMaster.artist} ${appleMaster.title}`.trim();
          const textRes = await fetchJsonWithFailover(
            TIDAL_SEARCH_NODES,
            `/search/?s=${encodeURIComponent(atmosQuery)}&limit=10`,
            { timeout: 8000 }
          );
          const textItems = extractTidalItems(textRes);
          const atmosItems = textItems.filter(
            (it) => it.audioModes && it.audioModes.includes("DOLBY_ATMOS")
          );
          const exactAtmosItem = findExactTidalMatch(atmosItems, appleMaster.title, appleMaster.artist);
          if (exactAtmosItem) {
            return mapToEclipseTrack(exactAtmosItem, "EAC3_JOC", appleMaster, null);
          }
        }
      }

      if (tidalItems.length > 0) {
        let bestItem = tidalItems[0];
        let audioInfo = null;

        if (fallbackQuality === "FLAC_HIRES" && tidalItems.length > 1) {
          const picked = await pickBestHiResTidalItem(tidalItems);
          if (picked.item) {
            bestItem = picked.item;
            audioInfo = picked.audioInfo;
          }
        }

        return mapToEclipseTrack(bestItem, fallbackQuality, appleMaster, audioInfo);
      }

      return null;
    });

    const settled = await Promise.all(tasks.map((fn) => fn().catch(() => null)));
    const matchedTracks = settled.filter(Boolean);

    if (matchedTracks.length > 0) {
      const result = { tracks: matchedTracks, albums: [], artists: [] };
      memoryCache.set(cacheKey, result);
      return result;
    }
  }

  // Fallback direct Tidal search
  return await searchTidalDirect(query, limit, rawQuality, preferAtmos);
}

async function searchTidalDirect(query, limit = 20, rawQuality = "FLAC_HIRES", preferAtmos = false) {
  const res = await fetchJsonWithFailover(
    TIDAL_SEARCH_NODES,
    `/search/?s=${encodeURIComponent(query)}&limit=${limit}`,
    { timeout: 8000 }
  );

  let fallbackItems = extractTidalItems(res);
  let isAtmosFound = false;

  if (preferAtmos) {
    const atmosItems = fallbackItems.filter(
      (it) => it.audioModes && it.audioModes.includes("DOLBY_ATMOS")
    );
    if (atmosItems.length > 0) {
      fallbackItems = atmosItems;
      isAtmosFound = true;
    }
  }

  fallbackItems = fallbackItems.slice(0, limit);
  const format = isAtmosFound ? "EAC3_JOC" : rawQuality;

  const tracks = fallbackItems.map((item) => mapToEclipseTrack(item, format, null, null));

  // Also collect albums & artists if returned by Tidal search
  const albums = [];
  const artists = [];

  const rawAlbums = res?.albums?.items || res?.data?.albums?.items || [];
  for (const alb of rawAlbums.slice(0, 5)) {
    albums.push({
      id: String(alb.id),
      title: alb.title || "Unknown Album",
      artist: alb.artist?.name || "Unknown Artist",
      artworkURL: tidalArtworkUrl(alb.cover, "640x640"),
      trackCount: alb.numberOfTracks || 0,
      year: alb.releaseDate ? alb.releaseDate.substring(0, 4) : ""
    });
  }

  const rawArtists = res?.artists?.items || res?.data?.artists?.items || [];
  for (const art of rawArtists.slice(0, 5)) {
    artists.push({
      id: String(art.id),
      name: art.name || "Unknown Artist",
      artworkURL: tidalArtworkUrl(art.picture, "640x640")
    });
  }

  // If Tidal returned no tracks, fallback to Monochrome catalogue
  if (tracks.length === 0) {
    return await searchMonochromeFallback(query, limit);
  }

  return { tracks, albums, artists };
}

async function searchMonochromeFallback(query, limit = 20) {
  try {
    const res = await fetchWithTimeout(
      `${MONOCHROME_BASE}/search/tracks?q=${encodeURIComponent(query)}&limit=${limit}`,
      { timeout: 5000, userAgent: "Mozilla/5.0" }
    );
    if (!res.ok) return { tracks: [], albums: [], artists: [] };
    const data = await res.json();
    const items = data.tracks || [];

    const tracks = items.map((t) => ({
      id: `mono:${t.id}`,
      title: t.title || "Unknown Title",
      artist: (t.artistNames && t.artistNames.join(", ")) || "Unknown Artist",
      album: "",
      duration: t.duration ? Math.round(t.duration / 1000) : 0,
      artworkURL: t.artwork || "",
      isrc: t.isrc || "",
      format: "flac"
    }));

    return { tracks, albums: [], artists: [] };
  } catch (e) {
    console.warn(`${LOG_PREFIX} Monochrome search fallback failed: ${e.message}`);
    return { tracks: [], albums: [], artists: [] };
  }
}

function mapToEclipseTrack(t, userQuality, appleMaster, audioInfo) {
  if (!t || !t.id) return null;

  let artistName = t.performer?.name || t.artist?.name || t.artistName || "Unknown Artist";
  if (t.artists?.length > 0) {
    artistName = t.artists.map((a) => a.name).join(", ");
  }

  const title = t.title || t.name || t.trackName || "Unknown Title";
  let albumCover = appleMaster?.cover || tidalArtworkUrl(t.album?.cover || t.cover, "1000x1000");

  let format = "flac";
  if (userQuality === "EAC3_JOC") {
    format = "mp4";
  } else if (userQuality === "AACLC" || userQuality === "HEAACV1") {
    format = "m4a";
  }

  return {
    id: String(t.id),
    title: appleMaster?.title || title,
    artist: appleMaster?.artist || artistName,
    album: appleMaster?.album || t.album?.title || "",
    duration: t.duration ? Math.round(t.duration) : 0,
    artworkURL: albumCover || undefined,
    isrc: appleMaster?.isrc || t.isrc || undefined,
    format: format
  };
}

// ---------------------------------------------------------------------------
// Stream Resolution
// ---------------------------------------------------------------------------
async function resolveStream(trackId, options = {}) {
  if (!trackId) throw new Error("Missing track ID");

  let id = String(trackId);
  if (id.startsWith("proxy:")) id = id.slice(6);

  // If prefixed with mono:, stream directly from Monochrome
  if (id.startsWith("mono:")) {
    const monoId = id.slice(5);
    const streamUrl = `${MONOCHROME_BASE}/track/${encodeURIComponent(monoId)}`;
    return {
      url: streamUrl,
      format: "flac",
      quality: "Lossless FLAC (16-bit / 44.1kHz)",
      codec: "flac",
      container: "flac",
      manifest: "none",
      sampleRate: 44100,
      bitDepth: 16,
      encrypted: false
    };
  }

  const requestedQuality = options.quality || "FLAC_HIRES";
  const preferAtmos = options.preferAtmos === true || requestedQuality === "EAC3_JOC";

  // Build format chain in preference order
  const qualityChain = [];
  if (preferAtmos) {
    qualityChain.push("EAC3_JOC");
    qualityChain.push("FLAC_HIRES");
  } else {
    qualityChain.push(requestedQuality);
  }
  if (!qualityChain.includes("FLAC")) qualityChain.push("FLAC");
  if (!qualityChain.includes("AACLC")) qualityChain.push("AACLC");

  const formatsString = qualityChain.join(",");

  // Attempt stream manifest retrieval across Tidal API nodes
  let lastError = null;
  for (let i = 0; i < TIDAL_API_NODES.length; i++) {
    const base = TIDAL_API_NODES[i];
    const proxyUrl = `${base}/trackManifests/?id=${encodeURIComponent(id)}&formats=${encodeURIComponent(formatsString)}`;

    try {
      const res = await fetchWithTimeout(proxyUrl, {
        timeout: 10000,
        userAgent: PROXY_USER_AGENT
      });

      if (!res.ok) {
        console.warn(`${LOG_PREFIX} Proxy node ${base} returned HTTP ${res.status}`);
        continue;
      }

      const proxyRes = await res.json();
      if (proxyRes?.error || proxyRes?.detail) {
        console.warn(`${LOG_PREFIX} Proxy node error from ${base}: ${proxyRes.error || proxyRes.detail}`);
        continue;
      }

      const streamUrl = proxyRes?.data?.attributes?.uri;
      const trackPresentation = proxyRes?.data?.attributes?.trackPresentation;
      const returnedFormats = proxyRes?.data?.attributes?.formats || [];
      const realAudioInfo = proxyRes?.audioInfo || {};

      if (!streamUrl || trackPresentation === "PREVIEW") {
        continue;
      }

      // Format & codec mapping for Eclipse audio engine
      let finalFormat = returnedFormats[0] || requestedQuality;
      const formatScores = { EAC3_JOC: 5, FLAC_HIRES: 4, FLAC: 3, AACLC: 2, HEAACV1: 1 };
      let bestScore = -1;
      for (const fmt of returnedFormats) {
        if (qualityChain.includes(fmt) && (formatScores[fmt] || 0) > bestScore) {
          bestScore = formatScores[fmt];
          finalFormat = fmt;
        }
      }

      let codec = "flac";
      let container = "fmp4";
      let manifestType = streamUrl.includes(".m3u8") ? "hls" : "none";
      let sampleRate = realAudioInfo.sampleRate || 44100;
      let bitDepth = realAudioInfo.bitDepth || 16;
      let qualityLabel = "Lossless FLAC";

      if (finalFormat === "EAC3_JOC") {
        codec = "eac3_joc";
        container = "mp4";
        qualityLabel = "Dolby Atmos (Spatial Audio)";
      } else if (finalFormat === "FLAC_HIRES") {
        codec = "flac";
        container = "fmp4";
        bitDepth = realAudioInfo.bitDepth || 24;
        sampleRate = realAudioInfo.sampleRate || 96000;
        qualityLabel = `Hi-Res Lossless (${bitDepth}-bit / ${sampleRate >= 1000 ? sampleRate / 1000 : sampleRate} kHz)`;
      } else if (finalFormat === "FLAC") {
        codec = "flac";
        container = "fmp4";
        bitDepth = 16;
        sampleRate = 44100;
        qualityLabel = "Lossless FLAC (16-bit / 44.1 kHz)";
      } else if (finalFormat === "AACLC") {
        codec = "aac";
        container = "mp4";
        bitDepth = undefined;
        qualityLabel = "High Quality AAC (320kbps)";
      } else {
        codec = "he-aac";
        container = "mp4";
        bitDepth = undefined;
        qualityLabel = "AAC (96kbps)";
      }

      return {
        url: streamUrl,
        format: codec === "flac" ? "flac" : "mp4",
        quality: qualityLabel,
        codec,
        container,
        manifest: manifestType,
        sampleRate,
        bitDepth,
        encrypted: false
      };
    } catch (e) {
      lastError = e;
      console.warn(`${LOG_PREFIX} Attempt on ${base} failed: ${e.message}`);
    }
  }

  // If Tidal proxy nodes fail, check Monochrome by track ID
  try {
    const monoCheck = await fetchWithTimeout(`${MONOCHROME_BASE}/track/${encodeURIComponent(id)}`, {
      method: "HEAD",
      timeout: 5000
    });
    if (monoCheck.ok) {
      return {
        url: `${MONOCHROME_BASE}/track/${encodeURIComponent(id)}`,
        format: "flac",
        quality: "Lossless FLAC (16-bit / 44.1 kHz)",
        codec: "flac",
        container: "flac",
        manifest: "none",
        sampleRate: 44100,
        bitDepth: 16,
        encrypted: false
      };
    }
  } catch (_) {}

  throw new Error(`Unable to resolve stream URL for track ${id}: ${lastError ? lastError.message : "All nodes down"}`);
}

// ---------------------------------------------------------------------------
// Album & Artist Detail Lookups (for native Eclipse browsing)
// ---------------------------------------------------------------------------
async function getAlbumDetails(albumId) {
  const data = await fetchJsonWithFailover(TIDAL_SEARCH_NODES, `/album/?id=${encodeURIComponent(albumId)}`);
  if (!data || !data.data) return null;

  const alb = data.data;
  const items = alb.items || [];
  const tracks = items.map((wrap) => {
    const t = wrap.item || wrap;
    return {
      id: String(t.id),
      title: t.title || "Unknown Title",
      artist: t.artist?.name || alb.artist?.name || "Unknown Artist",
      duration: t.duration || 0,
      artworkURL: tidalArtworkUrl(alb.cover, "640x640"),
      isrc: t.isrc || undefined,
      format: "flac"
    };
  });

  return {
    id: String(alb.id),
    title: alb.title || "Unknown Album",
    artist: alb.artist?.name || "Unknown Artist",
    artworkURL: tidalArtworkUrl(alb.cover, "1280x1280"),
    year: alb.releaseDate ? alb.releaseDate.substring(0, 4) : "",
    trackCount: alb.numberOfTracks || tracks.length,
    tracks
  };
}

async function getArtistDetails(artistId) {
  const data = await fetchJsonWithFailover(TIDAL_SEARCH_NODES, `/artist/?id=${encodeURIComponent(artistId)}`);
  if (!data || !data.artist) return null;

  const art = data.artist;
  return {
    id: String(art.id),
    name: art.name || "Unknown Artist",
    artworkURL: tidalArtworkUrl(art.picture, "640x640"),
    genres: [],
    topTracks: [],
    albums: []
  };
}

module.exports = {
  searchTracks,
  resolveStream,
  getAlbumDetails,
  getArtistDetails,
  resolveIsrcOnTidal,
  findExactTidalMatch
};

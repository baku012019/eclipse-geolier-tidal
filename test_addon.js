const app = require('./server');
const http = require('http');

async function runTests() {
  console.log('--- Starting Eclipse Geolier Tidal Addon Test Suite ---');
  
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(3033, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:3033';
  console.log(`Test server running at ${baseUrl}`);

  try {
    // 1. Manifest Test
    console.log('\n[1/5] Testing GET /manifest.json ...');
    const manifestRes = await fetch(`${baseUrl}/manifest.json`);
    const manifest = await manifestRes.json();
    console.log('Manifest:', JSON.stringify(manifest, null, 2));
    if (!manifest.id || !manifest.name || !manifest.version || !manifest.resources) {
      throw new Error('Manifest is missing required Eclipse fields!');
    }
    console.log('✅ Manifest test passed!');

    // 2. Search Test
    console.log('\n[2/5] Testing GET /search?q=Geolier ...');
    const searchRes = await fetch(`${baseUrl}/search?q=Geolier&limit=3`);
    const searchData = await searchRes.json();
    console.log(`Found ${searchData.tracks?.length || 0} tracks, ${searchData.albums?.length || 0} albums, ${searchData.artists?.length || 0} artists`);
    
    if (!searchData.tracks || searchData.tracks.length === 0) {
      throw new Error('Search returned 0 tracks!');
    }
    
    const sampleTrack = searchData.tracks[0];
    console.log('Sample Track:', JSON.stringify(sampleTrack, null, 2));
    if (!sampleTrack.id || !sampleTrack.title || !sampleTrack.artist) {
      throw new Error('Sample track missing required Eclipse fields!');
    }
    console.log('✅ Search test passed!');

    // 3. Stream Resolution Test
    console.log(`\n[3/5] Testing GET /stream/${sampleTrack.id} ...`);
    const streamRes = await fetch(`${baseUrl}/stream/${sampleTrack.id}`);
    const streamData = await streamRes.json();
    console.log('Stream Data:', JSON.stringify(streamData, null, 2));
    if (!streamData.url) {
      throw new Error('Stream response missing URL!');
    }
    console.log('✅ Stream test passed! Direct URL / HLS Manifest generated.');

    // 4. ISRC Test
    if (sampleTrack.isrc) {
      console.log(`\n[4/5] Testing GET /resolve-isrc?isrc=${sampleTrack.isrc} ...`);
      const isrcRes = await fetch(`${baseUrl}/resolve-isrc?isrc=${sampleTrack.isrc}`);
      const isrcData = await isrcRes.json();
      console.log('ISRC Response:', JSON.stringify(isrcData, null, 2));
      if (!isrcData.trackId && !isrcData.id) {
        throw new Error('ISRC lookup failed!');
      }
      console.log('✅ ISRC lookup test passed!');
    } else {
      console.log('\n[4/5] Skipping ISRC test (no ISRC on sample track)');
    }

    // 5. Dolby Atmos Stream Test
    console.log(`\n[5/5] Testing GET /stream/${sampleTrack.id}?preferAtmos=true ...`);
    const atmosRes = await fetch(`${baseUrl}/stream/${sampleTrack.id}?preferAtmos=true`);
    const atmosData = await atmosRes.json();
    console.log('Atmos Stream Data:', JSON.stringify(atmosData, null, 2));
    console.log('✅ Atmos stream request handled successfully!');

    console.log('\n===========================================');
    console.log('🎉 ALL ECLIPSE ADDON TESTS PASSED PERFECTLY!');
    console.log('===========================================');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  } finally {
    server.close();
  }
}

runTests();

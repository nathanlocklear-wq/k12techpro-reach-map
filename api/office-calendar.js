const crypto = require('crypto');

function parseCookies(header = '') {
  return header.split(';').reduce((acc, part) => {
    const i = part.indexOf('=');
    if (i === -1) return acc;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    acc[key] = decodeURIComponent(value);
    return acc;
  }, {});
}

function safeEqual(a, b) {
  const aBuf = Buffer.from(String(a || ''));
  const bBuf = Buffer.from(String(b || ''));
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cookies = parseCookies(req.headers.cookie || '');
  const suppliedCookie = cookies.k12_map_session;
  const expectedMapToken = process.env.MAP_ACCESS_TOKEN;
  const suppliedRiseToken = req.headers['x-rise-display-token'];
  const expectedRiseToken = process.env.RISE_DISPLAY_TOKEN;

  const mapCookieAuthorized = expectedMapToken && safeEqual(suppliedCookie, expectedMapToken);
  const riseAuthorized = expectedRiseToken && safeEqual(suppliedRiseToken, expectedRiseToken);

  if (!mapCookieAuthorized && !riseAuthorized) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({ error: 'Server configuration is incomplete' });
  }

  try {
    const response=await fetch(supabaseUrl+'/rest/v1/office_display_snapshot?select=events,synced_at&singleton=eq.true&limit=1',{
      headers:{apikey:serviceRoleKey,Authorization:'Bearer '+serviceRoleKey,Accept:'application/json'}
    });
    if(!response.ok)return res.status(502).json({error:'Unable to load office calendar'});
    const snapshot=(await response.json())[0];
    if(!snapshot||!Number.isFinite(Date.parse(snapshot.synced_at))||Date.now()-Date.parse(snapshot.synced_at)>30*60*60*1000)
      return res.status(503).json({error:'Calendar update pending'});
    const events=(Array.isArray(snapshot.events)?snapshot.events:[]).filter(e=>e&&typeof e.title==='string'&&typeof e.start==='string'&&typeof e.end==='string').slice(0,60).map(e=>({title:e.title.slice(0,120),start:e.start,end:e.end,allDay:e.allDay===true}));
    return res.status(200).json({events});
  }catch(error){
    return res.status(500).json({error:'Unable to load office calendar'});
  }
};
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

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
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

  const origin=req.headers.origin;
  if(typeof origin!=='string'||origin!=='https://'+req.headers.host)return res.status(403).json({error:'Request origin not allowed'});
  const state=req.body?.state;
  if(!['Missouri','Illinois','Indiana','California','Nebraska','North Dakota','Pennsylvania'].includes(state))return res.status(400).json({error:'Select a state'});
  const timeBucket=new Date(Math.floor(Date.now()/3600000)*3600000).toISOString();
  try{
    const result=await fetch(supabaseUrl+'/rest/v1/reach_map_email_queue?on_conflict=state,time_bucket',{
      method:'POST',headers:{apikey:serviceRoleKey,Authorization:'Bearer '+serviceRoleKey,'Content-Type':'application/json',Prefer:'resolution=ignore-duplicates,return=representation'},
      body:JSON.stringify({state,time_bucket:timeBucket})
    });
    if(!result.ok)return res.status(502).json({error:'Could not queue the email'});
    const queued=await result.json();
    return res.status(202).json({alreadyQueued:!queued.length});
  }catch{return res.status(502).json({error:'Could not queue the email'})}
};
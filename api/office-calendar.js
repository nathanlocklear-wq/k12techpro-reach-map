module.exports = function removed(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(410).json({ error: 'This endpoint is no longer available.' });
};
